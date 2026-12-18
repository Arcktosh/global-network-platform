import type { ActionInput, Database, Row } from '../contracts.js';
import { randomUUID } from 'node:crypto';
import { pool, one, tx, alert, audit } from '../db.js';
import { hasPermission } from './auth.js';
import { fresh } from './assurance.js';
import { requiredText, uuid, hash, httpError, seal, unseal } from '../security.js';
import { csvReport } from '../reporting.js';

const encrypt = (value: string, context: string) => seal(Buffer.from(value), context);
function decrypt(value: Buffer, context: string) {
  const bytes = unseal(value, context);
  try {
    return bytes.toString('utf8');
  } finally {
    bytes.fill(0);
  }
}
function check(ok: unknown, msg: string, status = 400): asserts ok {
  if (!ok) throw httpError(status, msg);
}
export async function lockTerms(db: Database, exclusive = false) {
  await db.query(
    exclusive ? 'SELECT pg_advisory_xact_lock(802001)' : 'SELECT pg_advisory_xact_lock_shared(802001)'
  );
}
export async function requireTerms(db: Database, id: string) {
  await lockTerms(db);
  check(
    (await one(db, 'SELECT terms_current($1) ok', [id])).ok,
    'Accept the current member agreements first',
    409
  );
}
const current =
  'SELECT id,title,version,body,digest,published_at FROM member_agreements WHERE retired_at IS NULL ORDER BY title';
async function fields(db: Database, scope: string) {
  return (
    await db.query("SELECT * FROM member_fields WHERE active AND scope IN ($1,'both') ORDER BY sort_order,label", [
      scope,
    ])
  ).rows;
}
async function validateAnswers(db: Database, scope: string, values: Record<string, string> = {}) {
  const definitions = await fields(db, scope);
  check(
    values &&
      typeof values === 'object' &&
      !Array.isArray(values) &&
      Object.keys(values).every((k) => definitions.some((f) => f.id === k)),
    'Form changed. Reload and try again.'
  );
  return definitions.map((f) => {
    const raw = values[f.id] ?? '';
    check(typeof raw === 'string' && raw.length <= 300, 'Invalid field value');
    const v = raw.trim();
    check(v || !f.required, f.label + ' is required');
    if (v && f.kind === 'select') check(f.choices.includes(v), 'Invalid selection');
    if (v && f.kind === 'tel') check(/^[+()0-9 .-]{5,32}$/.test(v), 'Invalid phone number');
    if (v && f.kind === 'date')
      check(
        /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().slice(0, 10) === v,
        'Invalid date'
      );
    return { id: f.id, v };
  });
}
async function saveAnswers(db: Database, user: string, entries: { id: string; v: string }[]) {
  for (const { id, v } of entries) {
    if (!v) {
      await db.query('DELETE FROM member_answers WHERE user_id=$1 AND field_id=$2', [user, id]);
      continue;
    }
    const old = await one(db, 'SELECT id FROM member_answers WHERE user_id=$1 AND field_id=$2', [user, id]);
    const pk = old?.id || randomUUID();
    await db.query(
      'INSERT INTO member_answers(id,user_id,field_id,value) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET value=EXCLUDED.value',
      [pk, user, id, encrypt(v, 'member-answer:' + pk)]
    );
  }
}
async function answers(db: Database, id: string) {
  return (
    await db.query(
      `SELECT a.id,f.label,a.field_id,a.value FROM member_answers a JOIN member_fields f ON f.id=a.field_id
  WHERE a.user_id=$1 AND f.active ORDER BY f.sort_order,f.label`,
      [id]
    )
  ).rows.map((r) => ({ field_id: r.field_id, label: r.label, value: decrypt(r.value, 'member-answer:' + r.id) }));
}
export async function registrationData(db: Database, body: Row) {
  await lockTerms(db);
  const entries = await validateAnswers(db, 'registration', body.fields);
  const terms = (await db.query(current)).rows;
  const ids = body.accepted ?? [];
  check(
    Array.isArray(ids) && ids.length === terms.length && terms.every((a) => ids.includes(a.id)),
    'Read and accept all current agreements',
    409
  );
  return async (id: string) => {
    await saveAnswers(db, id, entries);
    for (const a of terms) await accept(db, id, a.id);
  };
}
async function accept(db: Database, id: string, version: string) {
  const r = await db.query(
    'INSERT INTO agreement_receipts(user_id,agreement_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [id, version]
  );
  if (r.rowCount) await audit(db, id, 'agreement.accepted', version);
}

