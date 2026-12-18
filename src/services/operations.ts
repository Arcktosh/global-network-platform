import type { ActionInput } from '../contracts.js';
import { Content } from '../results.js';
import { readHealth } from '../monitoring.js';
import { normalizeLogo } from '../logo.js';
import { pool, one, tx, audit } from '../db.js';
import { httpError, requiredText, uuid } from '../security.js';
export async function getBranding() {
  const b = await one(
    pool,
    'SELECT p.display_name,p.member_label,p.default_locale,(p.logo_png IS NOT NULL) AS has_logo,o.legal_name,o.contact,o.theme FROM platform_brand p LEFT JOIN organizations o ON o.id=p.org_id WHERE p.id'
  );
  return {
    ...b,
    locales: (await pool.query('SELECT code,label FROM platform_locales WHERE active ORDER BY label')).rows,
  };
}

export async function getBrandingLogo() {
  const b = await one(pool, 'SELECT logo_png FROM platform_brand WHERE id');
  if (!b?.logo_png) throw httpError(404, 'No logo configured');
  return new Content('image/png', b.logo_png);
}

export async function postAdminBrandingLogo(input: ActionInput) {
  const logo = normalizeLogo(input.file?.buffer);
  await tx(async (db) => {
    await db.query('UPDATE platform_brand SET logo_png=$1 WHERE id', [logo]);
    await audit(db, input.session.id, 'branding.logo_updated', null);
  });
  return { ok: true };
}

export async function postAdminBrandingLogoRemove(input: ActionInput) {
  await tx(async (db) => {
    await db.query('UPDATE platform_brand SET logo_png=NULL WHERE id');
    await audit(db, input.session.id, 'branding.logo_removed', null);
  });
  return { ok: true };
}

export async function postAccountLocale(input: ActionInput) {
  const locale = requiredText(input.body.locale, 20);
  const changed = await one(
    pool,
    'UPDATE users SET locale=$2 WHERE id=$1 AND EXISTS(SELECT 1 FROM platform_locales WHERE code=$2 AND active) RETURNING id',
    [input.session.id, locale]
  );
  if (!changed) throw httpError(400, 'Locale unavailable');
  return { ok: true };
}

export async function postAdminBranding(input: ActionInput) {
  const name = requiredText(input.body.display_name, 60),
    label = requiredText(input.body.member_label, 60);
  const locale = input.body.default_locale;
  await tx(async (db) => {
    if (
      locale !== undefined &&
      !(await one(db, 'SELECT code FROM platform_locales WHERE code=$1 AND active', [requiredText(locale, 20)]))
    )
      throw httpError(400, 'Locale unavailable');
    await db.query(
      'UPDATE platform_brand SET display_name=$1,member_label=$2,default_locale=COALESCE($3,default_locale) WHERE id',
      [name, label, locale ?? null]
    );
    await audit(db, input.session.id, 'branding.updated', null);
  });
  return { ok: true };
}

export async function getAdminAnnouncements() {
  const [audiences, history] = await Promise.all([
    pool.query(
      `SELECT a.code,a.label,count(u.id)::int AS recipients FROM announcement_audiences a LEFT JOIN users u ON u.role='member' AND u.status<>'suspended' AND (a.member_status IS NULL OR a.member_status=u.status) WHERE a.active GROUP BY a.code ORDER BY a.label`
    ),
    pool.query(
      'SELECT id,title,audience_code,recipient_count,created_at FROM announcements ORDER BY created_at DESC LIMIT 200'
    ),
  ]);
  return { audiences: audiences.rows, history: history.rows };
}

export async function postAdminAnnouncements(input: ActionInput) {
  const title = requiredText(input.body.title, 160),
    body = requiredText(input.body.body, 2000),
    audience = requiredText(input.body.audience_code, 80),
    key = uuid(input.body.key);
  const result = await tx(async (db) => {
    const a = await one(db, 'SELECT * FROM announcement_audiences WHERE code=$1 AND active', [audience]);
    if (!a) throw httpError(400, 'Audience unavailable');
    const n = await one(
      db,
      'INSERT INTO announcements(id,title,body,audience_code,author_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',
      [key, title, body, audience, input.session.id]
    );
    if (!n) {
      const old = await one(db, 'SELECT * FROM announcements WHERE id=$1', [key]);
      if (
        old.author_id !== input.session.id ||
        old.title !== title ||
        old.body !== body ||
        old.audience_code !== audience
      )
        throw httpError(409, 'Announcement key conflict');
      return { id: old.id, recipient_count: old.recipient_count };
    }
    const r = await db.query(
      "INSERT INTO alerts(user_id,title,body,kind) SELECT id,$1,$2,'update' FROM users WHERE role='member' AND status<>'suspended' AND ($3::text IS NULL OR status=$3)",
      [title, body, a.member_status]
    );
    await db.query('UPDATE announcements SET recipient_count=$2 WHERE id=$1', [n.id, r.rowCount]);
    await audit(db, input.session.id, 'announcement.published', n.id, { audience, recipients: r.rowCount });
    return { ...n, recipient_count: r.rowCount };
  });
  return result;
}

export async function getAdminOperations() {
  const db = await pool.connect();
  try {
    const { snapshot, alerts } = await readHealth(db);
    return { ...snapshot, active_alerts: alerts };
  } finally {
    db.release();
  }
}
