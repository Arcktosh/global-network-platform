import type { ActionInput, Database, Row } from '../contracts.js';
import { config } from '../config.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { httpError, positiveUnits, requiredText, uuid } from '../security.js';
import { verifiedRequirements } from './documents.js';
import { accounts, post } from './finance.js';
import { csvReport } from '../reporting.js';
const amountFields = ['transfer_max', 'transfer_daily', 'purchase_max', 'purchase_daily', 'review_threshold'];
function int(v: number, min: number, max: number) {
  if (!Number.isSafeInteger(v) || v < min || v > max) throw httpError(400, 'Invalid policy integer');
  return v;
}
export async function lockPolicy(db: Database, asset: string, exclusive = false) {
  await db.query(
    'SELECT pg_advisory_xact_lock' + (exclusive ? '' : '_shared') + "(hashtextextended('finance-policy:'||$1,0))",
    [asset]
  );
  return one(db, 'SELECT * FROM active_finance_policies WHERE asset_id=$1', [asset]);
}
export async function enforceLimits(
  db: Database,
  user: string,
  asset: string,
  amount: string,
  purchase = false,
  expectedFee: string | null = null
) {
  const p = await lockPolicy(db, asset);
  if (!p?.enabled) throw httpError(423, 'Asset financial policy is not enabled');
  if (expectedFee !== null) {
    if (expectedFee !== p.transfer_fee) throw httpError(409, 'Fee changed. Review the total again.');
    amount = String(BigInt(amount) + BigInt(p.transfer_fee));
  }
  const max = p[purchase ? 'purchase_max' : 'transfer_max'],
    daily = p[purchase ? 'purchase_daily' : 'transfer_daily'];
  if (BigInt(amount) > BigInt(max)) throw httpError(409, 'Amount exceeds the configured transaction limit');
  // Gross accepted amounts, including subsequently failed purchases, in the rolling last 24h.
  const sql = purchase
    ? "SELECT COALESCE(sum(amount),0)::text AS total FROM orders WHERE user_id=$1 AND asset_id=$2 AND created_at>=now()-interval '24 hours'"
    : "SELECT COALESCE(sum(amount),0)::text AS total FROM journal WHERE actor_id=$1 AND asset_id=$2 AND kind IN ('vault_to_payment','payment_to_vault','account_transfer','member_transfer','member_refund','transfer_fee') AND created_at>=now()-interval '24 hours'";
  const { total } = await one(db, sql, [user, asset]);
  if (BigInt(total) + BigInt(amount) > BigInt(daily)) throw httpError(409, 'Rolling 24-hour asset limit exceeded');
  return p;
}
export async function createOrderReview(db: Database, order: string, policy: Row, amount: string) {
  const manual = BigInt(amount) >= BigInt(policy.review_threshold);
  await db.query(
    "INSERT INTO finance_order_reviews(order_id,policy_id,state,due_at) VALUES($1,$2,$3,CASE WHEN $3='pending' THEN now()+$4::int*interval '1 hour' ELSE NULL END)",
    [order, policy.id, manual ? 'pending' : 'automatic', policy.review_hours]
  );
  return manual;
}
async function freshStaff(db: Database, input: ActionInput, permission: string) {
  const id = input.session.id;
  await consumeMfa(db, id, input.body.code, input.body.password);
  if (
    !(await one(
      db,
      `SELECT u.id FROM users u JOIN staff_assignments s ON s.user_id=u.id JOIN staff_roles r ON r.id=s.role_id JOIN effective_permissions p ON p.role_id=r.id
 WHERE u.id=$1 AND u.role='admin' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND s.active AND r.active AND p.permission=$2`,
      [id, permission]
    ))
  )
    throw httpError(403, 'Staff permission no longer active');
  return id;
}
async function eligible(db: Database, id: string) {
  const u = await one(
    db,
    `SELECT id FROM users WHERE id=$1 AND role='member' AND status='verified' AND email_verified_at IS NOT NULL AND mfa_secret IS NOT NULL AND NOT mfa_recovery_required AND member_compliance_ready(id) AND terms_current(id) AND NOT EXISTS(SELECT FROM spend_holds WHERE member_id=$1 AND released_at IS NULL) FOR UPDATE`,
    [id]
  );
  return !!u && (await verifiedRequirements(db, id));
}
async function canReview(db: Database, id: string) {
  return !!(await one(
    db,
    `SELECT u.id FROM users u JOIN staff_assignments s ON s.user_id=u.id JOIN staff_roles r ON r.id=s.role_id JOIN effective_permissions p ON p.role_id=r.id
 WHERE u.id=$1 AND u.role='admin' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND u.mfa_secret IS NOT NULL AND NOT u.mfa_recovery_required AND s.active AND r.active AND p.permission='finance.review'`,
    [id]
  ));
}
export async function captureReconciliation(db: Database, actor: string | null = null) {
  // Consistent single-statement snapshot of financial exceptions; separate immutable acknowledgements never clear the live signal.
  const r = await one(
    db,
    `INSERT INTO reconciliation_runs(run_day,started_by)
 VALUES(CASE WHEN $1::uuid IS NULL THEN (now() AT TIME ZONE 'UTC')::date END,$1) ON CONFLICT(run_day) DO NOTHING RETURNING id`,
    [actor]
  );
  if (!r) return null;
  const findings = await db.query(
    'INSERT INTO reconciliation_findings(run_id,code,asset_id,entity_key,expected,observed) SELECT $1,code,asset_id,entity_key,expected,observed FROM financial_exceptions',
    [r.id]
  );
  if (!actor)
    await db.query(
      `WITH movements AS (
  SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal
 ), expected AS (SELECT id,sum(delta) balance FROM movements GROUP BY id), counts AS (
  SELECT asset_id,count(*) n FROM journal GROUP BY asset_id)
 INSERT INTO daily_reports(run_id,asset_id,member_total,fee_total,net,differences,postings)
 SELECT $1,a.id,coalesce(sum(c.balance) FILTER(WHERE c.user_id IS NOT NULL),0),
  coalesce(sum(c.balance) FILTER(WHERE c.kind='fees'),0),coalesce(sum(c.balance),0),
  count(*) FILTER(WHERE c.balance<>coalesce(e.balance,0)),coalesce(k.n,0)
 FROM assets a LEFT JOIN accounts c ON c.asset_id=a.id LEFT JOIN expected e ON e.id=c.id
 LEFT JOIN counts k ON k.asset_id=a.id GROUP BY a.id,k.n`,
      [r.id]
    );
  await audit(db, actor, 'finance.reconciliation_captured', r.id, { findings: findings.rowCount });
  return { id: r.id, findings: findings.rowCount };
}
const accessSnapshot = `jsonb_build_object('role_id',r.id,'role',r.label,'assignment_active',s.active,'role_active',r.active,'status',u.status,'assigned_at',s.assigned_at,'mfa_enabled',u.mfa_secret IS NOT NULL,'recovery_required',u.mfa_recovery_required,'passkey_enrolled',EXISTS(SELECT 1 FROM passkeys k WHERE k.user_id=u.id),'permissions',ARRAY(SELECT p.permission FROM effective_permissions p WHERE p.role_id=r.id ORDER BY p.permission))`;
export async function getAdminGovernance() {
  const [assets, policies, orders, health] = await Promise.all([
    pool.query('SELECT id,symbol,network,scale,active FROM assets ORDER BY symbol,network'),
    pool.query(
      "SELECT p.*,u.name requester,v.name decider FROM finance_policy_changes p JOIN users u ON u.id=p.requested_by LEFT JOIN users v ON v.id=p.decided_by WHERE p.status='pending' OR p.id IN (SELECT id FROM active_finance_policies) ORDER BY p.revision DESC"
    ),
    pool.query(`SELECT o.id,o.user_id,o.destination,o.product_title,o.amount::text,o.status,o.created_at,a.symbol,a.network,a.scale,r.state,r.policy_id,r.due_at,r.first_reviewer,r.first_note,r.final_reviewer,r.final_note,r.first_at,r.final_at
    FROM orders o JOIN assets a ON a.id=o.asset_id JOIN finance_order_reviews r ON r.order_id=o.id ORDER BY (r.state IN ('pending','first_approved') AND o.status='queued') DESC,o.created_at DESC LIMIT 200`),
    one(pool, 'SELECT * FROM governance_health'),
  ]);
  return {
    assets: assets.rows,
    policies: policies.rows,
    orders: orders.rows,
    health,
    gatewayConfigured: config.gateway,
  };
}

