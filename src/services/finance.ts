import type {
  ActionInput,
  PublicInput,
  Database,
  Row,
  Posting,
  CommandOptions,
  CommandHandler,
} from '../contracts.js';
import { requireTerms } from './membership.js';
import { enforceLimits, createOrderReview } from './governance.js';
import { config } from '../config.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { consumeMfa, requireLiveSession } from './auth.js';
import { verifiedRequirements } from './documents.js';
import { httpError, uuid, positiveUnits, requiredText, hash } from '../security.js';
export async function accounts(db: Database, user: string, asset: string) {
  for (const k of ['vault', 'payment', 'hold'])
    await db.query('INSERT INTO accounts(user_id,asset_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
      user,
      asset,
      k,
    ]);
  for (const k of ['custody', 'settled'])
    await db.query('INSERT INTO accounts(asset_id,kind) VALUES($1,$2) ON CONFLICT DO NOTHING', [asset, k]);
  const rows = (
    await db.query('SELECT id,kind,balance FROM accounts WHERE asset_id=$1 AND (user_id=$2 OR user_id IS NULL)', [
      asset,
      user,
    ])
  ).rows;
  return Object.fromEntries(rows.map((r) => [r.kind, r]));
}
export async function post(
  db: Database,
  {
    asset,
    debit,
    credit,
    amount,
    kind,
    reference,
    actor = null,
    beneficiary = null,
    refund = null,
    fee = '0',
  }: Posting
) {
  return one(
    db,
    'INSERT INTO journal(asset_id,debit_id,credit_id,amount,kind,reference,actor_id,beneficiary_id,refund_of,fee_amount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
    [asset, debit, credit, positiveUnits(amount), kind, reference, actor, beneficiary, refund, fee]
  );
}
export async function isPaused(db: Database, lock = false) {
  return (
    (await one(db, "SELECT value FROM settings WHERE key='funds_paused'" + (lock ? ' FOR SHARE' : '')))?.value !==
    false
  );
}
export async function memberEligible(db: Database, user: Row) {
  return (
    user.role === 'member' &&
    user.status === 'verified' &&
    !!user.email_verified_at &&
    !user.mfa_recovery_required &&
    !!user.mfa_secret &&
    (await one(db, 'SELECT member_compliance_ready($1) AS ready', [user.id])).ready &&
    (await verifiedRequirements(db, user.id)) &&
    (await one(db, 'SELECT terms_current($1) ok', [user.id])).ok
  );
}
export async function runCommand<T>(
  input: ActionInput,
  fingerprint: string,
  fn: CommandHandler<T>,
  { internal = false, recipient, recipients = [] }: CommandOptions = {}
): Promise<T> {
  const { id } = input.session,
    key = uuid(input.body.key);
  return tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [
      recipient ? [id, recipient, ...recipients] : [id, ...recipients],
    ]);
    await requireLiveSession(db, input);
    const prior = await one(db, 'SELECT fingerprint,response FROM commands WHERE user_id=$1 AND key=$2', [
      id,
      key,
    ]);
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw httpError(409, 'Idempotency key already used for a different command');
      return prior.response;
    }
    if (await one(db, 'SELECT id FROM member_freezes WHERE member_id=$1 AND released_at IS NULL', [id]))
      throw httpError(409, 'Spending frozen');
    await db.query('SELECT pg_advisory_xact_lock_shared(702001)');
    await requireTerms(db, id);
    if (!(internal ? config.internal : config.gateway) || (await isPaused(db, true)))
      throw httpError(423, 'Financial operations are disabled');
    const u = await consumeMfa(db, id, input.body.code, input.body.password);
    if (!(await memberEligible(db, u))) throw httpError(403, 'Verified membership and MFA are required');
    const response = await fn(db, id, key);
    await db.query('INSERT INTO commands(user_id,key,fingerprint,response) VALUES($1,$2,$3,$4)', [
      id,
      key,
      fingerprint,
      JSON.stringify(response),
    ]);
    return response;
  });
}
export async function getFinance(input: ActionInput) {
  const id = input.session.id;
  const user = await one(
    pool,
    'SELECT id,role,status,mfa_secret,email_verified_at,mfa_recovery_required FROM users WHERE id=$1',
    [id]
  );
  const rows = (
    await pool.query(
      `SELECT a.id,a.symbol,a.network,a.scale,a.active,
    COALESCE(v.balance,0)::text AS vault,COALESCE(p.balance,0)::text AS payment,COALESCE(h.balance,0)::text AS hold,
    d.address,COALESCE(fp.transfer_fee,0)::text transfer_fee,COALESCE(fp.enabled,false) AS policy_enabled FROM assets a LEFT JOIN active_finance_policies fp ON fp.asset_id=a.id LEFT JOIN accounts v ON v.asset_id=a.id AND v.user_id=$1 AND v.kind='vault'
    LEFT JOIN accounts p ON p.asset_id=a.id AND p.user_id=$1 AND p.kind='payment'
    LEFT JOIN accounts h ON h.asset_id=a.id AND h.user_id=$1 AND h.kind='hold'
    LEFT JOIN deposit_addresses d ON d.asset_id=a.id AND d.user_id=$1 WHERE a.active OR v.id IS NOT NULL ORDER BY a.symbol,a.network`,
      [id]
    )
  ).rows;
  const enabled =
    !input.session.spending_frozen &&
    config.gateway &&
    !(await isPaused(pool)) &&
    (await memberEligible(pool, user));
  return {
    enabled,
    agreementsCurrent: (await one(pool, 'SELECT terms_current($1) ok', [id])).ok,
    gatewayConfigured: config.gateway,
    paused: await isPaused(pool),
    assets: rows.map((r) => ({ ...r, address: enabled && r.active && r.policy_enabled ? r.address : null })),
  };
}

