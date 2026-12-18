import type { ActionInput, Database } from '../contracts.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { consumeMfa } from './auth.js';
import { config } from '../config.js';
import { accounts, post, runCommand, memberEligible } from './finance.js';
import { enforceLimits } from './governance.js';
import { positiveUnits, uuid, requiredText, httpError, hash } from '../security.js';
import { csvReport } from '../reporting.js';

export async function resolveAccount(db: Database, owner: string, asset: string, code: string) {
  if (['payment', 'vault'].includes(code)) return (await accounts(db, owner, asset))[code].id;
  const named = await one(
    db,
    'SELECT id FROM payment_accounts WHERE user_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE',
    [owner, uuid(code)]
  );
  if (!named) throw httpError(404, 'Payment account unavailable');
  await db.query(
    "INSERT INTO accounts(user_id,asset_id,kind,payment_account) VALUES($1,$2,'pocket',$3) ON CONFLICT DO NOTHING",
    [owner, asset, named.id]
  );
  return (
    await one(db, 'SELECT id FROM accounts WHERE payment_account=$1 AND asset_id=$2 AND user_id=$3', [
      named.id,
      asset,
      owner,
    ])
  ).id;
}
export async function verified(db: Database, id: string) {
  const user = await one(db, 'SELECT * FROM users WHERE id=$1', [id]);
  if (!user || !(await memberEligible(db, user)))
    throw httpError(409, 'Recipient is unavailable or requires renewed verification');
}
export async function getPayments(input: ActionInput) {
  const id = input.session.id;
  const [named, balances, people, history, policy] = await Promise.all([
    pool.query(
      'SELECT id,label FROM payment_accounts WHERE user_id=$1 AND archived_at IS NULL ORDER BY created_at',
      [id]
    ),
    pool.query("SELECT payment_account,asset_id,balance::text FROM accounts WHERE user_id=$1 AND kind='pocket'", [
      id,
    ]),
    pool.query(
      `SELECT b.id,b.sender=$1 AS outgoing,CASE WHEN b.sender=$1 THEN b.label END label,
    CASE WHEN b.sender=$1 THEN b.source_account END source_account,
    b.state,b.created_at,b.changed_at,u.member_no,v.business_name,v.state AS vendor_state
    FROM beneficiaries b JOIN users u ON u.id=CASE WHEN b.sender=$1 THEN b.recipient ELSE b.sender END
    LEFT JOIN vendor_profiles v ON v.id=b.vendor_id
    WHERE (b.sender=$1 OR b.recipient=$1) AND b.state<>'removed' ORDER BY b.created_at DESC`,
      [id]
    ),
    pool.query(
      `SELECT j.id,j.amount::text,j.created_at,j.kind,a.symbol,a.network,a.scale,
    CASE WHEN d.user_id=$1 THEN coalesce(p.label,d.kind) ELSE s.member_no END source,
    CASE WHEN c.user_id=$1 THEN coalesce(q.label,c.kind) ELSE coalesce(v.business_name,r.member_no) END destination
    FROM journal j JOIN accounts d ON d.id=j.debit_id JOIN accounts c ON c.id=j.credit_id
    JOIN assets a ON a.id=j.asset_id JOIN users s ON s.id=d.user_id JOIN users r ON r.id=c.user_id
    LEFT JOIN payment_accounts p ON p.id=d.payment_account LEFT JOIN payment_accounts q ON q.id=c.payment_account
    LEFT JOIN beneficiaries b ON b.id=j.beneficiary_id LEFT JOIN vendor_profiles v ON v.id=b.vendor_id
    WHERE j.kind IN ('member_transfer','member_refund','account_transfer','vault_to_payment','payment_to_vault') AND (d.user_id=$1 OR c.user_id=$1)
    ORDER BY j.created_at DESC,j.id DESC LIMIT 100`,
      [id]
    ),
    one(
      pool,
      "SELECT (SELECT value FROM settings WHERE key='funds_paused') AS paused,terms_current($1) AS accepted,member_compliance_ready($1) AS verified,(SELECT mode FROM spend_holds WHERE member_id=$1 AND released_at IS NULL) restriction",
      [id]
    ),
  ]);
  return {
    named: named.rows,
    balances: balances.rows,
    people: people.rows,
    history: history.rows,
    restriction: input.session.spending_frozen ? 'frozen' : policy.restriction,
    enabled:
      !input.session.spending_frozen &&
      policy.restriction !== 'frozen' &&
      config.internal &&
      policy.paused === false &&
      policy.accepted &&
      policy.verified &&
      input.session.mfa_enabled,
    accepted: policy.accepted,
  };
}

