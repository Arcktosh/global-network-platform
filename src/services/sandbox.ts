import type { ActionInput, Database, Row } from '../contracts.js';
import { config } from '../config.js';
import { pool, one, tx, audit } from '../db.js';
import { httpError, requiredText, positiveUnits, uuid, hash } from '../security.js';

function bool(v: unknown) {
  if (typeof v !== 'boolean') throw httpError(400, 'Invalid active flag');
  return v;
}
async function lockWallet(db: Database, id: string) {
  if (!(await one(db, 'SELECT user_id FROM sandbox_wallets WHERE user_id=$1 FOR UPDATE', [id])))
    throw httpError(409, 'Start the sandbox first');
}
async function movement(
  db: Database,
  user: string,
  source: string,
  destination: string,
  amount: string,
  reference: string,
  actor: string
) {
  await db.query(
    'INSERT INTO sandbox_journal(user_id,source,destination,amount,reference,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
    [user, source, destination, positiveUnits(amount), reference, actor]
  );
}
async function balance(db: Database, id: string) {
  const entries = (
    await db.query(
      `SELECT k,COALESCE(sum(CASE WHEN j.destination=k THEN j.amount ELSE -j.amount END),0)::text AS balance
 FROM unnest(ARRAY['vault','payment','hold','spent']) k LEFT JOIN sandbox_journal j ON j.user_id=$1 AND (j.source=k OR j.destination=k) GROUP BY k`,
      [id]
    )
  ).rows;
  return Object.fromEntries(entries.map((x) => [x.k, x.balance]));
}
async function orderLock(db: Database, id: string, user: string | null = null) {
  const target = await one(db, 'SELECT user_id FROM sandbox_orders WHERE id=$1', [id]);
  if (!target || (user && target.user_id !== user)) throw httpError(404, 'Sandbox order not found');
  await lockWallet(db, target.user_id);
  return one(db, 'SELECT * FROM sandbox_orders WHERE id=$1 FOR UPDATE', [id]);
}
async function command(
  input: ActionInput,
  descriptor: string[],
  run: (db: Database, id: string, key: string) => Promise<unknown>
) {
  const id = input.session.id,
    key = uuid(input.body.key),
    fingerprint = hash(JSON.stringify(descriptor));
  return tx(async (db) => {
    await lockWallet(db, id);
    const old = await one(db, 'SELECT fingerprint,response FROM sandbox_commands WHERE user_id=$1 AND key=$2', [
      id,
      key,
    ]);
    if (old) {
      if (old.fingerprint !== fingerprint) throw httpError(409, 'Command key conflict');
      return old.response;
    }
    const response = await run(db, id, key);
    await db.query('INSERT INTO sandbox_commands VALUES($1,$2,$3,$4)', [
      id,
      key,
      fingerprint,
      JSON.stringify(response),
    ]);
    return response;
  });
}
async function transition(db: Database, o: Row, status: string, actor: string) {
  if (o.status !== 'held') throw httpError(409, 'Order is not held');
  await movement(
    db,
    o.user_id,
    'hold',
    status === 'settled' ? 'spent' : 'payment',
    o.amount,
    'final:' + o.id,
    actor
  );
  await db.query('UPDATE sandbox_orders SET status=$2,updated_at=now() WHERE id=$1', [o.id, status]);
  await audit(db, actor, 'sandbox.order.' + status, o.id);
}
export async function getSandboxAvailability() {
  return { enabled: config.sandbox };
}

export async function getSandbox(input: ActionInput) {
  const id = input.session.id,
    wallet = await one(pool, 'SELECT user_id FROM sandbox_wallets WHERE user_id=$1', [id]);
  const [balances, products, orders, history] = await Promise.all([
    balance(pool, id),
    pool.query(`SELECT p.id,p.title,p.description,p.price::text,m.name AS merchant
  FROM sandbox_products p JOIN sandbox_merchants m ON m.id=p.merchant_id WHERE p.active AND m.active ORDER BY p.title LIMIT 200`),
    pool.query(
      `SELECT o.id,o.product_title,o.merchant_name,o.amount::text,o.status,o.created_at,d.status AS dispute_status,d.reason,d.decision_note
   FROM sandbox_orders o LEFT JOIN sandbox_disputes d ON d.order_id=o.id WHERE o.user_id=$1 ORDER BY o.created_at DESC LIMIT 200`,
      [id]
    ),
    pool.query(
      'SELECT id,source,destination,amount::text,created_at FROM sandbox_journal WHERE user_id=$1 ORDER BY id DESC LIMIT 200',
      [id]
    ),
  ]);
  return { started: !!wallet, balances, products: products.rows, orders: orders.rows, history: history.rows };
}

