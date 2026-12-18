import type { ActionInput } from '../contracts.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { uuid, hash, positiveUnits, httpError, requiredText } from '../security.js';
import { runCommand } from './finance.js';
import { execute, verified, prepare } from './internal.js';
import { pageOffset } from './membership.js';

function check(v: unknown, msg: string, status = 400): asserts v {
  if (!v) throw httpError(status, msg);
}
export async function getPortfolio(input: ActionInput) {
  const id = input.session.id;
  const rows = await pool.query(
    `SELECT a.id,a.symbol,a.scale,a.network,coalesce(sum(c.balance),0)::text total
    FROM assets a LEFT JOIN accounts c ON c.asset_id=a.id AND c.user_id=$1
    WHERE a.active OR c.id IS NOT NULL GROUP BY a.id ORDER BY a.symbol,a.network`,
    [id]
  );
  const rates = await pool.query('SELECT base_id,quote_id,rate,source,expires_at FROM current_rates');
  const restriction = await one(pool, 'SELECT mode FROM spend_holds WHERE member_id=$1 AND released_at IS NULL', [
    id,
  ]);
  return { assets: rows.rows, rates: rates.rows, mode: restriction?.mode || 'normal' };
}

export async function getStore(input: ActionInput) {
  const q = requiredText(input.query.q || '', 80, 0);
  const rows = await pool.query(
    `SELECT i.id,i.subscription,i.asset_id,i.title,i.description,i.price,a.symbol,a.network,a.scale,
   v.business_name,u.member_no,v.user_id=$1 mine,b.id connection FROM catalog_items i
   JOIN vendor_profiles v ON v.id=i.vendor_id JOIN users u ON u.id=v.user_id
   JOIN assets a ON a.id=i.asset_id LEFT JOIN beneficiaries b ON b.vendor_id=v.id AND b.sender=$1 AND b.state='confirmed'
   WHERE v.state='approved' AND i.retired_at IS NULL AND a.active AND u.status='verified' AND member_compliance_ready(u.id)
   AND strpos(lower(v.business_name||' '||i.title||' '||u.member_no),lower($2))>0
   ORDER BY v.business_name,i.created_at DESC,i.id LIMIT 40 OFFSET $3`,
    [input.session.id, q, pageOffset(input)]
  );
  return rows.rows;
}

export async function postStore(input: ActionInput) {
  const user = input.session.id,
    b = input.body;
  const result = await tx(async (db) => {
    await consumeMfa(db, user, b.code, b.password);
    await verified(db, user);
    const v = await one(db, "SELECT id FROM vendor_profiles WHERE user_id=$1 AND state='approved' FOR SHARE", [
      user,
    ]);
    check(v, 'An approved business is required', 403);
    check(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [uuid(b.asset)]), 'Asset unavailable');
    const row = await one(
      db,
      'INSERT INTO catalog_items(vendor_id,asset_id,title,description,price,subscription) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [
        v.id,
        b.asset,
        requiredText(b.title, 90),
        requiredText(b.description, 500),
        positiveUnits(b.price),
        b.subscription === true,
      ]
    );
    await audit(db, user, 'catalog.published', row.id);
    return row;
  });
  return result;
}

export async function postStoreByIdRetire(input: ActionInput) {
  await tx(async (db) => {
    const user = input.session.id;
    await consumeMfa(db, user, input.body.code, input.body.password);
    const row = await one(
      db,
      `UPDATE catalog_items i SET retired_at=now() FROM vendor_profiles v
    WHERE i.vendor_id=v.id AND v.user_id=$1 AND i.id=$2 AND i.retired_at IS NULL RETURNING i.id`,
      [user, uuid(input.params.id)]
    );
    check(row, 'Listing unavailable', 404);
    await audit(db, user, 'catalog.retired', row.id);
  });
  return { ok: true };
}

