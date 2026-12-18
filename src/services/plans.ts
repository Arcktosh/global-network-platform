import type { ActionInput, Database, Row } from '../contracts.js';
import { subscriptionItem } from './orders.js';
import { pool, tx, one, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { config } from '../config.js';
import { positiveUnits, uuid, hash, httpError, requiredText } from '../security.js';
import { requireTerms } from './membership.js';
import { isPaused, runCommand } from './finance.js';
import { lockPolicy } from './governance.js';
import { prepare, execute, resolveAccount, verified } from './internal.js';

const query = `SELECT p.*,(SELECT title FROM catalog_items WHERE id=p.listing) AS listing_title,d.asset_id,d.balance,coalesce(d.payment_account::text,d.kind) AS source,
 coalesce(c.payment_account::text,c.kind) AS destination,coalesce(s.label,d.kind) AS source_name,
 coalesce(v.business_name,b.label,t.label,c.kind) AS destination_name,b.recipient,u.member_no,
 a.scale,a.symbol,a.network,r.failure,r.posting FROM transfer_plans p
 JOIN accounts d ON d.id=p.source_id JOIN accounts c ON c.id=p.destination_id
 JOIN assets a ON a.id=d.asset_id LEFT JOIN beneficiaries b ON b.id=p.beneficiary_id
 LEFT JOIN users u ON u.id=b.recipient LEFT JOIN vendor_profiles v ON v.id=b.vendor_id
 LEFT JOIN payment_accounts s ON s.id=d.payment_account LEFT JOIN payment_accounts t ON t.id=c.payment_account
 LEFT JOIN LATERAL (SELECT failure,posting FROM plan_results WHERE plan_id=p.id ORDER BY due_at DESC LIMIT 1) r ON true`;

export async function getPlans(input: ActionInput) {
  const id = input.session.id;
  const plans = await pool.query(
    query + " WHERE p.owner_id=$1 ORDER BY (p.state='active') DESC,p.created_at DESC LIMIT 100",
    [id]
  );
  const controls = await pool.query(
    `SELECT a.asset_id,a.balance,c.*,coalesce(p.label,a.kind) label FROM account_controls c
    JOIN accounts a ON a.id=c.account_id LEFT JOIN payment_accounts p ON p.id=a.payment_account
    WHERE a.user_id=$1 AND p.archived_at IS NULL AND (target IS NOT NULL OR single_max IS NOT NULL)`,
    [id]
  );
  const policies = await pool.query('SELECT asset_id,cooling_hours FROM active_finance_policies WHERE enabled');
  return { plans: plans.rows, controls: controls.rows, policies: policies.rows };
}

export async function postPlansControls(input: ActionInput) {
  const id = input.session.id,
    b = input.body,
    asset = uuid(b.asset),
    account = requiredText(b.account, 36);
  const amount = (x: unknown) => (x == null || x === '' ? null : positiveUnits(x));
  const target = amount(b.target),
    max = amount(b.max),
    daily = amount(b.daily);
  if (!!max !== !!daily || (max && BigInt(max) > BigInt(daily!)))
    throw httpError(400, 'Provide both limits with a daily total at least as high as the single limit');
  await tx(async (db) => {
    await consumeMfa(db, id, b.code, b.password);
    if (!(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [asset])))
      throw httpError(409, 'Asset unavailable');
    const source = await resolveAccount(db, id, asset, account);
    await db.query(
      `INSERT INTO account_controls(account_id,target,single_max,daily_max) VALUES($1,$2,$3,$4)
    ON CONFLICT(account_id) DO UPDATE SET target=excluded.target,single_max=excluded.single_max,daily_max=excluded.daily_max`,
      [source, target, max, daily]
    );
    await audit(db, id, 'account.controls', source, { max, daily, target });
    await alert(
      db,
      id,
      'Account settings updated',
      'Review your savings target and spending limits in Payment plans.',
      'funds'
    );
  });
  return { ok: true };
}

