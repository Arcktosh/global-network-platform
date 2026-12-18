import type { ActionInput } from '../contracts.js';
import { Content } from '../results.js';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool, tx, one, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { fresh } from './assurance.js';
import { positiveUnits, uuid, hash, httpError, requiredText } from '../security.js';
import { runCommand } from './finance.js';
import { prepare, execute, verified, resolveAccount } from './internal.js';
import { pageOffset } from './membership.js';

const invoiceSql = `SELECT i.*,v.user_id vendor_owner,v.business_name,v.state vendor_state,u.member_no payer_number,
 w.member_no vendor_number,a.symbol,a.network,a.scale,b.source_account,
 CASE WHEN r.id IS NOT NULL THEN 'refunded' WHEN i.posting IS NOT NULL THEN 'paid'
 WHEN i.cancelled_at IS NOT NULL THEN 'cancelled' WHEN i.expires_at<=now() THEN 'expired' ELSE 'open' END status
 FROM vendor_invoices i JOIN vendor_profiles v ON v.id=i.vendor_id JOIN beneficiaries b ON b.id=i.beneficiary_id
 JOIN users u ON u.id=i.payer_id JOIN users w ON w.id=v.user_id JOIN assets a ON a.id=i.asset_id
 LEFT JOIN journal r ON r.refund_of=i.posting`;
const payments = ` FROM journal j JOIN accounts d ON d.id=j.debit_id JOIN accounts c ON c.id=j.credit_id
 JOIN users s ON s.id=d.user_id JOIN users t ON t.id=c.user_id JOIN assets a ON a.id=j.asset_id
 LEFT JOIN journal r ON r.refund_of=j.id LEFT JOIN payment_cases k ON k.payment_id=j.id`;
const unavailable = () => httpError(409, 'Payment unavailable or already processed');
export async function getBilling(input: ActionInput) {
  const user = input.session.id,
    selected = input.query.invoice ? uuid(input.query.invoice) : null;
  const rows = await pool.query(
    invoiceSql +
      ` WHERE (i.payer_id=$1 OR v.user_id=$1)
    ORDER BY (i.id=$2) DESC,i.created_at DESC,i.id LIMIT 50 OFFSET $3`,
    [user, selected, pageOffset(input)]
  );
  const entries = await pool.query(
    `SELECT j.id,j.amount,j.created_at,a.symbol,a.scale,a.network,
   d.user_id=$1 outgoing,CASE WHEN d.user_id=$1 THEN t.member_no ELSE s.member_no END other,
   k.reason,k.decision,r.id refund` +
      payments +
      ` WHERE j.kind='member_transfer' AND (d.user_id=$1 OR c.user_id=$1)
   ORDER BY j.created_at DESC,j.id LIMIT 50 OFFSET $2`,
    [user, pageOffset(input)]
  );
  return {
    invoices: rows.rows.map(({ payer_id, vendor_owner, ...row }) => ({
      ...row,
      source_account: payer_id === user ? row.source_account : undefined,
      outgoing: vendor_owner === user,
    })),
    entries: entries.rows,
  };
}

export async function getBillingByIdQr(input: ActionInput) {
  const id = uuid(input.params.id);
  if (
    !(await one(
      pool,
      `SELECT i.id FROM vendor_invoices i JOIN vendor_profiles v ON v.id=i.vendor_id
   WHERE i.id=$1 AND (v.user_id=$2 OR i.payer_id=$2) AND v.state='approved' AND i.posting IS NULL AND i.cancelled_at IS NULL AND i.expires_at>now()`,
      [id, input.session.id]
    ))
  )
    throw httpError(404, 'Invoice unavailable');
  return new Content(
    'png',
    await QRCode.toBuffer(config.origin + '/#invoices/' + id, { width: 320, errorCorrectionLevel: 'M' })
  );
}

export async function postBilling(input: ActionInput) {
  const user = input.session.id,
    b = input.body,
    id = randomUUID(),
    asset = uuid(b.asset),
    amount = positiveUnits(b.amount),
    desc = requiredText(b.description, 240);
  if (!Number.isInteger(b.days) || b.days < 1 || b.days > 90) throw httpError(400, 'Choose 1 to 90 days');
  await tx(async (db) => {
    await consumeMfa(db, user, b.code, b.password);
    await verified(db, user);
    const link = await one(
      db,
      `SELECT v.id,b.sender FROM vendor_profiles v JOIN beneficiaries b ON b.vendor_id=v.id AND b.recipient=v.user_id
    WHERE v.user_id=$1 AND v.state='approved' AND b.state='confirmed' AND b.id=$2 FOR SHARE`,
      [user, uuid(b.beneficiary)]
    );
    if (!link || !(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [asset]))) throw unavailable();
    await db.query(
      `INSERT INTO vendor_invoices(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8::int*interval '1 day')`,
      [id, link.id, link.sender, b.beneficiary, asset, amount, desc, b.days]
    );
    await audit(db, user, 'invoice.issued', id);
    await alert(db, link.sender, 'New vendor invoice', 'Review the payment request in Invoices.', 'funds');
  });
  return { id };
}

export async function postBillingByIdCancel(input: ActionInput) {
  const id = uuid(input.params.id),
    user = input.session.id;
  await tx(async (db) => {
    const row = await one(
      db,
      `UPDATE vendor_invoices i SET cancelled_at=now() FROM vendor_profiles v WHERE i.id=$1
    AND v.id=i.vendor_id AND v.user_id=$2 AND i.posting IS NULL AND i.cancelled_at IS NULL RETURNING i.payer_id`,
      [id, user]
    );
    if (!row) throw unavailable();
    await audit(db, user, 'invoice.cancelled', id);
    await alert(db, row.payer_id, 'Invoice cancelled', 'A vendor withdrew a payment request.', 'funds');
  });
  return { ok: true };
}