export async function postStoreByIdOrder(input: ActionInput) {
  const user = input.session.id,
    item = uuid(input.params.id),
    key = uuid(input.body.key),
    qty = input.body.quantity;
  check(Number.isInteger(qty) && qty > 0 && qty <= 1000, 'Choose 1 to 1000 units');
  const result = await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    const prior = await one(db, 'SELECT id,item_id,quantity FROM vendor_invoices WHERE id=$1 AND payer_id=$2', [
      key,
      user,
    ]);
    if (prior) {
      check(prior.item_id === item && prior.quantity === qty, 'Order key already used', 409);
      return { id: key };
    }
    await verified(db, user);
    const i = await one(
      db,
      `SELECT i.*,b.id link,v.user_id seller FROM catalog_items i JOIN vendor_profiles v ON v.id=i.vendor_id
    JOIN beneficiaries b ON b.vendor_id=v.id AND b.sender=$2 AND b.recipient=v.user_id JOIN assets a ON a.id=i.asset_id
    WHERE i.id=$1 AND i.retired_at IS NULL AND b.state='confirmed' AND a.active AND v.state='approved' FOR SHARE OF i,v,b`,
      [item, user]
    );
    check(i, 'Listing unavailable or vendor connection required', 409);
    await verified(db, i.seller);
    const amount = positiveUnits(String(BigInt(i.price) * BigInt(qty)));
    await db.query(
      `INSERT INTO vendor_invoices(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at,item_id,quantity)
    VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 day',$8,$9)`,
      [key, i.vendor_id, user, i.link, i.asset_id, amount, qty + ' × ' + i.title, item, qty]
    );
    await audit(db, user, 'catalog.ordered', key, { item, qty });
    await alert(
      db,
      i.seller,
      'Store order created',
      'Review the open invoice. Confirm payment before fulfillment.',
      'funds'
    );
    return { id: key };
  });
  return result;
}

export async function getPayroll(input: ActionInput) {
  const rows = await pool.query(
    `SELECT b.id,b.label,b.created_at,a.symbol,a.network,a.scale,
    sum(j.amount) total,sum(j.fee_amount) fees,json_agg(json_build_object('member',u.member_no,'amount',j.amount::text,'receipt',j.id)) entries
    FROM pay_batches b JOIN assets a ON a.id=b.asset_id JOIN pay_items i ON i.batch_id=b.id
    JOIN journal j ON j.id=i.posting JOIN accounts c ON c.id=j.credit_id JOIN users u ON u.id=c.user_id
    WHERE b.owner_id=$1 GROUP BY b.id,a.id ORDER BY b.created_at DESC,b.id LIMIT 25 OFFSET $2`,
    [input.session.id, pageOffset(input)]
  );
  return rows.rows;
}

export async function postPayroll(input: ActionInput) {
  const user = input.session.id,
    b = input.body,
    asset = uuid(b.asset),
    label = requiredText(b.label, 80),
    from = requiredText(b.from, 36);
  check(Array.isArray(b.entries) && b.entries.length >= 1 && b.entries.length <= 25, 'Enter 1 to 25 payments');
  const items: { id: string; amount: string }[] = b.entries.map((x: { id: unknown; amount: unknown }) => ({
    id: uuid(x?.id),
    amount: positiveUnits(x?.amount),
  }));
  const links = await pool.query('SELECT id,recipient FROM beneficiaries WHERE sender=$1 AND id=ANY($2::uuid[])', [
    user,
    items.map((x) => x.id),
  ]);
  const recipients = links.rows.map((x) => x.recipient);
  check(new Set(recipients).size === items.length, 'Choose distinct recipients belonging to your account');
  const fingerprint = hash(JSON.stringify(['payroll', asset, label, from, items, b.fee]));
  const result = await runCommand(
    input,
    fingerprint,
    async (db, id, key) => {
      await db.query('INSERT INTO pay_batches(id,owner_id,label,asset_id) VALUES($1,$2,$3,$4)', [
        key,
        id,
        label,
        asset,
      ]);
      for (const item of items) {
        const recipient = links.rows.find((x) => x.id === item.id)!.recipient;
        const route = await prepare(db, { id, asset, from, to: 'payment', payee: item.id, recipient });
        const j = await execute(db, route, item.amount, 'batch:' + key + ':' + item.id, b.fee);
        await db.query('INSERT INTO pay_items(batch_id,posting) VALUES($1,$2)', [key, j.id]);
      }
      await audit(db, id, 'payroll.posted', key, { count: items.length });
      return { id: key, count: items.length };
    },
    { internal: true, recipients }
  );
  return result;
}