export async function getAdminOverview(input: ActionInput) {
  const counts = await one(
    pool,
    `SELECT
    (SELECT count(*)::int FROM release_requests WHERE decision IS NULL AND expires_at>now()) releases,
    (SELECT count(*)::int FROM tickets WHERE status='pending') tickets,
    (SELECT count(*)::int FROM users WHERE role='member' AND status='pending') members,
    (SELECT count(*)::int FROM threads WHERE status='open') conversations,
    (SELECT count(*)::int FROM compliance_cases WHERE status='submitted') assessments`
  );
  return {
    releases: hasPermission(input, 'members.suspend') ? counts.releases : undefined,
    tickets: hasPermission(input, 'tickets.review') ? counts.tickets : undefined,
    members: hasPermission(input, 'members.read') ? counts.members : undefined,
    conversations: hasPermission(input, 'support.manage') ? counts.conversations : undefined,
    assessments:
      hasPermission(input, 'compliance.review') || hasPermission(input, 'compliance.approve')
        ? counts.assessments
        : undefined,
  };
}

export async function getEnrolment() {
  return { fields: await fields(pool, 'registration'), terms: (await pool.query(current)).rows };
}

export async function getMembership(input: ActionInput) {
  const id = input.session.id;
  const terms = (
    await pool.query(
      `SELECT a.*,r.accepted_at FROM member_agreements a LEFT JOIN agreement_receipts r ON r.agreement_id=a.id AND r.user_id=$1
   WHERE a.retired_at IS NULL OR r.accepted_at IS NOT NULL ORDER BY a.retired_at NULLS FIRST,a.title`,
      [id]
    )
  ).rows;
  return { terms, fields: await fields(pool, 'profile'), answers: await answers(pool, id) };
}

export async function postMembershipProfile(input: ActionInput) {
  await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [input.session.id]);
    await lockTerms(db);
    await saveAnswers(db, input.session.id, await validateAnswers(db, 'profile', input.body.fields));
    await audit(db, input.session.id, 'member.details', input.session.id);
  });
  return { ok: true };
}

export async function postMembershipAccept(input: ActionInput) {
  const id = uuid(input.body.id);
  check(input.body.accept === true, 'Explicit agreement required');
  await tx(async (db) => {
    await lockTerms(db);
    check(
      await one(db, 'SELECT id FROM member_agreements WHERE id=$1 AND retired_at IS NULL', [id]),
      'Agreement has changed',
      409
    );
    await accept(db, input.session.id, id);
  });
  return { ok: true };
}

export async function getAdminMembership() {
  const definitions = await pool.query('SELECT * FROM member_fields ORDER BY active DESC,sort_order,label');
  const terms =
    await pool.query(`SELECT a.*,(SELECT count(*)::int FROM agreement_receipts WHERE agreement_id=a.id) AS accepted
   FROM member_agreements a ORDER BY published_at DESC`);
  return { fields: definitions.rows, terms: terms.rows };
}

export async function getAdminMemberDetailsByNumber(input: ActionInput) {
  return await tx(async (db) => {
    const u = await one(db, "SELECT id,name,member_no FROM users WHERE role='member' AND member_no=$1", [
      requiredText(input.params.number, 16).toUpperCase(),
    ]);
    check(u, 'Member unavailable', 404);
    const receipts = (
      await db.query(
        'SELECT a.title,a.version,a.digest,r.accepted_at FROM agreement_receipts r JOIN member_agreements a ON a.id=r.agreement_id WHERE user_id=$1 ORDER BY accepted_at DESC',
        [u.id]
      )
    ).rows;
    await audit(db, input.session.id, 'member.details.read', u.id);
    return { ...u, answers: await answers(db, u.id), receipts };
  });
}