export async function getAdminGovernancePoliciesHistory(input: ActionInput) {
  const asset = uuid(input.query.asset);
  return (
    await pool.query('SELECT * FROM finance_policy_changes WHERE asset_id=$1 ORDER BY revision DESC LIMIT 200', [
      asset,
    ])
  ).rows;
}

export async function postAdminGovernancePolicies(input: ActionInput) {
  const b = input.body,
    asset = uuid(b.asset_id),
    baseId = b.base_id ? uuid(b.base_id) : null,
    reason = requiredText(b.reason, 1000),
    values = amountFields.map((k) => positiveUnits(b[k]));
  if (
    typeof b.enabled !== 'boolean' ||
    BigInt(values[1]) < BigInt(values[0]) ||
    BigInt(values[3]) < BigInt(values[2]) ||
    BigInt(values[4]) > BigInt(values[2])
  )
    throw httpError(400, 'Invalid financial policy limits');
  const fee = b.transfer_fee === undefined || b.transfer_fee === '0' ? '0' : positiveUnits(b.transfer_fee);
  if (BigInt(fee) >= BigInt(values[0])) throw httpError(400, 'Fee must be below the transfer maximum');
  const hours = int(b.review_hours, 1, 720),
    activity = int(b.activity_count, 1, 100000),
    cooling = int(b.cooling_hours, 0, 720);
  const result = await tx(async (db) => {
    const actor = await freshStaff(db, input, 'finance.policy'),
      base = await lockPolicy(db, asset, true);
    if (!(await one(db, 'SELECT id FROM assets WHERE id=$1', [asset]))) throw httpError(404, 'Asset not found');
    if ((base?.id || null) !== baseId)
      throw httpError(409, 'Active policy changed; reload before proposing revision');
    if (await one(db, "SELECT id FROM finance_policy_changes WHERE asset_id=$1 AND status='pending'", [asset]))
      throw httpError(409, 'A policy request is already pending');
    const r = await one(
      db,
      'INSERT INTO finance_policy_changes(asset_id,base_id,enabled,transfer_max,transfer_daily,purchase_max,purchase_daily,review_threshold,review_hours,activity_count,requested_by,reason,cooling_hours,transfer_fee) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id',
      [asset, base?.id || null, b.enabled, ...values, hours, activity, actor, reason, cooling, fee]
    );
    await audit(db, actor, 'finance.policy_requested', r.id, { asset });
    return r;
  });
  return result;
}

export async function postAdminGovernancePoliciesByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    b = input.body,
    note = requiredText(b.note, 1000);
  if (!['approve', 'reject'].includes(b.decision)) throw httpError(400, 'Invalid decision');
  await tx(async (db) => {
    const actor = await freshStaff(db, input, 'finance.policy'),
      hint = await one(db, 'SELECT asset_id FROM finance_policy_changes WHERE id=$1', [id]);
    if (!hint) throw httpError(404, 'Policy not found');
    const current = await lockPolicy(db, hint.asset_id, true),
      p = await one(db, 'SELECT * FROM finance_policy_changes WHERE id=$1 FOR UPDATE', [id]);
    if (p.status !== 'pending') throw httpError(409, 'Policy is not pending');
    if (p.requested_by === actor) throw httpError(403, 'Independent administrator required');
    if (b.decision === 'approve' && (current?.id || null) !== p.base_id)
      throw httpError(409, 'Policy changed; submit a new proposal');
    await db.query(
      'UPDATE finance_policy_changes SET status=$2,decided_by=$3,decision_note=$4,decided_at=now() WHERE id=$1',
      [id, b.decision === 'approve' ? 'approved' : 'rejected', actor, note]
    );
    await audit(db, actor, 'finance.policy_' + b.decision, id, { asset: p.asset_id });
  });
  return { ok: true };
}