export async function getFinanceHistory(input: ActionInput) {
  return (
    await pool.query(
      `SELECT j.id,j.amount::text,j.kind,j.created_at,a.symbol,a.network,a.scale,
 CASE WHEN d.user_id=$1 THEN COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=d.payment_account),d.kind) WHEN j.kind='member_transfer' THEN 'member' ELSE 'external' END AS source, CASE WHEN c.user_id=$1 THEN COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=c.payment_account),c.kind) WHEN j.kind='member_transfer' THEN 'member' ELSE 'external' END AS destination
 FROM journal j JOIN accounts d ON d.id=j.debit_id JOIN accounts c ON c.id=j.credit_id JOIN assets a ON a.id=j.asset_id
 WHERE d.user_id=$1 OR c.user_id=$1 ORDER BY j.created_at DESC LIMIT 200`,
      [input.session.id]
    )
  ).rows;
}

export async function postFinanceTransfer(input: ActionInput) {
  const asset = uuid(input.body.asset),
    amount = positiveUnits(input.body.amount),
    direction = input.body.direction;
  if (!['vault_to_payment', 'payment_to_vault'].includes(direction))
    throw httpError(400, 'Invalid transfer direction');
  const fingerprint = hash(JSON.stringify(['transfer', asset, amount, direction]));
  const result = await runCommand(input, fingerprint, async (db, user, key) => {
    if (!(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [asset])))
      throw httpError(400, 'Asset unavailable');
    await enforceLimits(db, user, asset, amount);
    const ac = await accounts(db, user, asset),
      from = direction === 'vault_to_payment' ? 'vault' : 'payment',
      to = from === 'vault' ? 'payment' : 'vault';
    const j = await post(db, {
      asset,
      debit: ac[from].id,
      credit: ac[to].id,
      amount,
      kind: direction,
      reference: 'transfer:' + user + ':' + key,
      actor: user,
    });
    await audit(db, user, 'finance.transfer', j.id, { asset, amount, direction });
    await alert(db, user, 'Transfer completed', 'Funds moved between your vault and payment account.', 'funds');
    return { id: j.id, status: 'completed' };
  });
  return result;
}