export async function postAdminMembership(input: ActionInput) {
  const b = input.body;
  return await tx(async (db) => {
    const actor = await fresh(db, input, 'membership.configure');
    await lockTerms(db, true);
    let row;
    if (b.action === 'add') {
      const label = requiredText(b.label, 64);
      check(
        ['registration', 'profile', 'both'].includes(b.scope) &&
          ['text', 'date', 'select', 'tel'].includes(b.kind) &&
          typeof b.required === 'boolean',
        'Invalid field definition'
      );
      check(
        !/password|passphrase|private key|authenticator|recovery code|seed phrase/i.test(label),
        'Never collect secrets in profile fields'
      );
      const choices =
        b.kind === 'select'
          ? requiredText(b.choices, 3000)
              .split('\n')
              .map((x) => requiredText(x, 80))
          : [];
      check(
        choices.length <= 50 &&
          new Set(choices).size === choices.length &&
          Number.isInteger(b.order) &&
          b.order >= 0 &&
          b.order < 10000,
        'Invalid choices or order'
      );
      check(
        (await one(db, 'SELECT count(*)::int n FROM member_fields WHERE active')).n < 40,
        'Retire another field first',
        409
      );
      row = await one(
        db,
        'INSERT INTO member_fields(label,scope,kind,choices,required,sort_order) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [label, b.scope, b.kind, choices, b.required, b.order]
      );
    } else if (b.action === 'remove') {
      row = await one(db, 'UPDATE member_fields SET active=false WHERE id=$1 AND active RETURNING id', [
        uuid(b.id),
      ]);
    } else if (b.action === 'publish') {
      const title = requiredText(b.title, 100),
        body = requiredText(b.body, 20000);
      const previous = await one(
        db,
        'SELECT id,version,retired_at FROM member_agreements WHERE lower(title)=lower($1) ORDER BY version DESC LIMIT 1',
        [title]
      );
      check(
        (previous && !previous.retired_at ? previous.id : null) === (b.previous || null),
        'Open the latest version to revise this agreement',
        409
      );
      if (previous)
        await db.query('UPDATE member_agreements SET retired_at=now() WHERE id=$1 AND retired_at IS NULL', [
          previous.id,
        ]);
      row = await one(
        db,
        'INSERT INTO member_agreements(title,version,body,digest,author) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [title, (previous?.version || 0) + 1, body, hash(body), actor]
      );
    } else if (b.action === 'retire') {
      row = await one(
        db,
        'UPDATE member_agreements SET retired_at=now() WHERE id=$1 AND retired_at IS NULL RETURNING id',
        [uuid(b.id)]
      );
    } else throw httpError(400, 'Unsupported action');
    check(row, 'Already retired', 409);
    await audit(db, actor, 'membership.' + b.action, row.id);
    return row;
  });
}

export async function getVendor(input: ActionInput) {
  const id = input.session.id;
  const vendor = await one(
    pool,
    'SELECT id,business_name,description,state,note,created_at FROM vendor_profiles WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',
    [id]
  );
  const receipts = vendor
    ? (
        await pool.query(
          `SELECT j.id,j.created_at,j.amount::text,a.symbol,a.network,a.scale FROM journal j JOIN beneficiaries b ON b.id=j.beneficiary_id JOIN assets a ON a.id=j.asset_id WHERE b.vendor_id=$1 AND b.recipient=$2 ORDER BY j.created_at DESC LIMIT 100`,
          [vendor.id, id]
        )
      ).rows
    : [];
  return { vendor, receipts };
}