export async function postPlans(input: ActionInput) {
  const b = input.body,
    user = input.session.id,
    asset = uuid(b.asset),
    from = requiredText(b.from, 36),
    to = requiredText(b.to, 36);
  const payee = b.beneficiary ? uuid(b.beneficiary) : null,
    cap = positiveUnits(b.cap),
    bp = b.basis_points ?? null;
  const { cadence, runs } = b,
    start = new Date(b.start);
  if (
    typeof b.start !== 'string' ||
    !Number.isFinite(+start) ||
    +start <= Date.now() ||
    +start > Date.now() + 366 * 86400000
  )
    throw httpError(400, 'Enter a future start within one year');
  if (
    !['once', 'daily', 'weekly', 'monthly'].includes(cadence) ||
    !Number.isInteger(runs) ||
    runs < 1 ||
    runs > 366 ||
    (cadence === 'once' && runs !== 1)
  )
    throw httpError(400, 'Choose a valid frequency and number of payments');
  if (bp !== null && (payee || !Number.isInteger(bp) || bp < 1 || bp > 10000))
    throw httpError(400, 'Allocate 0.01–100% between your own accounts');
  const recipient = payee
    ? (await one(pool, 'SELECT recipient FROM beneficiaries WHERE id=$1 AND sender=$2', [payee, user]))?.recipient
    : null;
  if (payee && !recipient) throw httpError(404, 'Unknown beneficiary');
  const listing = b.listing ? uuid(b.listing) : null;
  if (listing && (!payee || cadence !== 'monthly' || runs < 2))
    throw httpError(400, 'Subscriptions require at least two monthly payments');
  const fingerprint = hash(
    JSON.stringify(['plan', asset, from, to, payee, cap, bp, cadence, runs, start, ...(listing ? [listing] : [])])
  );
  return await runCommand(
    input,
    fingerprint,
    async (db, id, key) => {
      if (
        await one(
          db,
          "SELECT id FROM spend_holds WHERE member_id=$1 AND released_at IS NULL AND (mode='frozen' OR $2::boolean)",
          [id, !!payee]
        )
      )
        throw httpError(409, 'Spending restricted');
      const route = await prepare(db, { id, asset, from, to, payee, recipient });
      if (listing) await subscriptionItem(db, listing, payee!, asset, cap);
      const policy = await lockPolicy(db, asset);
      const fee = payee ? (b.fee ?? '0') : '0';
      if (payee && policy?.transfer_fee !== fee) throw httpError(409, 'Review the current payment fee');
      if (!policy?.enabled || BigInt(cap) + BigInt(fee) > BigInt(policy.transfer_max))
        throw httpError(409, 'Check the asset policy and maximum transfer');
      if (
        payee &&
        !(await one(db, "SELECT id FROM beneficiaries WHERE id=$1 AND changed_at+$2::int*interval '1 hour'<=$3", [
          payee,
          policy.cooling_hours,
          start,
        ]))
      )
        throw httpError(409, 'Choose a date after the beneficiary waiting period');
      if (
        (await one(db, "SELECT count(*)::int n FROM transfer_plans WHERE owner_id=$1 AND state='active'", [id]))
          .n >= 50
      )
        throw httpError(409, 'Cancel a plan before adding another');
      await db.query(
        `INSERT INTO transfer_plans(id,owner_id,source_id,destination_id,beneficiary_id,cap,basis_points,cadence,starts_at,next_at,runs,authorized_fee,listing)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,$12)`,
        [key, id, route.debit, route.credit, payee, cap, bp, cadence, start, runs, fee, listing]
      );
      await audit(db, id, 'plan.authorized', key);
      await alert(db, id, 'Payment plan authorized', 'Review or cancel in Payment plans.', 'funds');
      return { id: key };
    },
    { internal: true, recipient }
  );
}

export async function postPlansByIdCancel(input: ActionInput) {
  const plan = uuid(input.params.id),
    user = input.session.id;
  await tx(async (db) => {
    if (
      !(await one(
        db,
        "UPDATE transfer_plans SET state='cancelled' WHERE id=$1 AND owner_id=$2 AND state='active' RETURNING id",
        [plan, user]
      ))
    )
      throw httpError(409, 'Plan unavailable');
    await audit(db, user, 'plan.cancelled', plan);
  });
  return { ok: true };
}

