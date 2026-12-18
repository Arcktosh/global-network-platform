import type { ActionInput, Database } from '../contracts.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { randomUUID } from 'node:crypto';
import { httpError, requiredText, uuid, seal, unseal } from '../security.js';
const encrypted = (value: string, context: string) => seal(Buffer.from(value, 'utf8'), context);
const decrypted = (value: Buffer, context: string) => {
  if (value == null) return null;
  const data = unseal(value, context);
  try {
    return data.toString('utf8');
  } finally {
    data.fill(0);
  }
};
const policyFields = [
  'verification_days',
  'reminder_days',
  'access_review_days',
  'privacy_target_days',
  'denied_retention_days',
  'throttle_retention_days',
  'risk_attempt_threshold',
];
const bounds = [
  [1, 3650],
  [0, 3649],
  [1, 3650],
  [1, 365],
  [1, 3650],
  [1, 365],
  [1, 10000],
];
export async function fresh(db: Database, input: ActionInput, permission: string) {
  const actor = input.session.id;
  await consumeMfa(db, actor, input.body.code, input.body.password);
  if (
    !(await one(
      db,
      `SELECT u.id FROM users u JOIN staff_assignments a ON a.user_id=u.id JOIN staff_roles r ON r.id=a.role_id JOIN effective_permissions p ON p.role_id=r.id
 WHERE u.id=$1 AND u.role='admin' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND a.active AND r.active AND p.permission=$2`,
      [actor, permission]
    ))
  )
    throw httpError(403, 'Permission no longer active');
  return actor;
}
async function lockMember(db: Database, id: string) {
  if (!(await one(db, "SELECT id FROM users WHERE id=$1 AND role='member' FOR UPDATE", [id])))
    throw httpError(404, 'Member not found');
}
async function policy(db: Database, exclusive = false) {
  await db.query('SELECT pg_advisory_xact_lock' + (exclusive ? '' : '_shared') + '(702001)');
  return one(db, 'SELECT * FROM assurance_policy');
}
function validDecision(v: string, values: string[]) {
  if (!values.includes(v)) throw httpError(400, 'Invalid decision');
  return v;
}
async function purgeEligible(db: Database, upload: string) {
  return !!(await one(
    db,
    'SELECT upload_id FROM denied_retention_candidates WHERE upload_id=$1 AND purge_enabled AND unblocked AND eligible_at<=now()',
    [upload]
  ));
}
export async function getAdminAssurancePolicy() {
  const [current, history, health] = await Promise.all([
    one(pool, 'SELECT * FROM assurance_policy'),
    pool.query('SELECT * FROM assurance_policy_changes ORDER BY revision DESC LIMIT 50'),
    one(pool, 'SELECT * FROM assurance_health'),
  ]);
  return { current, history: history.rows, health };
}

export async function postAdminAssurancePolicy(input: ActionInput) {
  const b = input.body,
    base = uuid(b.base_id),
    reason = requiredText(b.reason, 2000);
  const values = policyFields.map((k, i) => {
    const v = b[k];
    if (!Number.isSafeInteger(v) || v < bounds[i][0] || v > bounds[i][1])
      throw httpError(400, 'Invalid policy interval or threshold');
    return v;
  });
  if (b.reminder_days >= b.verification_days || typeof b.purge_enabled !== 'boolean')
    throw httpError(400, 'Reminder must precede expiry; invalid purge setting');
  const r = await tx(async (db) => {
    const actor = await fresh(db, input, 'assurance.policy'),
      p = await policy(db, true);
    if (p.id !== base) throw httpError(409, 'Policy changed; reload before proposing');
    if (await one(db, "SELECT id FROM assurance_policy_changes WHERE status='pending'"))
      throw httpError(409, 'A policy proposal is pending');
    const row = await one(
      db,
      'INSERT INTO assurance_policy_changes(base_id,verification_days,reminder_days,access_review_days,privacy_target_days,denied_retention_days,throttle_retention_days,risk_attempt_threshold,purge_enabled,reason,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
      [base, ...values, b.purge_enabled, reason, actor]
    );
    await audit(db, actor, 'assurance.policy_proposed', row.id);
    return row;
  });
  return r;
}

export async function postAdminAssurancePolicyByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = validDecision(input.body.decision, ['approve', 'reject']),
    note = requiredText(input.body.note, 2000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'assurance.policy'),
      p = await policy(db, true),
      q = await one(db, 'SELECT * FROM assurance_policy_changes WHERE id=$1 FOR UPDATE', [id]);
    if (!q || q.status !== 'pending') throw httpError(409, 'Policy proposal is not pending');
    if (q.requested_by === actor) throw httpError(403, 'Independent policy reviewer required');
    if (decision === 'approve' && q.base_id !== p.id)
      throw httpError(409, 'Policy changed; submit a new proposal');
    await db.query(
      'UPDATE assurance_policy_changes SET status=$2,decided_by=$3,decision_note=$4,decided_at=now() WHERE id=$1',
      [id, decision === 'approve' ? 'approved' : 'rejected', actor, note]
    );
    await audit(db, actor, 'assurance.policy_' + decision, id);
  });
  return { ok: true };
}

export async function getPrivacy(input: ActionInput) {
  const [types, requests] = await Promise.all([
    pool.query('SELECT code,label FROM privacy_request_types WHERE active ORDER BY label'),
    pool.query(
      `SELECT r.id,r.type_code,t.label,r.description,r.status,r.due_at,r.created_at,d.id AS decision_id,CASE WHEN $2::boolean THEN d.response ELSE NULL END AS response FROM privacy_requests r JOIN privacy_request_types t ON t.code=r.type_code
 LEFT JOIN privacy_decisions d ON d.request_id=r.id AND d.state='approved' WHERE r.member_id=$1 ORDER BY r.created_at DESC LIMIT 200`,
      [
        input.session.id,
        !!(input.session.email_verified && input.session.mfa_enabled && input.session.mfa_verified),
      ]
    ),
  ]);
  return {
    types: types.rows,
    requests: requests.rows.map(({ decision_id, ...r }) => ({
      ...r,
      description: decrypted(r.description, 'privacy-request:' + r.id),
      response: decrypted(r.response, 'privacy-response:' + decision_id),
    })),
    responseAccess: !!(input.session.email_verified && input.session.mfa_enabled && input.session.mfa_verified),
  };
}

export async function postPrivacy(input: ActionInput) {
  const kind = requiredText(input.body.type_code, 80),
    description = requiredText(input.body.description, 3000);
  const r = await tx(async (db) => {
    const id = input.session.id;
    await lockMember(db, id);
    const p = await policy(db);
    if (!(await one(db, 'SELECT code FROM privacy_request_types WHERE code=$1 AND active', [kind])))
      throw httpError(400, 'Request type unavailable');
    if (
      await one(
        db,
        "SELECT id FROM privacy_requests WHERE member_id=$1 AND type_code=$2 AND status IN ('open','proposed')",
        [id, kind]
      )
    )
      throw httpError(409, 'An open request of this type already exists');
    const requestId = randomUUID();
    const row = await one(
      db,
      "INSERT INTO privacy_requests(id,member_id,type_code,description,due_at) VALUES($1,$2,$3,$4,now()+$5::int*interval '1 day') RETURNING id",
      [requestId, id, kind, encrypted(description, 'privacy-request:' + requestId), p.privacy_target_days]
    );
    await audit(db, id, 'privacy.request_submitted', row.id, { type: kind });
    return row;
  });
  return r;
}

