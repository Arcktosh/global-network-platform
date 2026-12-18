import type { ActionInput } from '../contracts.js';
import { pool, tx, one, audit, alert } from '../db.js';
import { fresh } from './assurance.js';
import { uuid, httpError, requiredText as text } from '../security.js';
import { validateEmail } from './account-tokens.js';
import { pageOffset } from './membership.js';

function check(ok: unknown, message = 'Invalid settings') {
  if (!ok) throw httpError(400, message);
}
function integer(n: number, lo: number, hi: number) {
  check(Number.isInteger(n) && n >= lo && n <= hi);
  return n;
}
const list = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;
const line = (s: string, max: number) => {
  s = text(s, max);
  check(!/[\r\n]/.test(s));
  return s;
};
function staffChange(permission: string, action: string, handler: import('../contracts.js').StaffUpdate) {
  return (input: ActionInput) =>
    tx(async (db) => {
      const actor = await fresh(db, input, permission);
      const row = await handler(db, actor, input.body);
      if (!row) throw httpError(409, 'Record unavailable or already changed');
      await audit(db, actor, action, row.id);
      return { id: row.id };
    });
}

export async function getAdminMarkets() {
  const assets = await list('SELECT * FROM assets ORDER BY symbol,network');
  const quotes = await list('SELECT * FROM rate_quotes ORDER BY created_at DESC LIMIT 100');
  return { assets, quotes };
}

export const postAdminAssets = staffChange('finance.policy', 'asset.created', async (db, user, b) => {
  const symbol = line(b.symbol, 12).toUpperCase(),
    network = line(b.network, 40);
  check(/^[A-Z0-9][A-Z0-9.-]*$/.test(symbol) && /^[a-zA-Z0-9][a-zA-Z0-9._ -]*$/.test(network));
  return one(
    db,
    'INSERT INTO assets(symbol,network,scale,min_confirmations,active) VALUES($1,$2,$3,$4,true) RETURNING id',
    [symbol, network, integer(b.scale, 0, 18), integer(b.confirmations, 1, 100000)]
  );
});

export const postAdminRates = staffChange('finance.policy', 'rate.published', async (db, user, b) => {
  const base = uuid(b.base),
    quote = uuid(b.quote),
    rate = line(b.rate, 39);
  check(
    base !== quote && /^\d{1,20}(\.\d{1,18})?$/.test(rate) && /[1-9]/.test(rate),
    'Enter a positive rate for two different currencies'
  );
  check((await db.query('SELECT id FROM assets WHERE id IN ($1,$2) AND active', [base, quote])).rowCount === 2);
  return one(
    db,
    `INSERT INTO rate_quotes(base_id,quote_id,rate,source,author,expires_at)
   VALUES($1,$2,$3,$4,$5,now()+$6::int*interval '1 hour') RETURNING id`,
    [base, quote, rate, line(b.source, 120), user, integer(b.hours, 1, 168)]
  );
});

export async function getAdminAnalytics(input: ActionInput) {
  const days = integer(Number(input.query.days ?? 30), 1, 366);
  const amounts = await list(
    `WITH payments AS (
   SELECT j.asset_id,count(*) FILTER(WHERE j.kind='member_transfer')::int n,
    count(DISTINCT j.actor_id) FILTER(WHERE j.kind='member_transfer')::int senders,
    sum(j.amount) FILTER(WHERE j.kind='member_transfer') volume,
    sum(j.amount) FILTER(WHERE j.kind='member_refund') refunds,
    sum(j.amount) FILTER(WHERE j.kind='transfer_fee') fees,
    sum(j.amount) FILTER(WHERE pi.posting IS NOT NULL) payroll,
    sum(j.amount) FILTER(WHERE i.posting IS NOT NULL) invoices
   FROM journal j LEFT JOIN pay_items pi ON pi.posting=j.id LEFT JOIN vendor_invoices i ON i.posting=j.id
   WHERE j.created_at>=now()-$1::int*interval '24 hours' GROUP BY j.asset_id)
   SELECT a.id,a.symbol,a.network,a.scale,p.n,p.senders,p.volume,p.refunds,p.fees,p.payroll,p.invoices,
    (SELECT sum(balance) FROM accounts WHERE asset_id=a.id AND user_id IS NOT NULL) liabilities
    FROM assets a LEFT JOIN payments p ON p.asset_id=a.id ORDER BY a.symbol,a.network`,
    [days]
  );
  const trend = await list(
    `SELECT asset_id,(created_at AT TIME ZONE 'UTC')::date::text AS "day",
   sum(amount) volume,sum(fee_amount) fees FROM journal WHERE kind='member_transfer'
   AND created_at>=now()-$1::int*interval '24 hours' GROUP BY 1,2 ORDER BY 2 DESC`,
    [days]
  );
  return { days, amounts, trend };
}

export async function getAdminHolds(input: ActionInput) {
  return await list(
    `SELECT h.*,u.member_no,u.name FROM spend_holds h JOIN users u ON u.id=h.member_id
   ORDER BY (h.released_at IS NULL) DESC,h.created_at DESC LIMIT 50 OFFSET $1`,
    [pageOffset(input)]
  );
}