export async function postSandboxStart(input: ActionInput) {
  await tx(async (db) => {
    const r = await one(
      db,
      'INSERT INTO sandbox_wallets(user_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING user_id',
      [input.session.id]
    );
    if (r) {
      const policy = await one(db, 'SELECT initial_credits::text FROM sandbox_policy WHERE id');
      await movement(
        db,
        input.session.id,
        'issuance',
        'vault',
        policy.initial_credits,
        'initial:' + input.session.id,
        input.session.id
      );
      await audit(db, input.session.id, 'sandbox.started', input.session.id);
    }
  });
  return { ok: true };
}

export async function postSandboxTransfer(input: ActionInput) {
  const amount = positiveUnits(input.body.amount),
    direction = input.body.direction;
  if (!['vault_to_payment', 'payment_to_vault'].includes(direction)) throw httpError(400, 'Invalid direction');
  return await command(input, ['transfer', amount, direction], async (db, user, key) => {
    const [from, to] = direction.split('_to_');
    await movement(db, user, from, to, amount, 'transfer:' + user + ':' + key, user);
    return { ok: true };
  });
}

export async function postSandboxOrders(input: ActionInput) {
  const product = uuid(input.body.product),
    price = positiveUnits(input.body.price);
  return await command(input, ['purchase', product, price], async (db, user) => {
    const p = await one(
      db,
      `SELECT p.id,p.title,p.price::text,m.name FROM sandbox_products p JOIN sandbox_merchants m ON m.id=p.merchant_id
   WHERE p.id=$1 AND p.active AND m.active FOR SHARE OF p,m`,
      [product]
    );
    if (!p || p.price !== price) throw httpError(409, 'Catalogue price or availability changed');
    const order = await one(
      db,
      'INSERT INTO sandbox_orders(user_id,product_id,product_title,merchant_name,amount) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [user, product, p.title, p.name, price]
    );
    await movement(db, user, 'payment', 'hold', price, 'hold:' + order.id, user);
    await audit(db, user, 'sandbox.order.held', order.id);
    return { id: order.id, status: 'held' };
  });
}

export async function postSandboxOrdersByIdCancel(input: ActionInput) {
  await tx(async (db) => {
    const o = await orderLock(db, uuid(input.params.id), input.session.id);
    await transition(db, o, 'cancelled', input.session.id);
  });
  return { ok: true };
}

export async function postSandboxOrdersByIdDispute(input: ActionInput) {
  const reason = requiredText(input.body.reason, 2000);
  const d = await tx(async (db) => {
    const o = await orderLock(db, uuid(input.params.id), input.session.id);
    if (o.status !== 'settled') throw httpError(409, 'Only settled sandbox orders may be disputed');
    const d = await one(db, 'INSERT INTO sandbox_disputes(order_id,reason) VALUES($1,$2) RETURNING id', [
      o.id,
      reason,
    ]);
    await audit(db, input.session.id, 'sandbox.dispute.open', d.id);
    return d;
  });
  return d;
}