export function allocation(balance: string, bp: number, cap: string) {
  const share = bp === null ? BigInt(cap) : (BigInt(balance) * BigInt(bp)) / 10000n;
  return String(share > BigInt(cap) ? BigInt(cap) : share);
}
async function runDue(db: Database, hint: Row) {
  await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [
    [hint.owner_id, hint.recipient].filter(Boolean),
  ]);
  const p = await one(
    db,
    query + " WHERE p.id=$1 AND p.state='active' AND p.next_at<=now() FOR UPDATE OF p SKIP LOCKED",
    [hint.id]
  );
  if (!p) return false;
  const id = p.owner_id;
  await db.query('SAVEPOINT payment');
  try {
    await db.query('SELECT pg_advisory_xact_lock_shared(702001)');
    if (!config.internal || (await isPaused(db, true))) throw httpError(423, 'Financial operations paused');
    if (Date.now() - p.next_at.getTime() >= 86400000) throw httpError(409, 'Payment missed by at least one day');
    await requireTerms(db, id);
    await verified(db, id);
    const route = await prepare(db, {
      id,
      asset: p.asset_id,
      from: p.source,
      to: p.destination,
      payee: p.beneficiary_id,
      recipient: p.recipient,
    });
    if (route.debit !== p.source_id || route.credit !== p.destination_id) throw httpError(409, 'Account changed');
    const amount = allocation(p.balance, p.basis_points, p.cap);
    if (amount === '0') throw httpError(409, 'Allocation is below one atomic unit');
    const item = p.listing ? await subscriptionItem(db, p.listing, p.beneficiary_id, p.asset_id, amount) : null;
    const result = await execute(db, route, amount, 'plan:' + p.id + ':' + p.completed, p.authorized_fee);
    if (item)
      await db.query(
        `INSERT INTO vendor_invoices(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at,item_id,quantity,posting,subscription_plan)
   VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,now()+interval '1 day',$7,1,$8,$9)`,
        [item.vendor_id, id, p.beneficiary_id, p.asset_id, amount, item.title, item.id, result.id, p.id]
      );
    await db.query('INSERT INTO plan_results(plan_id,due_at,posting) VALUES($1,$2,$3)', [
      p.id,
      p.next_at,
      result.id,
    ]);
    // Monthly payments are always anchored to the original UTC day, even after February.
    await db.query(
      `UPDATE transfer_plans SET completed=completed+1,
   state=CASE WHEN completed+1=runs THEN 'completed' ELSE 'active' END,
   next_at=CASE WHEN completed+1=runs THEN next_at ELSE
   ((starts_at AT TIME ZONE 'UTC')+(completed+1)*CASE cadence WHEN 'daily' THEN interval '1 day'
      WHEN 'weekly' THEN interval '7 days' ELSE interval '1 month' END) AT TIME ZONE 'UTC' END WHERE id=$1`,
      [p.id]
    );
    await audit(db, id, 'plan.posted', p.id, { posting: result.id });
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    const status = 'status' in err && err.status;
    if (!status && (!('code' in err) || err.code !== 'P0001')) throw err;
    await db.query('ROLLBACK TO SAVEPOINT payment');
    const reason = status ? err.message : 'Payment blocked by balance or policy';
    await db.query("UPDATE transfer_plans SET state='stopped' WHERE id=$1", [p.id]);
    await db.query('INSERT INTO plan_results(plan_id,due_at,failure) VALUES($1,$2,$3)', [p.id, p.next_at, reason]);
    await audit(db, id, 'plan.stopped', p.id);
    await alert(
      db,
      id,
      'Payment plan stopped',
      'Review the reason in Payment plans. No automatic retry will be made.',
      'funds'
    );
  }
  return true;
}
export async function runPlans() {
  if (!config.internal) return 0;
  const due =
    await pool.query(`SELECT p.id,p.owner_id,b.recipient FROM transfer_plans p LEFT JOIN beneficiaries b ON b.id=p.beneficiary_id
 WHERE p.state='active' AND p.next_at<=now() ORDER BY p.next_at LIMIT 100`);
  let n = 0;
  for (const hint of due.rows) if (await tx((db) => runDue(db, hint))) n++;
  return n;
}