export const postAdminHolds = staffChange('members.suspend', 'spending.restricted', async (db, user, b) => {
  check(['frozen', 'own_only'].includes(b.mode));
  const u = await one(db, "SELECT id FROM users WHERE member_no=$1 AND role='member' FOR UPDATE", [
    line(b.number, 16).toUpperCase(),
  ]);
  if (!u) throw httpError(404, 'Member unavailable');
  const hold = await one(
    db,
    'INSERT INTO spend_holds(member_id,mode,reason,placed_by) VALUES($1,$2,$3,$4) RETURNING id',
    [u.id, b.mode, text(b.reason, 500), user]
  );
  await alert(db, u.id, 'Spending restricted', 'See your account or contact support for assistance.', 'funds');
  return hold;
});

export const postAdminHoldsRelease = staffChange('members.suspend', 'spending.released', async (db, user, b) => {
  const hold = await one(db, 'SELECT member_id,placed_by FROM spend_holds WHERE id=$1 AND released_at IS NULL', [
    uuid(b.id),
  ]);
  if (!hold) return;
  if (hold.placed_by === user) throw httpError(403, 'A different administrator must release this restriction');
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [hold.member_id]);
  const released = await one(
    db,
    `UPDATE spend_holds SET released_at=now(),released_by=$2,release_note=$3 WHERE id=$1 AND released_at IS NULL RETURNING id`,
    [b.id, user, text(b.reason, 500)]
  );
  if (released)
    await alert(
      db,
      hold.member_id,
      'Spending restriction released',
      'Normal eligibility and account limits still apply.',
      'funds'
    );
  return released;
});

export const postAdminRoles = staffChange('staff.manage', 'role.composed', async (db, user, b) => {
  const name = line(b.label, 60);
  await db.query('SELECT pg_advisory_xact_lock(100010)');
  check(
    !(await one(db, 'SELECT id FROM staff_roles WHERE lower(label)=lower($1)', [name])),
    'Role name already in use'
  );
  return one(db, 'SELECT compose_role($1,$2,$3) id', [name, uuid(b.first), uuid(b.second)]);
});

export async function getAdminIdentity() {
  return {
    organizations: await list(
      'SELECT o.*,coalesce(o.id=p.org_id,false) selected FROM organizations o CROSS JOIN platform_brand p ORDER BY o.created_at DESC'
    ),
    templates: await list(
      `SELECT n.code,n.label,t.subject,t.body,t.in_app FROM notification_types n LEFT JOIN notice_templates t ON t.kind=n.code WHERE n.active ORDER BY n.label`
    ),
  };
}

export const postAdminOrganizations = staffChange(
  'branding.manage',
  'organization.created',
  async (db, user, b) => {
    check(['ocean', 'plum', 'forest'].includes(b.theme));
    return one(
      db,
      `INSERT INTO organizations(display_name,legal_name,contact,member_label,theme,created_by)
   VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [line(b.name, 60), line(b.legal, 150), validateEmail(b.contact), line(b.label, 60), b.theme, user]
    );
  }
);

export const postAdminOrganizationsActivate = staffChange(
  'branding.manage',
  'organization.activated',
  (db, user, b) =>
    one(
      db,
      `UPDATE platform_brand p SET org_id=o.id,display_name=o.display_name,member_label=o.member_label
  FROM organizations o WHERE o.id=$1 RETURNING o.id`,
      [uuid(b.id)]
    )
);

export const postAdminTemplates = staffChange('branding.manage', 'template.saved', async (db, user, b) => {
  const kind = line(b.kind, 40),
    subject = line(b.subject, 100),
    body = text(b.body, 600),
    intro = line(b.intro, 160);
  check(await one(db, 'SELECT code FROM notification_types WHERE active AND code=$1', [kind]));
  check(
    !/(https?:|www\.|@|password|seed phrase|recovery code|private key)/i.test([subject, body, intro].join(' ')),
    'Do not include contact details, links or credential requests'
  );
  return one(
    db,
    `INSERT INTO notice_templates(kind,subject,body,in_app,updated_by) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(kind) DO UPDATE SET subject=excluded.subject,body=excluded.body,in_app=excluded.in_app,updated_by=excluded.updated_by,updated_at=now() RETURNING kind id`,
    [kind, subject, body, intro, user]
  );
});

export async function notifyRenewals() {
  return tx(async (db) => {
    const rows =
      await db.query(`WITH due AS (SELECT *,CASE WHEN expires_at<=now() THEN 'expired' ELSE 'due' END stage
    FROM document_deadlines WHERE warn_at<=now()), sent AS (
    INSERT INTO renewal_notifications(ticket_id,expires_at,stage)
    SELECT ticket_id,expires_at,stage FROM due ON CONFLICT DO NOTHING RETURNING *)
   SELECT d.* FROM due d JOIN sent USING(ticket_id,expires_at,stage)`);
    for (const d of rows.rows)
      await alert(
        db,
        d.user_id,
        d.stage === 'expired' ? 'Document expired' : 'Document renewal due',
        d.title + ' · Open Documents to submit a replacement.',
        'document'
      );
    return rows.rowCount;
  });
}