export async function postPaymentsAccounts(input: ActionInput) {
  const user = input.session.id,
    label = requiredText(input.body.label, 48);
  if (/^(vault|payment|hold|reserved|payment account|custody|settled)$/i.test(label))
    throw httpError(400, 'Choose a distinctive account name');
  return await tx(async (db) => {
    const row = await one(db, 'INSERT INTO payment_accounts(user_id,label) VALUES($1,$2) RETURNING id', [
      user,
      label,
    ]);
    await audit(db, user, 'payment_account.created', row.id);
    return row;
  });
}

export async function postPaymentsAccountsByIdArchive(input: ActionInput) {
  const user = input.session.id,
    id = uuid(input.params.id);
  await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    if (
      !(await one(
        db,
        'SELECT id FROM payment_accounts WHERE id=$1 AND user_id=$2 AND archived_at IS NULL FOR UPDATE',
        [id, user]
      ))
    )
      throw httpError(404, 'Account unavailable');
    if (
      await one(
        db,
        "SELECT id FROM account_shares WHERE account_id=$1 AND state<>'revoked' UNION ALL SELECT id FROM nominations WHERE account_id=$1 AND state NOT IN ('declined','revoked')",
        [id]
      )
    )
      throw httpError(409, 'Resolve account sharing and nominations first');
    if (await one(db, 'SELECT id FROM accounts WHERE payment_account=$1 AND balance<>0', [id]))
      throw httpError(409, 'Empty the account before archiving');
    if (await one(db, "SELECT id FROM beneficiaries WHERE source_account=$1 AND state<>'removed'", [id]))
      throw httpError(409, 'Remove the linked beneficiary connections first');
    if (
      await one(
        db,
        "SELECT p.id FROM transfer_plans p JOIN accounts a ON a.id IN (p.source_id,p.destination_id) WHERE p.state='active' AND a.payment_account=$1",
        [id]
      )
    )
      throw httpError(409, 'Cancel linked payment plans first');
    await db.query('UPDATE payment_accounts SET archived_at=now() WHERE id=$1', [id]);
    await audit(db, user, 'payment_account.archived', id);
  });
  return { ok: true };
}

export async function postPaymentsBeneficiaries(input: ActionInput) {
  const sender = input.session.id,
    number = requiredText(input.body.number, 16).toUpperCase(),
    label = requiredText(input.body.label, 60);
  if (!/^[A-F0-9]{16}$/.test(number) || typeof input.body.vendor !== 'boolean')
    throw httpError(400, 'Invalid beneficiary');
  return await tx(async (db) => {
    const me = await consumeMfa(db, sender, input.body.code, input.body.password);
    if (!me.email_verified_at || me.status !== 'verified') throw httpError(403, 'Verify membership first');
    const source = input.body.source ? uuid(input.body.source) : null;
    if (
      source &&
      !(await one(
        db,
        'SELECT id FROM payment_accounts WHERE id=$1 AND user_id=$2 AND archived_at IS NULL FOR SHARE',
        [source, sender]
      ))
    )
      throw httpError(404, 'Payment account unavailable');
    const target = await one(
      db,
      `SELECT u.id,v.id AS vendor FROM users u LEFT JOIN vendor_profiles v ON v.user_id=u.id AND v.state='approved'
    WHERE u.member_no=$1 AND u.role='member' AND u.status='verified' AND u.email_verified_at IS NOT NULL AND u.id<>$2`,
      [number, sender]
    );
    if (!target || (input.body.vendor && !target.vendor)) throw httpError(404, 'Beneficiary unavailable');
    const row = await one(
      db,
      'INSERT INTO beneficiaries(sender,recipient,vendor_id,label,source_account) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [sender, target.id, input.body.vendor ? target.vendor : null, label, source]
    );
    await audit(db, sender, 'beneficiary.requested', row.id);
    await alert(
      db,
      target.id,
      'New beneficiary request',
      'Review the invitation in Payment accounts. Only confirm requests you recognise.',
      'funds'
    );
    return row;
  });
}