export async function getAdminPrivacy() {
  const [requests, holds, candidates, purges] = await Promise.all([
    pool.query(
      `SELECT r.*,t.label,u.name AS member_name,d.id AS decision_id,d.proposed_by,d.outcome,d.response,d.state AS decision_state FROM privacy_requests r JOIN privacy_request_types t ON t.code=r.type_code JOIN users u ON u.id=r.member_id LEFT JOIN LATERAL(SELECT * FROM privacy_decisions WHERE request_id=r.id ORDER BY proposed_at DESC,id DESC LIMIT 1)d ON true ORDER BY (r.status IN ('open','proposed')) DESC,r.created_at DESC LIMIT 250`
    ),
    pool.query(
      'SELECT h.*,u.name AS member_name FROM privacy_holds h JOIN users u ON u.id=h.member_id ORDER BY (h.released_at IS NULL) DESC,h.placed_at DESC LIMIT 200'
    ),
    pool.query(
      'SELECT c.*,r.title FROM denied_retention_candidates c JOIN verification_requirements r ON r.id=c.requirement_id ORDER BY c.eligible_at LIMIT 250'
    ),
    pool.query(
      "SELECT p.*,u.user_id AS member_id FROM document_purge_requests p JOIN uploads u ON u.id=p.upload_id ORDER BY (p.status='pending') DESC,p.created_at DESC LIMIT 200"
    ),
  ]);
  return {
    requests: requests.rows.map((r) => ({
      ...r,
      description: decrypted(r.description, 'privacy-request:' + r.id),
      response: decrypted(r.response, 'privacy-response:' + r.decision_id),
    })),
    holds: holds.rows.map((h) => ({
      ...h,
      reason: decrypted(h.reason, 'privacy-hold:' + h.id),
      release_note: decrypted(h.release_note, 'privacy-hold-release:' + h.id),
    })),
    candidates: candidates.rows,
    purges: purges.rows.map((q) => ({
      ...q,
      reason: decrypted(q.reason, 'privacy-purge:' + q.id),
      note: decrypted(q.note, 'privacy-purge-decision:' + q.id),
    })),
  };
}

export async function postAdminPrivacyByIdPropose(input: ActionInput) {
  const id = uuid(input.params.id),
    outcome = validDecision(input.body.outcome, ['completed', 'declined']),
    response = requiredText(input.body.response, 3000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage'),
      hint = await one(db, 'SELECT member_id FROM privacy_requests WHERE id=$1', [id]);
    if (!hint) throw httpError(404, 'Request not found');
    await lockMember(db, hint.member_id);
    const r = await one(db, 'SELECT * FROM privacy_requests WHERE id=$1 FOR UPDATE', [id]);
    if (r.status !== 'open') throw httpError(409, 'Request is not open');
    const decisionId = randomUUID();
    const d = await one(
      db,
      'INSERT INTO privacy_decisions(id,request_id,outcome,response,proposed_by) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [decisionId, id, outcome, encrypted(response, 'privacy-response:' + decisionId), actor]
    );
    await db.query("UPDATE privacy_requests SET status='proposed' WHERE id=$1", [id]);
    await audit(db, actor, 'privacy.response_proposed', d.id, { request: id });
  });
  return { ok: true };
}

export async function postAdminPrivacyDecisionsById(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = validDecision(input.body.decision, ['approve', 'return']),
    note = requiredText(input.body.note, 2000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage'),
      hint = await one(
        db,
        'SELECT r.member_id,d.request_id FROM privacy_decisions d JOIN privacy_requests r ON r.id=d.request_id WHERE d.id=$1',
        [id]
      );
    if (!hint) throw httpError(404, 'Decision not found');
    await lockMember(db, hint.member_id);
    const r = await one(db, 'SELECT * FROM privacy_requests WHERE id=$1 FOR UPDATE', [hint.request_id]),
      d = await one(db, 'SELECT * FROM privacy_decisions WHERE id=$1 FOR UPDATE', [id]);
    if (r.status !== 'proposed' || d.state !== 'pending') throw httpError(409, 'Response is not pending');
    if (d.proposed_by === actor) throw httpError(403, 'Independent privacy reviewer required');
    await db.query(
      'UPDATE privacy_decisions SET state=$2,decided_by=$3,decision_note=$4,decided_at=now() WHERE id=$1',
      [id, decision === 'approve' ? 'approved' : 'returned', actor, encrypted(note, 'privacy-decision:' + id)]
    );
    await db.query('UPDATE privacy_requests SET status=$2 WHERE id=$1', [
      r.id,
      decision === 'approve' ? d.outcome : 'open',
    ]);
    if (decision === 'approve')
      await alert(
        db,
        r.member_id,
        'Privacy request updated',
        'An independent reviewer has finalized the response. Sign in to review it.',
        'privacy'
      );
    await audit(db, actor, 'privacy.response_' + decision, id, { request: r.id });
  });
  return { ok: true };
}