export async function getProducts() {
  return (
    await pool.query(
      `SELECT p.id,p.title,p.description,p.amount::text,m.name AS merchant,a.id AS asset,a.symbol,a.network,a.scale,COALESCE(fp.enabled,false) AS policy_enabled FROM products p JOIN merchants m ON m.id=p.merchant_id JOIN assets a ON a.id=m.asset_id LEFT JOIN active_finance_policies fp ON fp.asset_id=a.id WHERE p.active AND m.active AND a.active ORDER BY p.title LIMIT 200`
    )
  ).rows;
}

export async function getOrders(input: ActionInput) {
  return (
    await pool.query(
      `SELECT o.id,o.product_title,o.amount::text,o.status,o.created_at,a.symbol,a.network,a.scale,r.state AS review_state FROM orders o JOIN assets a ON a.id=o.asset_id LEFT JOIN finance_order_reviews r ON r.order_id=o.id WHERE o.user_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [input.session.id]
    )
  ).rows;
}

export async function postOrders(input: ActionInput) {
  const product = uuid(input.body.product),
    amount = positiveUnits(input.body.amount),
    asset = uuid(input.body.asset);
  const result = await runCommand(
    input,
    hash(JSON.stringify(['order', product, amount, asset])),
    async (db, user, key) => {
      const p = await one(
        db,
        `SELECT p.*,m.asset_id,m.destination FROM products p JOIN merchants m ON m.id=p.merchant_id JOIN assets a ON a.id=m.asset_id WHERE p.id=$1 AND p.active AND m.active AND a.active`,
        [product]
      );
      if (!p || p.asset_id !== asset || p.amount !== amount)
        throw httpError(409, 'Price or availability changed. Review again.');
      const policy = await enforceLimits(db, user, asset, amount, true);
      const ac = await accounts(db, user, asset);
      const o = await one(
        db,
        'INSERT INTO orders(user_id,asset_id,product_id,product_title,destination,amount) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [user, asset, product, p.title, p.destination, amount]
      );
      await post(db, {
        asset,
        debit: ac.payment.id,
        credit: ac.hold.id,
        amount,
        kind: 'purchase_hold',
        reference: 'order:' + o.id + ':hold',
        actor: user,
      });
      const manual = await createOrderReview(db, o.id, policy, amount);
      await audit(db, user, 'purchase.queued', o.id, { amount, asset, review: manual });
      await alert(
        db,
        user,
        'Purchase submitted',
        manual
          ? 'Payment funds are reserved pending independent administrator review.'
          : 'Payment funds are reserved pending provider settlement.',
        'funds'
      );
      return { id: o.id, status: 'queued', review_state: manual ? 'pending' : 'automatic' };
    }
  );
  return result;
}

export async function getAdminFinance() {
  const assets = (
    await pool.query(`WITH movements AS (SELECT debit_id AS id,-amount AS delta FROM journal UNION ALL SELECT credit_id,amount FROM journal), totals AS (SELECT id,sum(delta) AS expected FROM movements GROUP BY id) SELECT a.id,a.symbol,a.network,a.scale,a.active,COALESCE(sum(c.balance),0)::text AS net,
  COALESCE(sum(c.balance) FILTER(WHERE c.kind IN ('vault','payment','hold','pocket')),0)::text AS liabilities,
  COALESCE(sum(c.balance) FILTER(WHERE c.kind='custody'),0)::text AS custody_offset,
  COALESCE(sum(c.balance) FILTER(WHERE c.kind='settled'),0)::text AS settled, count(c.id) FILTER(WHERE c.balance<>COALESCE(t.expected,0))::int AS mismatched_accounts FROM assets a LEFT JOIN accounts c ON c.asset_id=a.id LEFT JOIN totals t ON t.id=c.id GROUP BY a.id ORDER BY a.symbol`)
  ).rows;
  const orders = (
    await pool.query(
      'SELECT id,product_title,amount::text,status,asset_id,created_at,provider_reference FROM orders ORDER BY created_at DESC LIMIT 200'
    )
  ).rows;
  return { gatewayConfigured: config.gateway, paused: await isPaused(pool), assets, orders };
}

export async function postAdminFinancePause(input: ActionInput) {
  // Emergency freeze is one-way from the web UI. Resumption is an offline operational procedure.
  await tx(async (db) => {
    await consumeMfa(db, input.session.id, input.body.code, input.body.password);
    await db.query("UPDATE settings SET value='true' WHERE key='funds_paused'");
    await audit(db, input.session.id, 'finance.emergency_pause', null);
  });
  return { ok: true };
}
export async function getGatewayV1Provision() {
  if (await isPaused(pool)) return [];
  return (
    await pool.query(
      `SELECT u.id AS user_id,a.id AS asset_id,a.symbol,a.network FROM users u CROSS JOIN assets a JOIN active_finance_policies p ON p.asset_id=a.id AND p.enabled WHERE u.role='member' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND NOT u.mfa_recovery_required AND u.mfa_secret IS NOT NULL AND member_compliance_ready(u.id) AND terms_current(u.id) AND a.active AND NOT EXISTS(SELECT 1 FROM deposit_addresses d WHERE d.user_id=u.id AND d.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM verification_requirements r WHERE r.active AND r.required AND NOT EXISTS(SELECT 1 FROM uploads x JOIN tickets t ON t.upload_id=x.id WHERE x.user_id=u.id AND x.requirement_id=r.id AND t.status='approved' AND x.scan_status='clean')) LIMIT 200`
    )
  ).rows;
}

export async function getGatewayV1Orders() {
  if (await isPaused(pool)) return [];
  return (
    await pool.query(
      `SELECT o.id,o.amount::text,o.destination,a.symbol,a.network,a.scale FROM orders o JOIN assets a ON a.id=o.asset_id JOIN users u ON u.id=o.user_id JOIN finance_order_reviews r ON r.order_id=o.id AND r.state IN ('automatic','approved') JOIN active_finance_policies p ON p.asset_id=a.id AND p.enabled AND o.amount<=p.purchase_max WHERE o.status='queued' AND NOT EXISTS(SELECT FROM spend_holds h WHERE h.member_id=u.id AND h.released_at IS NULL) AND a.active AND u.status='verified' AND u.email_verified_at IS NOT NULL AND NOT u.mfa_recovery_required AND u.mfa_secret IS NOT NULL AND member_compliance_ready(u.id) AND terms_current(u.id) AND NOT EXISTS(SELECT 1 FROM verification_requirements r WHERE r.active AND r.required AND NOT EXISTS(SELECT 1 FROM uploads x JOIN tickets t ON t.upload_id=x.id WHERE x.user_id=u.id AND x.requirement_id=r.id AND t.status='approved' AND x.scan_status='clean')) ORDER BY o.created_at LIMIT 200`
    )
  ).rows;
}

export async function postGatewayV1Events(input: PublicInput) {
  if (!input.rawGatewayBody) throw httpError(400, 'Missing event body');
  let event;
  try {
    event = JSON.parse(input.rawGatewayBody.toString());
  } catch {
    throw httpError(400, 'Invalid JSON');
  }
  if (!event || typeof event !== 'object') throw httpError(400, 'Invalid event');
  const eventId = requiredText(event.event_id, 200),
    fingerprint = hash(input.rawGatewayBody);
  await tx(async (db) => {
    const inserted = await one(
      db,
      'INSERT INTO provider_events(event_id,fingerprint) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',
      [eventId, fingerprint]
    );
    if (!inserted) {
      const old = await one(db, 'SELECT fingerprint FROM provider_events WHERE event_id=$1', [eventId]);
      if (old.fingerprint !== fingerprint) throw httpError(409, 'Event identity conflict');
      return;
    }
    if (event.type === 'address.assigned') {
      const user = uuid(event.user_id),
        asset = uuid(event.asset_id),
        address = requiredText(event.address, 512);
      const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [user]);
      if (
        !u ||
        !(await memberEligible(db, u)) ||
        !(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [asset]))
      )
        throw httpError(409, 'Address assignment not permitted');
      const record = await one(
        db,
        'INSERT INTO deposit_addresses(user_id,asset_id,address) VALUES($1,$2,$3) ON CONFLICT(user_id,asset_id) DO NOTHING RETURNING id',
        [user, asset, address]
      );
      if (!record) {
        const old = await one(db, 'SELECT address FROM deposit_addresses WHERE user_id=$1 AND asset_id=$2', [
          user,
          asset,
        ]);
        if (old.address !== address) throw httpError(409, 'Conflicting address assignment');
      }
      await audit(db, null, 'gateway.address', user, { asset });
    } else if (event.type === 'deposit.confirmed') {
      const asset = uuid(event.asset_id),
        amount = positiveUnits(event.amount),
        transferId = requiredText(event.transfer_id, 200),
        address = requiredText(event.address, 512);
      const rule = await one(db, 'SELECT * FROM assets WHERE id=$1', [asset]);
      const dest = await one(db, 'SELECT * FROM deposit_addresses WHERE asset_id=$1 AND address=$2', [
        asset,
        address,
      ]);
      if (
        !rule ||
        !dest ||
        !Number.isSafeInteger(event.confirmations) ||
        event.confirmations < rule.min_confirmations
      )
        throw httpError(409, 'Deposit is not eligible for credit');
      await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [dest.user_id]);
      const dep = await one(
        db,
        'INSERT INTO confirmed_deposits(asset_id,transfer_id,address_id,amount,confirmations) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING transfer_id',
        [asset, transferId, dest.id, amount, event.confirmations]
      );
      if (!dep) {
        const old = await one(
          db,
          'SELECT address_id,amount::text FROM confirmed_deposits WHERE asset_id=$1 AND transfer_id=$2',
          [asset, transferId]
        );
        if (old.address_id !== dest.id || old.amount !== amount) throw httpError(409, 'Deposit identity conflict');
        return;
      }
      const ac = await accounts(db, dest.user_id, asset);
      const j = await post(db, {
        asset,
        debit: ac.custody.id,
        credit: ac.vault.id,
        amount,
        kind: 'deposit',
        reference: 'deposit:' + asset + ':' + transferId,
      });
      await audit(db, null, 'gateway.deposit', j.id, { asset, amount });
      await alert(
        db,
        dest.user_id,
        'Deposit confirmed',
        'Your confirmed deposit has been credited to your vault.',
        'funds'
      );
    } else if (['order.settled', 'order.failed'].includes(event.type)) {
      const id = uuid(event.order_id),
        reference = requiredText(event.provider_reference, 200);
      const o = await one(db, 'SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]);
      if (!o) throw httpError(404, 'Order not found');
      const status = event.type === 'order.settled' ? 'settled' : 'failed';
      if (positiveUnits(event.amount) !== o.amount || uuid(event.asset_id) !== o.asset_id)
        throw httpError(409, 'Settlement amount or asset mismatch');
      if (o.status !== 'queued') {
        if (o.status !== status || o.provider_reference !== reference) throw httpError(409, 'Settlement conflict');
        return;
      }
      if (
        !(await one(
          db,
          "SELECT order_id FROM finance_order_reviews WHERE order_id=$1 AND state IN ('automatic','approved')",
          [id]
        ))
      )
        throw httpError(409, 'Order is not authorized for provider settlement');
      const ac = await accounts(db, o.user_id, o.asset_id);
      await post(db, {
        asset: o.asset_id,
        debit: ac.hold.id,
        credit: ac[status === 'settled' ? 'settled' : 'payment'].id,
        amount: o.amount,
        kind: 'purchase_' + status,
        reference: 'order:' + id + ':final',
      });
      await db.query('UPDATE orders SET status=$2,provider_reference=$3,settled_at=now() WHERE id=$1', [
        id,
        status,
        reference,
      ]);
      await audit(db, null, 'gateway.order.' + status, id);
      await alert(
        db,
        o.user_id,
        'Purchase ' + status,
        status === 'settled'
          ? 'Your purchase payment was settled.'
          : 'Reserved funds were returned to your payment account.',
        'funds'
      );
    } else throw httpError(400, 'Unsupported gateway event');
  });
  return { accepted: true };
}
