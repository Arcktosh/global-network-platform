import type { ActionInput, Database } from '../contracts.js';
import { searchParams } from './membership.js';
import { pool, one, tx, audit, alert } from '../db.js';

import { verifiedRequirements } from './documents.js';
import { httpError, requiredText, uuid } from '../security.js';
const outcomes = ['pass', 'fail', 'attention'],
  decisions = ['approve', 'decline', 'return'];
async function lockMember(db: Database, id: string) {
  const u = await one(db, "SELECT * FROM users WHERE id=$1 AND role='member' FOR UPDATE", [id]);
  if (!u) throw httpError(404, 'Member not found');
  return u;
}
export async function getComplianceStatus(input: ActionInput) {
  if (input.session.role !== 'member') throw httpError(403, 'Member action only');
  const c = await one(
    pool,
    'SELECT status,created_at,submitted_at,decided_at,compliance_deadline(review_valid_until,decided_at) AS review_valid_until FROM compliance_cases WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',
    [input.session.id]
  );
  const schedule = await one(pool, 'SELECT deadline,stage FROM member_review_schedule WHERE user_id=$1', [
    input.session.id,
  ]);
  return {
    schedule,
    case: c || null,
    email_verified: input.session.email_verified,
    documents_ready: await verifiedRequirements(pool, input.session.id),
    membership: input.session.status,
    compliance_ready: (await one(pool, 'SELECT member_compliance_ready($1) AS ready', [input.session.id])).ready,
  };
}

export async function getAdminCompliance(input: ActionInput) {
  const members = (
    await pool.query(
      `SELECT u.id,u.name,u.email,u.status,u.country,(email_verified_at IS NOT NULL) AS email_verified,c.id AS case_id,c.status AS case_status,c.recommendation,c.reviewer_id,c.approver_id,c.risk_label,c.created_at AS case_created_at,s.deadline,s.stage AS review_stage
   FROM users u LEFT JOIN member_review_schedule s ON s.user_id=u.id LEFT JOIN LATERAL (SELECT * FROM compliance_cases WHERE user_id=u.id ORDER BY created_at DESC LIMIT 1) c ON true WHERE u.role='member' AND strpos(lower(concat_ws(' ',u.name,u.email,u.member_no,s.stage,c.status)),lower($1))>0 ORDER BY (c.status='submitted') DESC NULLS LAST,u.created_at DESC,u.id LIMIT 100 OFFSET $2`,
      searchParams(input)
    )
  ).rows;
  const checks = (await pool.query('SELECT * FROM compliance_checks WHERE active ORDER BY sort_order,label')).rows,
    risks = (await pool.query('SELECT * FROM compliance_risk_levels WHERE active ORDER BY label')).rows;
  return { members, checks, risks };
}

export async function getAdminComplianceById(input: ActionInput) {
  const userId = uuid(input.params.id),
    u = await one(
      pool,
      "SELECT id,name,email,status,country,(email_verified_at IS NOT NULL) AS email_verified FROM users WHERE id=$1 AND role='member'",
      [userId]
    );
  if (!u) throw httpError(404, 'Member not found');
  const cases = (
    await pool.query('SELECT * FROM compliance_cases WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30', [userId])
  ).rows;
  const result = (
    await pool.query(
      'SELECT r.* FROM compliance_results r JOIN compliance_cases c ON c.id=r.case_id WHERE c.user_id=$1 ORDER BY c.created_at DESC,r.label_snapshot',
      [userId]
    )
  ).rows;
  const schedule = await one(pool, 'SELECT deadline,stage FROM member_review_schedule WHERE user_id=$1', [userId]);
  return {
    member: u,
    schedule,
    cases,
    results: result,
    documents_ready: await verifiedRequirements(pool, userId),
  };
}