export async function postPaymentsBeneficiariesById(input: ActionInput) {
  const id = uuid(input.params.id),
    user = input.session.id,
    state = input.body.state;
  if (!['confirmed', 'removed'].includes(state)) throw httpError(400, 'Invalid action');
  await tx(async (db) => {
    await consumeMfa(db, user, input.body.code, input.body.password);
    const b = await one(
      db,
      `UPDATE beneficiaries SET state=$3,changed_at=now() WHERE id=$1 AND
    (($3='confirmed' AND recipient=$2 AND state='pending') OR ($3='removed' AND $2 IN (sender,recipient) AND state<>'removed'))
    RETURNING sender,recipient`,
      [id, user, state]
    );
    if (!b) throw httpError(409, 'Invitation unavailable');
    await audit(db, user, 'beneficiary.' + state, id);
    await alert(
      db,
      user === b.sender ? b.recipient : b.sender,
      'Beneficiary ' + state,
      'Review your saved connections in Payment accounts.',
      'funds'
    );
  });
  return { ok: true };
}

export async function postPaymentsTransfer(input: ActionInput) {
  const user = input.session.id,
    b = input.body,
    asset = uuid(b.asset),
    amount = positiveUnits(b.amount);
  const from = requiredText(b.from, 36),
    to = requiredText(b.to, 36),
    payee = b.beneficiary ? uuid(b.beneficiary) : null;
  if (payee && (from === 'vault' || to !== 'payment'))
    throw httpError(400, 'Send from a payment account to the recipient’s main payment account');
  if (!payee && from === to) throw httpError(400, 'Choose two different accounts');
  // Resolve the immutable counterparty before acquiring both member locks in UUID order.
  const link = payee
    ? await one(pool, 'SELECT recipient FROM beneficiaries WHERE id=$1 AND sender=$2', [payee, user])
    : null;
  if (payee && !link) throw httpError(404, 'Unknown beneficiary');
  const fingerprint = hash(JSON.stringify(['internal', asset, amount, from, to, payee]));
  return await runCommand(
    input,
    fingerprint,
    async (db, id, key) => {
      const route = await prepare(db, { id, asset, from, to, payee, recipient: link?.recipient });
      return execute(db, route, amount, 'internal:' + id + ':' + key, b.fee);
    },
    { internal: true, recipient: link?.recipient }
  );
}

export async function getAdminInternalReport(input: ActionInput) {
  const from = input.query.from,
    to = input.query.to;
  if (typeof from !== 'string' || typeof to !== 'string') throw httpError(400, 'Use valid UTC dates');
  for (const x of [from, to])
    if (
      typeof x !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(x) ||
      !Number.isFinite(Date.parse(x)) ||
      new Date(x).toISOString().slice(0, 10) !== x
    )
      throw httpError(400, 'Use valid UTC dates');
  if (to < from || Date.parse(to) - Date.parse(from) > 365 * 86400000)
    throw httpError(400, 'Choose up to 366 days');
  const { rows } = await pool.query(
    `SELECT a.symbol,a.network,a.scale,CASE WHEN j.kind='member_refund' THEN 'member_refund' WHEN b.vendor_id IS NOT NULL THEN 'vendor_payment' ELSE j.kind END activity,
   count(*)::int n,sum(j.amount)::text total FROM journal j JOIN assets a ON a.id=j.asset_id LEFT JOIN beneficiaries b ON b.id=j.beneficiary_id
   WHERE j.kind IN ('member_transfer','member_refund','transfer_fee','account_transfer','vault_to_payment','payment_to_vault') AND j.created_at>=$1 AND j.created_at<$2 GROUP BY 1,2,3,4 ORDER BY 1,2,4`,
    [new Date(from), new Date(Date.parse(to) + 86400000)]
  );
  if (input.query.format === 'csv')
    return csvReport(
      'internal-transfers.csv',
      ['asset', 'network', 'scale', 'activity', 'count', 'atomic_volume'],
      rows.map((x) => [x.symbol, x.network, x.scale, x.activity, x.n, x.total])
    );
  return rows;
}