export async function postVendor(input: ActionInput) {
  const user = input.session.id,
    id = randomUUID(),
    b = input.body;
  await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    await requireTerms(db, user);
    check(
      await one(db, 'SELECT id FROM users WHERE id=$1 AND email_verified_at IS NOT NULL', [user]),
      'Verify your email first',
      403
    );
    await db.query(
      'INSERT INTO vendor_profiles(id,user_id,business_name,description,registration) VALUES($1,$2,$3,$4,$5)',
      [
        id,
        user,
        requiredText(b.name, 100),
        requiredText(b.description, 500),
        encrypt(requiredText(b.registration, 100), 'vendor:' + id),
      ]
    );
    await audit(db, user, 'vendor.applied', id);
  });
  return { id };
}

export async function getAdminVendors(input: ActionInput) {
  const rows = (
    await pool.query(
      `SELECT v.*,u.member_no,u.name FROM vendor_profiles v JOIN users u ON u.id=v.user_id ORDER BY (v.state='pending') DESC,v.created_at DESC LIMIT 100 OFFSET $1`,
      [pageOffset(input)]
    )
  ).rows;
  return rows.map((v) => ({ ...v, registration: decrypt(v.registration, 'vendor:' + v.id) }));
}

export async function postAdminVendorsById(input: ActionInput) {
  const id = uuid(input.params.id),
    state = input.body.state,
    note = requiredText(input.body.note, 500);
  check(['approved', 'declined', 'suspended'].includes(state), 'Invalid decision');
  await tx(async (db) => {
    const actor = await fresh(db, input, 'vendors.review');
    const v = await one(db, 'SELECT * FROM vendor_profiles WHERE id=$1 FOR UPDATE', [id]);
    check(
      v &&
        v.state === input.body.previous &&
        ((v.state === 'pending' && state !== 'suspended') ||
          (v.state === 'approved' && state === 'suspended') ||
          (v.state === 'suspended' && state === 'approved')),
      'Review state changed',
      409
    );
    if (state === 'approved') {
      await requireTerms(db, v.user_id);
      check(
        await one(
          db,
          "SELECT id FROM users WHERE id=$1 AND role='member' AND status='verified' AND email_verified_at IS NOT NULL AND member_compliance_ready(id) FOR UPDATE",
          [v.user_id]
        ),
        'Current membership verification required',
        409
      );
    }
    await db.query('UPDATE vendor_profiles SET state=$2,note=$3,reviewer=$4,reviewed_at=now() WHERE id=$1', [
      id,
      state,
      note,
      actor,
    ]);
    await alert(db, v.user_id, 'Vendor account ' + state, 'Review the decision in your vendor workspace.');
    await audit(db, actor, 'vendor.' + state, id);
  });
  return { ok: true };
}

export async function getAdminMemberReport(input: ActionInput) {
  const rows = (
    await pool.query(`SELECT 'Members' category,status label,count(*)::int total FROM users WHERE role='member' GROUP BY status
   UNION ALL SELECT 'Documents',status,count(*)::int FROM tickets GROUP BY status
   UNION ALL SELECT 'Vendors',state,count(*)::int FROM vendor_profiles GROUP BY state
   UNION ALL SELECT 'Agreements','Awaiting acceptance',count(*)::int FROM users WHERE role='member' AND NOT terms_current(id)
   UNION ALL SELECT 'Additional accounts','Open',count(*)::int FROM payment_accounts WHERE archived_at IS NULL
   UNION ALL SELECT 'Beneficiaries',state,count(*)::int FROM beneficiaries GROUP BY state ORDER BY 1,2`)
  ).rows;
  if (input.query.format === 'csv')
    return csvReport(
      'membership.csv',
      ['category', 'status', 'count'],
      rows.map((r) => [r.category, r.label, r.total])
    );
  return rows;
}
export function pageOffset(input: ActionInput) {
  const n = Number(input.query.offset ?? 0);
  check(Number.isSafeInteger(n) && n >= 0 && n <= 2147483647, 'Invalid offset');
  return n;
}

export function searchParams(input: ActionInput) {
  const q = input.query.q ?? '';
  check(typeof q === 'string' && q.length <= 100, 'Invalid search');
  return [q.trim(), pageOffset(input)];
}