export async function postAdminGovernanceOrdersByIdReview(input: ActionInput) {
  const id = uuid(input.params.id),
    b = input.body,
    note = requiredText(b.note, 1000);
  if (!['approve', 'reject'].includes(b.decision)) throw httpError(400, 'Invalid decision');
  const result = await tx(async (db) => {
    const actor = await freshStaff(db, input, 'finance.review');
    // Read the member before locking order, consistent with member command serialization.
    const hint = await one(db, 'SELECT user_id,asset_id FROM orders WHERE id=$1', [id]);
    if (!hint) throw httpError(404, 'Order not found');
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [hint.user_id]);
    const o = await one(db, 'SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]);
    const r = await one(db, 'SELECT * FROM finance_order_reviews WHERE order_id=$1 FOR UPDATE', [id]);
    if (o.status !== 'queued' || !r || !['pending', 'first_approved'].includes(r.state))
      throw httpError(409, 'Order is not awaiting review');
    if (!r.policy_id) throw httpError(409, 'Legacy order requires offline provider reconciliation');
    if (b.decision === 'reject') {
      const ac = await accounts(db, o.user_id, o.asset_id);
      await db.query(
        "UPDATE finance_order_reviews SET state='rejected',final_reviewer=$2,final_note=$3,final_at=now() WHERE order_id=$1",
        [id, actor, note]
      );
      await post(db, {
        asset: o.asset_id,
        debit: ac.hold.id,
        credit: ac.payment.id,
        amount: o.amount,
        kind: 'purchase_failed',
        reference: 'order:' + id + ':final',
        actor,
      });
      await db.query("UPDATE orders SET status='failed',settled_at=now() WHERE id=$1", [id]);
      await audit(db, actor, 'finance.order_rejected', id);
      await alert(
        db,
        o.user_id,
        'Purchase declined',
        'The reserved amount has been returned to your payment account.',
        'funds'
      );
      return { state: 'rejected' };
    }
    await db.query('SELECT pg_advisory_xact_lock_shared(702001)');
    const policy = await lockPolicy(db, o.asset_id);
    const pause = await one(db, "SELECT value FROM settings WHERE key='funds_paused' FOR SHARE");
    if (
      !config.gateway ||
      pause?.value !== false ||
      !policy?.enabled ||
      BigInt(o.amount) > BigInt(policy.purchase_max) ||
      !(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [o.asset_id])) ||
      !(await eligible(db, o.user_id))
    )
      throw httpError(409, 'Current financial controls do not permit release');
    if (r.state === 'pending') {
      await db.query(
        "UPDATE finance_order_reviews SET state='first_approved',first_reviewer=$2,first_note=$3,first_at=now() WHERE order_id=$1",
        [id, actor, note]
      );
      await audit(db, actor, 'finance.order_first_approved', id);
      return { state: 'first_approved' };
    }
    if (r.first_reviewer === actor) throw httpError(403, 'A different administrator must give final approval');
    if (!(await canReview(db, r.first_reviewer)))
      throw httpError(409, 'First reviewer is no longer eligible; reject this order and submit a new one');
    await db.query(
      "UPDATE finance_order_reviews SET state='approved',final_reviewer=$2,final_note=$3,final_at=now() WHERE order_id=$1",
      [id, actor, note]
    );
    await audit(db, actor, 'finance.order_approved', id);
    await alert(
      db,
      o.user_id,
      'Purchase approved',
      'Your purchase has been approved for provider dispatch; settlement is not yet confirmed.',
      'funds'
    );
    return { state: 'approved' };
  });
  return result;
}

export async function getAdminGovernanceReconciliation() {
  const runs = (
    await pool.query(
      `SELECT r.*,count(f.id)::int findings,count(a.finding_id)::int acknowledged FROM reconciliation_runs r LEFT JOIN reconciliation_findings f ON f.run_id=r.id LEFT JOIN reconciliation_acknowledgements a ON a.finding_id=f.id GROUP BY r.id ORDER BY captured_at DESC LIMIT 50`
    )
  ).rows;
  const current = (
    await pool.query('SELECT code,count(*)::int count FROM financial_exceptions GROUP BY code ORDER BY code')
  ).rows;
  return { runs, current };
}