// Caller holds both member locks, ordered by UUID, until the command commits.
export async function prepare(
  db: Database,
  { id, asset, from, to, payee, recipient }: import('../contracts.js').RouteInput
) {
  if (!(await one(db, 'SELECT id FROM assets WHERE id=$1 AND active', [asset])))
    throw httpError(409, 'Asset unavailable');
  if (payee) {
    if (!recipient || from === 'vault' || to !== 'payment') throw httpError(400, 'Choose a payment account');
    const row = await one(
      db,
      "SELECT vendor_id,source_account FROM beneficiaries WHERE id=$1 AND sender=$2 AND recipient=$3 AND state='confirmed' FOR SHARE",
      [payee, id, recipient]
    );
    if (!row) throw httpError(409, 'Beneficiary confirmation required');
    if (row.source_account && row.source_account !== from)
      throw httpError(409, 'Select the linked payment account');
    if (
      row.vendor_id &&
      !(await one(db, "SELECT id FROM vendor_profiles WHERE id=$1 AND user_id=$2 AND state='approved' FOR SHARE", [
        row.vendor_id,
        recipient,
      ]))
    )
      throw httpError(409, 'Vendor unavailable');
    await verified(db, recipient);
  } else if (recipient || from === to) throw httpError(400, 'Choose two different accounts');
  const debit = await resolveAccount(db, id, asset, from),
    credit = await resolveAccount(db, recipient || id, asset, to);
  const primary = ['vault', 'payment'];
  const kind = payee
    ? 'member_transfer'
    : primary.includes(from) && primary.includes(to)
      ? from + '_to_' + to
      : 'account_transfer';
  return { id, asset, payee, recipient, debit, credit, kind };
}

export async function execute(
  db: Database,
  { id, asset, payee, recipient, debit, credit, kind, refund }: import('../contracts.js').PaymentRoute,
  amount: string,
  reference: string,
  fee = '0'
) {
  if (payee && typeof fee !== 'string') throw httpError(400, 'Review the fee before paying');
  const p = await enforceLimits(db, id, asset, amount, false, payee ? fee : null);
  const j = await post(db, {
    asset,
    debit,
    credit,
    kind,
    amount,
    actor: id,
    reference,
    beneficiary: payee,
    refund,
    fee: payee ? fee : '0',
  });
  if (recipient) {
    const stats = await one(
      db,
      `SELECT count(*)::int n,
   (SELECT changed_at>now()-interval '3 days' FROM beneficiaries WHERE id=$3) recent
   FROM journal WHERE actor_id=$1 AND asset_id=$2 AND created_at>=now()-interval '24 hours'`,
      [id, asset, payee || null]
    );
    const factors = [];
    let score = 0;
    if (stats.recent) {
      score += 20;
      factors.push('Recently confirmed payee');
    }
    if (stats.n >= p.activity_count) {
      score += 40;
      factors.push('Activity threshold reached');
    }
    if (BigInt(amount) * 10n >= BigInt(p.transfer_max) * 8n) {
      score += 40;
      factors.push('At least 80% of transfer limit');
    }
    if (score)
      await db.query('INSERT INTO payment_signals(payment_id,score,factors) VALUES($1,$2,$3)', [
        j.id,
        score,
        factors,
      ]);
    await alert(
      db,
      recipient,
      refund ? 'Refund received' : 'Payment received',
      'Your main payment account was credited.',
      'funds'
    );
  }
  await audit(db, id, 'finance.' + kind, j.id, {
    asset,
    amount,
    beneficiary: payee,
    refund,
    fee: payee ? fee : '0',
  });
  await alert(
    db,
    id,
    refund ? 'Refund sent' : 'Transfer completed',
    'See Payment accounts for the receipt.',
    'funds'
  );
  return { id: j.id, status: 'completed', fee: payee ? fee : '0' };
}