export async function postAdminPrivacyHolds(input: ActionInput) {
  const member = uuid(input.body.member_id),
    reason = requiredText(input.body.reason, 2000);
  const r = await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage');
    await lockMember(db, member);
    if (await one(db, 'SELECT id FROM privacy_holds WHERE member_id=$1 AND released_at IS NULL', [member]))
      throw httpError(409, 'Preservation hold already exists');
    const holdId = randomUUID();
    const h = await one(
      db,
      'INSERT INTO privacy_holds(id,member_id,placed_by,reason) VALUES($1,$2,$3,$4) RETURNING id',
      [holdId, member, actor, encrypted(reason, 'privacy-hold:' + holdId)]
    );
    await audit(db, actor, 'privacy.hold_placed', h.id);
    return h;
  });
  return r;
}

export async function postAdminPrivacyHoldsByIdRelease(input: ActionInput) {
  const id = uuid(input.params.id),
    note = requiredText(input.body.note, 2000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage'),
      hint = await one(db, 'SELECT member_id FROM privacy_holds WHERE id=$1', [id]);
    if (!hint) throw httpError(404, 'Hold not found');
    await lockMember(db, hint.member_id);
    const h = await one(db, 'SELECT * FROM privacy_holds WHERE id=$1 FOR UPDATE', [id]);
    if (h.released_at) throw httpError(409, 'Hold already released');
    if (h.placed_by === actor) throw httpError(403, 'Independent hold reviewer required');
    await db.query('UPDATE privacy_holds SET released_by=$2,release_note=$3,released_at=now() WHERE id=$1', [
      id,
      actor,
      encrypted(note, 'privacy-hold-release:' + id),
    ]);
    await audit(db, actor, 'privacy.hold_released', id);
  });
  return { ok: true };
}

export async function postAdminPrivacyPurges(input: ActionInput) {
  const upload = uuid(input.body.upload_id),
    reason = requiredText(input.body.reason, 2000);
  const r = await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage'),
      hint = await one(db, 'SELECT user_id FROM uploads WHERE id=$1', [upload]);
    if (!hint) throw httpError(404, 'Upload not found');
    await lockMember(db, hint.user_id);
    await policy(db);
    if (!(await purgeEligible(db, upload)))
      throw httpError(409, 'Only eligible denied payloads without open privacy requests or holds may be proposed');
    const purgeId = randomUUID();
    const q = await one(
      db,
      'INSERT INTO document_purge_requests(id,upload_id,requested_by,reason) VALUES($1,$2,$3,$4) RETURNING id',
      [purgeId, upload, actor, encrypted(reason, 'privacy-purge:' + purgeId)]
    );
    await audit(db, actor, 'privacy.purge_proposed', q.id, { upload });
    return q;
  });
  return r;
}

export async function postAdminPrivacyPurgesByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = validDecision(input.body.decision, ['approve', 'reject']),
    note = requiredText(input.body.note, 2000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'privacy.manage'),
      hint = await one(
        db,
        'SELECT u.user_id FROM document_purge_requests p JOIN uploads u ON u.id=p.upload_id WHERE p.id=$1',
        [id]
      );
    if (!hint) throw httpError(404, 'Purge request not found');
    await lockMember(db, hint.user_id);
    await policy(db);
    const q = await one(db, 'SELECT * FROM document_purge_requests WHERE id=$1 FOR UPDATE', [id]);
    if (q.status !== 'pending') throw httpError(409, 'Purge is not pending');
    if (q.requested_by === actor) throw httpError(403, 'Independent purge reviewer required');
    if (decision === 'approve' && !(await purgeEligible(db, q.upload_id)))
      throw httpError(409, 'Payload is no longer eligible; check policy, requests and holds');
    await db.query(
      'UPDATE document_purge_requests SET status=$2,decided_by=$3,note=$4,decided_at=now() WHERE id=$1',
      [
        id,
        decision === 'approve' ? 'approved' : 'rejected',
        actor,
        encrypted(note, 'privacy-purge-decision:' + id),
      ]
    );
    if (decision === 'approve') await db.query('SELECT purge_denied_payload($1)', [id]);
    await audit(db, actor, 'privacy.purge_' + decision, id, { upload: q.upload_id });
  });
  return { ok: true };
}