export async function getAdminGovernanceReconciliationById(input: ActionInput) {
  const id = uuid(input.params.id),
    run = await one(pool, 'SELECT * FROM reconciliation_runs WHERE id=$1', [id]);
  if (!run) throw httpError(404, 'Reconciliation not found');
  const offset = Number(input.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000)
    throw httpError(400, 'Invalid report offset');
  const rows = (
    await pool.query(
      `SELECT f.*,a.symbol,a.network,k.reviewed_by,k.note,k.created_at AS acknowledged_at FROM reconciliation_findings f JOIN assets a ON a.id=f.asset_id LEFT JOIN reconciliation_acknowledgements k ON k.finding_id=f.id WHERE f.run_id=$1 ORDER BY f.code,f.id LIMIT 101 OFFSET $2`,
      [id, offset]
    )
  ).rows;
  const findings = rows.slice(0, 100);
  if (input.query.format === 'csv')
    return csvReport(
      'reconciliation-' + id + '-' + offset,
      [
        'finding_id',
        'code',
        'asset',
        'network',
        'reference',
        'expected',
        'observed',
        'reviewer',
        'note',
        'acknowledged_utc',
      ],
      findings.map((f) => [
        f.id,
        f.code,
        f.symbol,
        f.network,
        f.entity_key,
        f.expected,
        f.observed,
        f.reviewed_by,
        f.note,
        f.acknowledged_at?.toISOString(),
      ])
    );
  return { run, findings, offset, hasMore: rows.length > 100 };
}

export async function postAdminGovernanceReconciliation(input: ActionInput) {
  const r = await tx(async (db) => captureReconciliation(db, await freshStaff(db, input, 'finance.reconcile')));
  return r;
}

export async function postAdminGovernanceFindingsByIdAcknowledge(input: ActionInput) {
  const id = uuid(input.params.id),
    note = requiredText(input.body.note, 2000);
  await tx(async (db) => {
    const actor = await freshStaff(db, input, 'finance.reconcile');
    if (!(await one(db, 'SELECT id FROM reconciliation_findings WHERE id=$1', [id])))
      throw httpError(404, 'Finding not found');
    const r = await one(
      db,
      'INSERT INTO reconciliation_acknowledgements(finding_id,reviewed_by,note) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING finding_id',
      [id, actor, note]
    );
    if (!r) throw httpError(409, 'Finding is already acknowledged');
    await audit(db, actor, 'finance.finding_acknowledged', id);
  });
  return { ok: true };
}

export async function getAdminAccessReviews() {
  const rows = (
    await pool.query(
      'SELECT target_id AS id,name,email,snapshot,outcome,note,reviewed_by,reviewed_at,unchanged,review_due_at,review_state FROM staff_review_schedule ORDER BY name'
    )
  ).rows;
  return rows;
}

export async function postAdminAccessReviewsById(input: ActionInput) {
  const target = uuid(input.params.id),
    b = input.body,
    note = requiredText(b.note, 2000);
  if (!['retain', 'remediate'].includes(b.outcome) || !b.snapshot || typeof b.snapshot !== 'object')
    throw httpError(400, 'Invalid review');
  await tx(async (db) => {
    const actor = await freshStaff(db, input, 'access.review');
    if (actor === target) throw httpError(403, 'Cannot review your own access');
    const r = await one(
      db,
      `SELECT ${accessSnapshot} AS snapshot,(${accessSnapshot}=$2::jsonb) AS matches FROM users u JOIN staff_assignments s ON s.user_id=u.id JOIN staff_roles r ON r.id=s.role_id WHERE u.id=$1 AND u.role='admin' FOR UPDATE OF u,s`,
      [target, JSON.stringify(b.snapshot)]
    );
    if (!r) throw httpError(404, 'Staff record not found');
    if (!r.matches) throw httpError(409, 'Access changed; reload before reviewing');
    const review = await one(
      db,
      'INSERT INTO staff_access_reviews(target_id,reviewed_by,snapshot,outcome,note) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [target, actor, JSON.stringify(r.snapshot), b.outcome, note]
    );
    await audit(db, actor, 'staff.access_reviewed', review.id, { target, outcome: b.outcome });
  });
  return { ok: true };
}