export async function postAdminComplianceByIdSubmit(input: ActionInput) {
  const userId = uuid(input.params.id),
    riskId = uuid(input.body.risk_id),
    recommendation = input.body.recommendation,
    note = requiredText(input.body.note, 2000);
  if (!decisions.includes(recommendation) || !Array.isArray(input.body.results) || input.body.results.length > 100)
    throw httpError(400, 'Invalid assessment');
  const c = await tx(async (db) => {
    const u = await lockMember(db, userId);
    if (u.status === 'suspended') throw httpError(409, 'Suspended member must be returned to pending first');
    if (
      await one(db, "SELECT id FROM compliance_cases WHERE user_id=$1 AND status IN ('draft','submitted')", [
        userId,
      ])
    )
      throw httpError(409, 'A review is already awaiting a decision');
    const risk = await one(db, 'SELECT * FROM compliance_risk_levels WHERE id=$1 AND active FOR SHARE', [riskId]);
    if (!risk) throw httpError(400, 'Invalid risk level');
    const checks = (await db.query('SELECT * FROM compliance_checks WHERE active ORDER BY id FOR SHARE')).rows;
    if (!checks.length || !checks.some((c) => c.required))
      throw httpError(409, 'At least one required compliance check must be configured');
    const map = new Map();
    for (const r of input.body.results) {
      const id = uuid(r.check_id);
      if (map.has(id) || !outcomes.includes(r.outcome)) throw httpError(400, 'Invalid check result');
      map.set(id, { outcome: r.outcome, evidence: requiredText(r.evidence_ref, 500) });
    }
    if (
      checks.some((c) => c.required && !map.has(c.id)) ||
      [...map.keys()].some((id) => !checks.some((c) => c.id === id))
    )
      throw httpError(400, 'Submit every required check and only active checks');
    if (
      recommendation === 'approve' &&
      (!u.email_verified_at ||
        !(await verifiedRequirements(db, userId)) ||
        risk.requires_escalation ||
        checks.some((c) => c.required && map.get(c.id)?.outcome !== 'pass'))
    )
      throw httpError(
        409,
        'Approval recommendation requires verified email, clean approved documents, passed required checks and a non-escalated risk'
      );
    // Reassessment immediately locks previously verified members pending an independent decision.
    if (u.status === 'verified') await db.query("UPDATE users SET status='pending' WHERE id=$1", [userId]);
    const c = await one(
      db,
      "INSERT INTO compliance_cases(user_id,status,risk_id,risk_label,recommendation,reviewer_id,review_note,submitted_at,identity_fingerprint,documents_fingerprint) VALUES($1,'submitted',$2,$3,$4,$5,$6,now(),member_identity_fingerprint($1),member_documents_fingerprint($1)) RETURNING id",
      [userId, riskId, risk.label, recommendation, input.session.id, note]
    );
    for (const check of checks) {
      const r = map.get(check.id);
      if (r)
        await db.query(
          'INSERT INTO compliance_results(case_id,check_id,label_snapshot,required_snapshot,outcome,evidence_ref) VALUES($1,$2,$3,$4,$5,$6)',
          [c.id, check.id, check.label, check.required, r.outcome, r.evidence]
        );
    }
    await audit(db, input.session.id, 'compliance.submitted', c.id, { recommendation, risk: riskId });
    return c;
  });
  return c;
}