export async function getAdminIncidents() {
  const [severities, incidents, health] = await Promise.all([
    pool.query('SELECT * FROM incident_severities WHERE active ORDER BY target_hours'),
    pool.query(
      "SELECT i.id,i.title,i.severity_code,i.state,i.created_at,i.due_at,i.opened_by,i.resolved_at,s.label AS severity FROM security_incidents i JOIN incident_severities s ON s.code=i.severity_code ORDER BY (i.state<>'resolved') DESC,i.created_at DESC LIMIT 200"
    ),
    one(pool, 'SELECT * FROM assurance_health'),
  ]);
  return { severities: severities.rows, incidents: incidents.rows, health };
}

export async function getAdminIncidentsById(input: ActionInput) {
  const id = uuid(input.params.id),
    incident = await one(pool, 'SELECT * FROM security_incidents WHERE id=$1', [id]);
  if (!incident) throw httpError(404, 'Incident not found');
  const events = (
    await pool.query(
      'SELECT e.*,u.name AS actor FROM incident_events e JOIN users u ON u.id=e.actor_id WHERE e.incident_id=$1 ORDER BY e.id DESC LIMIT 250',
      [id]
    )
  ).rows;
  return {
    incident: { ...incident, summary: decrypted(incident.summary, 'security-incident:' + id) },
    events: events.map((e) => ({ ...e, note: decrypted(e.note, 'incident-event:' + e.event_key) })),
  };
}

export async function postAdminIncidents(input: ActionInput) {
  const b = input.body,
    title = requiredText(b.title, 160),
    summary = requiredText(b.summary, 3000),
    severity = requiredText(b.severity_code, 80);
  const r = await tx(async (db) => {
    const actor = await fresh(db, input, 'security.incidents'),
      s = await one(db, 'SELECT target_hours FROM incident_severities WHERE code=$1 AND active', [severity]);
    if (!s) throw httpError(400, 'Invalid incident severity');
    const incidentId = randomUUID();
    const i = await one(
      db,
      "INSERT INTO security_incidents(id,title,summary,severity_code,opened_by,due_at) VALUES($1,$2,$3,$4,$5,now()+$6::int*interval '1 hour') RETURNING id",
      [incidentId, title, encrypted(summary, 'security-incident:' + incidentId), severity, actor, s.target_hours]
    );
    const eventId = randomUUID();
    await db.query(
      "INSERT INTO incident_events(event_key,incident_id,actor_id,state,action,note) VALUES($1,$2,$3,'open','opened',$4)",
      [eventId, i.id, actor, encrypted('Incident opened', 'incident-event:' + eventId)]
    );
    await audit(db, actor, 'security.incident_opened', i.id, { severity });
    return i;
  });
  return r;
}