export async function postBillingByIdPay(input: ActionInput) {
  const id = uuid(input.params.id),
    user = input.session.id,
    from = requiredText(input.body.from, 36);
  const hint = await one(pool, invoiceSql + ' WHERE i.id=$1 AND i.payer_id=$2', [id, user]);
  if (!hint) throw unavailable();
  return await runCommand(
    input,
    hash(JSON.stringify(['invoice', id, from])),
    async (db) => {
      const i = await one(db, invoiceSql + ' WHERE i.id=$1 AND i.payer_id=$2 FOR UPDATE OF i', [id, user]);
      if (i.status !== 'open') throw unavailable();
      const route = await prepare(db, {
        id: user,
        from,
        to: 'payment',
        asset: i.asset_id,
        payee: i.beneficiary_id,
        recipient: i.vendor_owner,
      });
      const result = await execute(db, route, i.amount, 'invoice:' + id, input.body.fee);
      if (
        !(await one(
          db,
          'UPDATE vendor_invoices SET posting=$2 WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id',
          [id, result.id]
        ))
      )
        throw unavailable();
      await audit(db, user, 'invoice.paid', id, { posting: result.id });
      return result;
    },
    { internal: true, recipient: hint.vendor_owner }
  );
}

export async function postBillingByIdDispute(input: ActionInput) {
  const id = uuid(input.params.id),
    user = input.session.id;
  await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    const j = await one(
      db,
      'SELECT c.user_id' +
        payments +
        " WHERE j.id=$1 AND d.user_id=$2 AND j.kind='member_transfer' AND r.id IS NULL",
      [id, user]
    );
    if (!j) throw unavailable();
    await db.query('INSERT INTO payment_cases(payment_id,reason) VALUES($1,$2)', [
      id,
      requiredText(input.body.reason, 500),
    ]);
    await audit(db, user, 'payment.disputed', id);
    await alert(db, j.user_id, 'Payment disputed', 'View the case in Payment history.', 'funds');
  });
  return { id };
}

export async function postBillingByIdRefund(input: ActionInput) {
  const id = uuid(input.params.id),
    user = input.session.id;
  const j = await one(
    pool,
    'SELECT j.asset_id,j.credit_id,j.amount,d.user_id' +
      payments +
      " WHERE j.id=$1 AND c.user_id=$2 AND j.kind='member_transfer'",
    [id, user]
  );
  if (!j) throw unavailable();
  return await runCommand(
    input,
    hash('refund:' + id),
    async (db) => {
      if (await one(db, 'SELECT id FROM journal WHERE refund_of=$1', [id])) throw unavailable();
      await verified(db, j.user_id);
      if (!(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [j.asset_id]))) throw unavailable();
      const credit = await resolveAccount(db, j.user_id, j.asset_id, 'payment');
      return execute(
        db,
        {
          id: user,
          asset: j.asset_id,
          recipient: j.user_id,
          debit: j.credit_id,
          credit,
          kind: 'member_refund',
          refund: id,
        },
        j.amount,
        'refund:' + id
      );
    },
    { internal: true, recipient: j.user_id }
  );
}

export async function getAdminPaymentReview(input: ActionInput) {
  const rows = await pool.query(
    `SELECT j.id,j.kind,j.amount,j.created_at,a.symbol,a.scale,a.network,s.member_no sender,t.member_no recipient,
   k.reason,k.decision,r.id refund,f.score,f.factors,f.note` +
      payments +
      ` LEFT JOIN payment_signals f ON f.payment_id=j.id
    WHERE k.payment_id IS NOT NULL OR f.payment_id IS NOT NULL
    ORDER BY (k.payment_id IS NOT NULL AND k.closed_at IS NULL AND r.id IS NULL) DESC,
    (f.score IS NOT NULL AND f.reviewed_at IS NULL) DESC,f.score DESC NULLS LAST,j.created_at DESC,j.id LIMIT 50 OFFSET $1`,
    [pageOffset(input)]
  );
  return rows.rows;
}

export async function postAdminPaymentReviewById(input: ActionInput) {
  const id = uuid(input.params.id),
    b = input.body,
    note = requiredText(b.note, 500);
  await tx(async (db) => {
    const actor = await fresh(db, input, 'finance.review');
    if (b.type === 'case') {
      const users = await one(db, 'SELECT d.user_id sender,c.user_id recipient' + payments + ' WHERE j.id=$1', [
        id,
      ]);
      if (!users) throw unavailable();
      await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [
        [users.sender, users.recipient],
      ]);
      if (
        !(await one(
          db,
          `UPDATE payment_cases SET reviewer=$2,decision=$3,closed_at=now()
     WHERE payment_id=$1 AND closed_at IS NULL AND NOT EXISTS(SELECT FROM journal WHERE refund_of=$1) RETURNING payment_id`,
          [id, actor, note]
        ))
      )
        throw unavailable();
      for (const u of Object.values(users))
        await alert(db, u, 'Dispute reviewed', 'Read the decision in Payment history.', 'funds');
    } else if (b.type === 'signal') {
      if (
        !(await one(
          db,
          'UPDATE payment_signals SET reviewer=$2,note=$3,reviewed_at=now() WHERE payment_id=$1 AND reviewed_at IS NULL RETURNING payment_id',
          [id, actor, note]
        ))
      )
        throw unavailable();
    } else throw httpError(400, 'Invalid review type');
    await audit(db, actor, 'payment.reviewed_' + b.type, id);
  });
  return { ok: true };
}