export async function getAdminSandbox() {
  const [merchants, products, orders, totals] = await Promise.all([
    pool.query('SELECT * FROM sandbox_merchants ORDER BY name LIMIT 200'),
    pool.query('SELECT * FROM sandbox_products ORDER BY title LIMIT 200'),
    pool.query(`SELECT o.id,o.product_title,o.merchant_name,o.amount::text,o.status,o.created_at,d.id AS dispute_id,d.status AS dispute_status,d.reason,d.decision_note
   FROM sandbox_orders o LEFT JOIN sandbox_disputes d ON d.order_id=o.id ORDER BY o.created_at DESC LIMIT 200`),
    pool.query(`SELECT k,COALESCE(sum(CASE WHEN j.destination=k THEN j.amount ELSE -j.amount END),0)::text AS balance
   FROM unnest(ARRAY['issuance','vault','payment','hold','spent']) k LEFT JOIN sandbox_journal j ON j.source=k OR j.destination=k GROUP BY k`),
  ]);
  return { merchants: merchants.rows, products: products.rows, orders: orders.rows, totals: totals.rows };
}

export async function postAdminSandboxMerchants(input: ActionInput) {
  const name = requiredText(input.body.name, 120),
    active = bool(input.body.active),
    id = input.body.id ? uuid(input.body.id) : null;
  const r = await tx(async (db) => {
    const r = id
      ? await one(db, 'UPDATE sandbox_merchants SET name=$2,active=$3 WHERE id=$1 RETURNING id', [
          id,
          name,
          active,
        ])
      : await one(db, 'INSERT INTO sandbox_merchants(name,active) VALUES($1,$2) RETURNING id', [name, active]);
    if (!r) throw httpError(404, 'Sandbox merchant missing');
    await audit(db, input.session.id, 'sandbox.merchant.saved', r.id);
    return r;
  });
  return r;
}

export async function postAdminSandboxProducts(input: ActionInput) {
  const title = requiredText(input.body.title, 160),
    description = requiredText(input.body.description, 2000),
    price = positiveUnits(input.body.price),
    active = bool(input.body.active),
    id = input.body.id ? uuid(input.body.id) : null;
  const r = await tx(async (db) => {
    const r = id
      ? await one(
          db,
          'UPDATE sandbox_products SET title=$2,description=$3,price=$4,active=$5 WHERE id=$1 RETURNING id',
          [id, title, description, price, active]
        )
      : await one(
          db,
          'INSERT INTO sandbox_products(merchant_id,title,description,price,active) SELECT id,$2,$3,$4,$5 FROM sandbox_merchants WHERE id=$1 RETURNING id',
          [uuid(input.body.merchant_id), title, description, price, active]
        );
    if (!r) throw httpError(404, 'Sandbox product or merchant missing');
    await audit(db, input.session.id, 'sandbox.product.saved', r.id);
    return r;
  });
  return r;
}

export async function postAdminSandboxOrdersByIdTransition(input: ActionInput) {
  const status = input.body.status;
  if (!['settled', 'cancelled'].includes(status)) throw httpError(400, 'Invalid transition');
  await tx(async (db) => {
    await transition(db, await orderLock(db, uuid(input.params.id)), status, input.session.id);
  });
  return { ok: true };
}

export async function postAdminSandboxDisputesByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = input.body.decision,
    note = requiredText(input.body.note, 2000);
  if (!['approved', 'denied'].includes(decision)) throw httpError(400, 'Invalid decision');
  await tx(async (db) => {
    const d = await one(db, 'SELECT order_id FROM sandbox_disputes WHERE id=$1', [id]);
    if (!d) throw httpError(404, 'Dispute not found');
    const o = await orderLock(db, d.order_id);
    const current = await one(db, 'SELECT * FROM sandbox_disputes WHERE id=$1 FOR UPDATE', [id]);
    if (current.status !== 'open' || o.status !== 'settled') throw httpError(409, 'Dispute already decided');
    if (decision === 'approved') {
      await movement(db, o.user_id, 'spent', 'payment', o.amount, 'refund:' + o.id, input.session.id);
      await db.query("UPDATE sandbox_orders SET status='refunded',updated_at=now() WHERE id=$1", [o.id]);
    }
    await db.query(
      'UPDATE sandbox_disputes SET status=$2,decision_note=$3,decided_by=$4,decided_at=now() WHERE id=$1',
      [id, decision, note, input.session.id]
    );
    await audit(db, input.session.id, 'sandbox.dispute.' + decision, id);
  });
  return { ok: true };
}