export async function postAdminIncidentsByIdEvents(input: ActionInput) {
  const id = uuid(input.params.id),
    action = validDecision(input.body.action, ['note', 'investigating', 'contained', 'resolved']),
    note = requiredText(input.body.note, 3000);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'security.incidents'),
      i = await one(db, 'SELECT * FROM security_incidents WHERE id=$1 FOR UPDATE', [id]);
    if (!i || i.state === 'resolved') throw httpError(409, 'Incident is not open');
    if (action !== 'note') {
      const permitted = {
        open: ['investigating'],
        investigating: ['contained'],
        contained: ['investigating', 'resolved'],
      }[i.state as 'open' | 'investigating' | 'contained'];
      if (!permitted.includes(action)) throw httpError(409, 'Invalid incident transition');
      if (action === 'resolved') {
        const last = await one(
          db,
          "SELECT actor_id FROM incident_events WHERE incident_id=$1 AND action='contained' ORDER BY id DESC LIMIT 1",
          [id]
        );
        if (i.opened_by === actor || last?.actor_id === actor)
          throw httpError(403, 'Independent closure reviewer required');
      }
      await db.query(
        "UPDATE security_incidents SET state=$2,contained_by=CASE WHEN $2='contained' THEN $3::uuid ELSE contained_by END,resolved_by=CASE WHEN $2='resolved' THEN $3::uuid ELSE NULL END,resolved_at=CASE WHEN $2='resolved' THEN now() ELSE NULL END WHERE id=$1",
        [id, action, actor]
      );
    }
    const eventId = randomUUID();
    await db.query(
      'INSERT INTO incident_events(event_key,incident_id,actor_id,state,action,note) VALUES($1,$2,$3,$4,$5,$6)',
      [
        eventId,
        id,
        actor,
        action === 'note' ? i.state : action,
        action,
        encrypted(note, 'incident-event:' + eventId),
      ]
    );
    await audit(db, actor, 'security.incident_' + action, id);
  });
  return { ok: true };
}
export async function runAssurance() {
  // Issue one notification per case/stage. Lock member and recheck before recording notice.
  const candidates = (
    await pool.query(`SELECT s.user_id,s.case_id,s.stage FROM member_review_schedule s JOIN users u ON u.id=s.user_id WHERE u.status='verified' AND s.stage IN ('due_soon','expired')
 AND NOT EXISTS(SELECT 1 FROM reverification_notices n WHERE n.case_id=s.case_id AND n.stage=s.stage) ORDER BY s.deadline LIMIT 100`)
  ).rows;
  let members = 0;
  for (const item of candidates)
    members += await tx(async (db) => {
      await lockMember(db, item.user_id);
      await policy(db);
      const s = await one(
        db,
        `SELECT s.* FROM member_review_schedule s JOIN users u ON u.id=s.user_id WHERE s.user_id=$1 AND u.status='verified'`,
        [item.user_id]
      );
      if (!s || s.case_id !== item.case_id || !['due_soon', 'expired'].includes(s.stage)) return 0;
      const inserted = await one(
        db,
        'INSERT INTO reverification_notices(case_id,stage) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING case_id',
        [s.case_id, s.stage]
      );
      if (!inserted) return 0;
      await alert(
        db,
        s.user_id,
        s.stage === 'expired' ? 'Membership review expired' : 'Membership review due soon',
        s.stage === 'expired'
          ? 'New financial commands are locked until an independent reassessment is approved. Contact support.'
          : 'Your periodic membership review is approaching. Review your documents and contact support.',
        'assurance'
      );
      await audit(db, null, 'assurance.member_' + s.stage, s.case_id);
      return 1;
    });
  const staff = await tx(async (db) => {
    const h = await one(db, 'SELECT staff_reviews_due FROM assurance_health');
    if (!h.staff_reviews_due) return 0;
    const recipients = (
      await db.query(
        `SELECT u.id FROM users u JOIN staff_assignments a ON a.user_id=u.id JOIN staff_roles r ON r.id=a.role_id JOIN effective_permissions p ON p.role_id=r.id WHERE u.role='admin' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND u.mfa_secret IS NOT NULL AND NOT u.mfa_recovery_required AND a.active AND r.active AND p.permission='access.review' ORDER BY u.id`
      )
    ).rows;
    let n = 0;
    for (const r of recipients) {
      const inserted = await one(
        db,
        "INSERT INTO access_review_notices(week_start,recipient_id) VALUES(date_trunc('week',now() AT TIME ZONE 'UTC')::date,$1) ON CONFLICT DO NOTHING RETURNING recipient_id",
        [r.id]
      );
      if (!inserted) continue;
      await alert(
        db,
        r.id,
        'Staff access review due',
        'One or more staff permissions require independent review. Open Access reviews.',
        'assurance'
      );
      n++;
    }
    return n;
  });
  const cleanup = await one(pool, 'SELECT prune_old_throttles() AS removed');
  return { members, staff, stale_throttle_records_removed: cleanup.removed };
}