export async function postAdminComplianceCasesByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = input.body.decision,
    note = requiredText(input.body.note, 2000);
  if (!decisions.includes(decision)) throw httpError(400, 'Invalid decision');
  await tx(async (db) => {
    const hint = await one(db, 'SELECT user_id FROM compliance_cases WHERE id=$1', [id]);
    if (!hint) throw httpError(404, 'Review not found');
    const u = await lockMember(db, hint.user_id);
    await db.query('SELECT pg_advisory_xact_lock_shared(702001)');
    const c = await one(db, 'SELECT * FROM compliance_cases WHERE id=$1 FOR UPDATE', [id]);
    if (c.status !== 'submitted') throw httpError(409, 'Review already decided');
    if (c.reviewer_id === input.session.id) throw httpError(403, 'A different reviewer must decide this case');
    if (decision === 'approve') {
      const risk = await one(db, 'SELECT * FROM compliance_risk_levels WHERE id=$1 AND active FOR SHARE', [
        c.risk_id,
      ]);
      // Revalidate all currently required checks, including any added or changed since submission.
      const fingerprints = await one(
        db,
        'SELECT member_identity_fingerprint($1) AS identity,member_documents_fingerprint($1) AS documents',
        [u.id]
      );
      if (c.identity_fingerprint !== fingerprints.identity || c.documents_fingerprint !== fingerprints.documents)
        throw httpError(
          409,
          'Identity or document evidence has changed; return the case and submit a new assessment'
        );
      const checks = (await db.query('SELECT * FROM compliance_checks WHERE active AND required FOR SHARE')).rows;
      const results = (await db.query('SELECT * FROM compliance_results WHERE case_id=$1', [id])).rows;
      if (
        c.recommendation !== 'approve' ||
        u.status === 'suspended' ||
        !u.email_verified_at ||
        !(await verifiedRequirements(db, u.id)) ||
        !risk ||
        risk.requires_escalation ||
        risk.label !== c.risk_label ||
        !checks.length ||
        checks.some(
          (k) =>
            !results.some(
              (r) =>
                r.check_id === k.id && r.label_snapshot === k.label && r.required_snapshot && r.outcome === 'pass'
            )
        )
      )
        throw httpError(409, 'Approval prerequisites have changed or are incomplete');
    }
    const status = { approve: 'approved', decline: 'declined', return: 'returned' }[
      decision as 'approve' | 'decline' | 'return'
    ];
    await db.query(
      'UPDATE compliance_cases SET status=$2,approver_id=$3,decision_note=$4,decided_at=now() WHERE id=$1',
      [id, status, input.session.id, note]
    );
    if (u.status !== 'suspended')
      await db.query('UPDATE users SET status=$2 WHERE id=$1', [
        u.id,
        decision === 'approve' ? 'verified' : 'pending',
      ]);
    await alert(
      db,
      u.id,
      'Membership assessment updated',
      decision === 'approve'
        ? 'Your membership has been verified.'
        : decision === 'return'
          ? 'Your review requires further information. Please contact support.'
          : 'Your membership assessment was not approved. Contact support for next steps.',
      'account'
    );
    await audit(db, input.session.id, 'compliance.' + status, id, { member: u.id });
  });
  return { ok: true };
}

export async function getAdminComplianceConfig() {
  return {
    checks: (await pool.query('SELECT * FROM compliance_checks ORDER BY sort_order,label')).rows,
    risks: (await pool.query('SELECT * FROM compliance_risk_levels ORDER BY label')).rows,
  };
}

export async function postAdminComplianceConfigChecks(input: ActionInput) {
  const b = input.body,
    label = requiredText(b.label, 160),
    description = requiredText(b.description, 2000);
  if (typeof b.active !== 'boolean' || typeof b.required !== 'boolean' || !Number.isInteger(b.sort_order))
    throw httpError(400, 'Invalid check');
  await tx(async (db) => {
    // Keep evidence requirements immutable by creating a new configuration row for changed text.
    const r = b.id
      ? await one(
          db,
          'UPDATE compliance_checks SET active=$1,required=$2,sort_order=$3 WHERE id=$4 AND label=$5 AND description=$6 RETURNING id',
          [b.active, b.required, b.sort_order, uuid(b.id), label, description]
        )
      : await one(
          db,
          'INSERT INTO compliance_checks(label,description,required,active,sort_order) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [label, description, b.required, b.active, b.sort_order]
        );
    if (!r) throw httpError(409, 'Create a new check rather than changing historical wording');
    await audit(db, input.session.id, 'compliance.check_saved', r.id);
  });
  return { ok: true };
}

export async function postAdminComplianceConfigRisks(input: ActionInput) {
  const b = input.body,
    label = requiredText(b.label, 160),
    description = requiredText(b.description, 2000, 0);
  if (typeof b.active !== 'boolean' || typeof b.requires_escalation !== 'boolean')
    throw httpError(400, 'Invalid risk level');
  await tx(async (db) => {
    const r = b.id
      ? await one(
          db,
          'UPDATE compliance_risk_levels SET active=$1 WHERE id=$2 AND label=$3 AND description=$4 AND requires_escalation=$5 RETURNING id',
          [b.active, uuid(b.id), label, description, b.requires_escalation]
        )
      : await one(
          db,
          'INSERT INTO compliance_risk_levels(label,description,active,requires_escalation) VALUES($1,$2,$3,$4) RETURNING id',
          [label, description, b.active, b.requires_escalation]
        );
    if (!r) throw httpError(409, 'Create a new risk level instead of changing its definition');
    await audit(db, input.session.id, 'compliance.risk_saved', r.id);
  });
  return { ok: true };
}
