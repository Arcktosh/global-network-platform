import type { ActionInput, PublicInput, Database } from '../contracts.js';
import { SessionChange } from '../results.js';
import { registrationData } from './membership.js';
import { config } from '../config.js';
import { pool, one, tx, audit } from '../db.js';
import {
  randomToken,
  hash,
  passwordHash,
  passwordValid,
  dummyPassword,
  newMfa,
  base32,
  seal,
  unseal,
  checkTotp,
  httpError,
  requiredText,
  uuid,
} from '../security.js';
import { validateEmail, validatePassword, issueToken } from './account-tokens.js';
import { securityNotice } from '../mail.js';
export async function sessionByToken(token: string | undefined) {
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const session = await one<import('../contracts.js').Session>(
      pool,
      `SELECT s.id AS session_id,s.token_hash,s.csrf,s.mfa_verified,s.mfa_method,s.recovery_only,u.id,u.member_no,EXISTS(SELECT FROM member_freezes WHERE member_id=u.id AND released_at IS NULL) spending_frozen,u.email,u.name,u.phone,u.country,u.locale,u.newsletter,u.role,u.status,(u.email_verified_at IS NOT NULL) AS email_verified,(u.mfa_secret IS NOT NULL) AS mfa_enabled,u.mfa_recovery_required,EXISTS(SELECT 1 FROM passkeys pk WHERE pk.user_id=u.id) AS passkey_enrolled,r.label AS staff_role,COALESCE(r.active AND sa.active,false) AS staff_active,ARRAY(SELECT rp.permission FROM effective_permissions rp WHERE rp.role_id=r.id AND r.active AND sa.active) AS permissions
  FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN staff_assignments sa ON sa.user_id=u.id LEFT JOIN staff_roles r ON r.id=sa.role_id
  WHERE s.token_hash=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND (s.mfa_verified OR s.recovery_only OR u.mfa_secret IS NULL OR s.created_at>now()-interval '5 minutes')`,
      [hash(token)]
    );
    if (session)
      await pool.query(
        "UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1 AND last_seen_at<now()-interval '1 minute'",
        [session.token_hash]
      );
    return session;
  }
}
// Call after locking the user when a request may have waited behind a revocation.
export async function requireLiveSession(db: Database, input: ActionInput) {
  if (
    !(await one(
      db,
      `SELECT id FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()
  AND last_seen_at>clock_timestamp()-interval '30 minutes' AND (mfa_verified OR recovery_only OR created_at>clock_timestamp()-interval '5 minutes') FOR SHARE`,
      [input.session.id, input.session.token_hash]
    ))
  )
    throw httpError(401, 'Sign in again');
}
export function signedIn(
  input: Pick<PublicInput, 'session'>
): asserts input is { session: import('../contracts.js').Session } {
  if (
    !input.session ||
    input.session.status === 'suspended' ||
    (input.session.role === 'admin' && !input.session.staff_active)
  )
    throw httpError(401, 'Sign in required');
}
export function hasPermission(input: Pick<PublicInput, 'session'>, permission: string) {
  return (
    input.session?.role === 'admin' &&
    input.session.staff_active &&
    input.session.mfa_enabled &&
    input.session.mfa_verified &&
    (!input.session.passkey_enrolled || input.session.mfa_method === 'passkey') &&
    !input.session.recovery_only &&
    !input.session.mfa_recovery_required &&
    input.session.permissions.includes(permission)
  );
}
export function publicSession(s: import('../contracts.js').Session | undefined) {
  if (!s || s.status === 'suspended' || (s.role === 'admin' && !s.staff_active)) return null;
  const { token_hash, ...safe } = s;
  return { ...safe, sandbox_enabled: config.sandbox, passkeys_available: config.passkeys };
}
export async function sessionFor(
  db: Database,
  input: PublicInput,
  user: string,
  mfaVerified = false,
  previous?: string | null,
  recovery = false,
  method = mfaVerified ? 'totp' : 'password'
) {
  if (previous) await db.query('DELETE FROM sessions WHERE token_hash=$1', [previous]);
  const token = randomToken(),
    csrf = randomToken();
  await db.query(
    "INSERT INTO sessions(token_hash,user_id,csrf,mfa_verified,expires_at,user_agent,recovery_only,mfa_method) VALUES($1,$2,$3,$4,now()+interval '8 hours',$5,$6,$7)",
    [hash(token), user, csrf, mfaVerified, String(input.userAgent || 'Unknown').slice(0, 300), recovery, method]
  );
  return { token, csrf };
}
export async function consumeMfa(
  db: Database,
  user: string,
  code: unknown,
  password: unknown,
  requirePassword = true
) {
  const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [user]);
  if (
    !u ||
    u.status === 'suspended' ||
    u.mfa_recovery_required ||
    !u.mfa_secret ||
    (requirePassword && !(await passwordValid(password, u.password_hash)))
  )
    throw httpError(403, 'Authentication failed');
  const counter = checkTotp(unseal(u.mfa_secret, 'mfa:' + user), code, u.mfa_counter);
  if (counter === null) throw httpError(403, 'Invalid or already used authenticator code');
  await db.query('UPDATE users SET mfa_counter=$2 WHERE id=$1', [user, counter]);
  return u;
}
export async function throttle(key: string, maximum = 10) {
  const r = await one(
    pool,
    `INSERT INTO auth_throttle(key) VALUES($1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_throttle.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_throttle.attempts+1 END,window_started_at=CASE WHEN auth_throttle.window_started_at<now()-interval '15 minutes' THEN now() ELSE auth_throttle.window_started_at END RETURNING attempts`,
    [hash(key)]
  );
  if (r.attempts > maximum) throw httpError(429, 'Too many attempts. Please try again later.');
}
async function rotateCodes(db: Database, user: string) {
  await db.query('DELETE FROM recovery_codes WHERE user_id=$1', [user]);
  const codes = Array.from({ length: 8 }, () => randomToken());
  for (const code of codes)
    await db.query('INSERT INTO recovery_codes(user_id,code_hash) VALUES($1,$2)', [user, hash(code)]);
  return codes;
}
export async function getSession(input: PublicInput) {
  return { user: publicSession(input.session) };
}

export async function postRegister(input: PublicInput) {
  const email = validateEmail(input.body.email),
    name = requiredText(input.body.name, 120),
    p = await passwordHash(validatePassword(input.body.password));
  await tx(async (db) => {
    const save = await registrationData(db, input.body);
    const open = await one(db, "SELECT value FROM settings WHERE key='registration_open'");
    if (open?.value !== true) throw httpError(403, 'Registration is currently closed');
    // Reserve pending staff invitation addresses against public registration.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [email]);
    const invited = await one(
      db,
      'SELECT id FROM staff_invites WHERE email=$1 AND used_at IS NULL AND expires_at>now()',
      [email]
    );
    if (invited) return;
    const u = await one(
      db,
      'INSERT INTO users(email,name,password_hash,locale) SELECT $1,$2,$3,default_locale FROM platform_brand WHERE id ON CONFLICT(email) DO NOTHING RETURNING id,email',
      [email, name, p]
    );
    if (u) {
      await save(u.id);
      await issueToken(db, u, 'verify_email');
      await audit(db, u.id, 'member.register', u.id);
    }
  });
  return {
    message: 'Registration received. Sign in to submit documents and check your email to verify ownership.',
  };
}

export async function postLogin(input: PublicInput) {
  const email = validateEmail(input.body.email);
  await throttle('password:' + email);
  const u = await one(pool, 'SELECT * FROM users WHERE email=$1', [email]);
  if (
    !(await passwordValid(input.body.password, u?.password_hash || dummyPassword)) ||
    !u ||
    u.status === 'suspended'
  )
    throw httpError(401, 'Invalid credentials');
  const s = await tx(async (db) => {
    const current = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [u.id]);
    if (current.password_hash !== u.password_hash || current.status === 'suspended')
      throw httpError(401, 'Invalid credentials');
    if (
      current.role === 'admin' &&
      !(await one(
        db,
        'SELECT 1 FROM staff_assignments a JOIN staff_roles r ON r.id=a.role_id WHERE a.user_id=$1 AND a.active AND r.active',
        [current.id]
      ))
    )
      throw httpError(401, 'Invalid credentials');
    await audit(db, u.id, 'auth.password', u.id);
    return sessionFor(db, input, u.id, false, input.session?.token_hash);
  });
  return new SessionChange(s);
}

export async function postMfaLogin(input: ActionInput) {
  signedIn(input);
  if (
    !input.session.mfa_enabled ||
    input.session.recovery_only ||
    input.session.mfa_recovery_required ||
    input.session.mfa_verified
  )
    throw httpError(403, 'Sign in first');
  await throttle('mfa:' + input.session.id);
  const s = await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [input.session.id]);
    await requireLiveSession(db, input);
    if (await one(db, 'SELECT id FROM passkeys WHERE user_id=$1 LIMIT 1', [input.session.id]))
      throw httpError(403, 'Use your enrolled passkey or a recovery code');
    await consumeMfa(db, input.session.id, input.body.code, null, false);
    await audit(db, input.session.id, 'auth.mfa', input.session.id);
    return sessionFor(db, input, input.session.id, true, input.session.token_hash);
  });
  return new SessionChange(s);
}

export async function postMfaSetup(input: ActionInput) {
  const id = input.session.id,
    secret = newMfa();
  await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (u.mfa_secret || !(await passwordValid(input.body.password, u.password_hash)))
      throw httpError(403, 'Authentication failed');
    await db.query('UPDATE users SET mfa_pending=$2 WHERE id=$1', [id, seal(secret, 'mfa:' + id)]);
  });
  return { secret: base32(secret) };
}

async function finishEnroll(input: ActionInput, recovery: boolean) {
  const id = input.session.id;
  const result = await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (u.status === 'suspended' || !u.mfa_pending || (recovery ? !u.mfa_recovery_required : !!u.mfa_secret))
      throw httpError(409, 'No pending MFA enrollment');
    const counter = checkTotp(unseal(u.mfa_pending, 'mfa:' + id), input.body.code);
    if (counter === null) throw httpError(400, 'Invalid authenticator code');
    await db.query(
      'UPDATE users SET mfa_secret=mfa_pending,mfa_pending=NULL,mfa_counter=$2,mfa_recovery_required=false WHERE id=$1',
      [id, counter]
    );
    const codes = await rotateCodes(db, id);
    await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(db, id, recovery ? 'auth.mfa_recovered' : 'auth.mfa_enabled', id);
    await securityNotice(
      db,
      u,
      'Authenticator configured',
      'Your account authenticator was configured and previous sessions were revoked. Contact support if you did not request this.'
    );
    return { s: await sessionFor(db, input, id, true), codes };
  });
  return new SessionChange(result.s, { recoveryCodes: result.codes });
}

export async function postMfaEnable(input: ActionInput) {
  return finishEnroll(input, false);
}

export async function postMfaRecoveryStart(input: ActionInput) {
  signedIn(input);
  if (!input.session.mfa_enabled || input.session.mfa_verified || input.session.recovery_only)
    throw httpError(403, 'Password sign-in required');
  await throttle('mfa:' + input.session.id);
  const id = input.session.id,
    code = requiredText(input.body.code, 43, 43);
  const s = await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (!u || u.status === 'suspended' || !u.mfa_secret) throw httpError(403, 'Authentication failed');
    await requireLiveSession(db, input);
    const matched = await one(
      db,
      'UPDATE recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING user_id',
      [id, hash(code)]
    );
    if (!matched) throw httpError(403, 'Invalid or already used recovery code');
    await db.query('UPDATE users SET mfa_recovery_required=true,mfa_pending=NULL WHERE id=$1', [id]);
    await db.query('DELETE FROM passkeys WHERE user_id=$1', [id]);
    await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(db, id, 'auth.mfa_recovery_started', id);
    await securityNotice(
      db,
      u,
      'Authenticator recovery initiated',
      'A recovery code was used and previous sessions were revoked. Contact support immediately if this was not you.'
    );
    return sessionFor(db, input, id, false, null, true);
  });
  return new SessionChange(s);
}

export async function postMfaRecoverySetup(input: ActionInput) {
  signedIn(input);
  if (!input.session.recovery_only) throw httpError(403, 'Recovery session required');
  const id = input.session.id,
    secret = newMfa();
  await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (!u.mfa_recovery_required || !(await passwordValid(input.body.password, u.password_hash)))
      throw httpError(403, 'Authentication failed');
    await db.query('UPDATE users SET mfa_pending=$2 WHERE id=$1', [id, seal(secret, 'mfa:' + id)]);
  });
  return { secret: base32(secret) };
}

export async function postMfaRecoveryFinish(input: ActionInput) {
  signedIn(input);
  if (!input.session.recovery_only) throw httpError(403, 'Recovery session required');
  return finishEnroll(input, true);
}

export async function postMfaRecoveryCodes(input: ActionInput) {
  const codes = await tx(async (db) => {
    const u = await consumeMfa(db, input.session.id, input.body.code, input.body.password);
    const codes = await rotateCodes(db, u.id);
    await audit(db, u.id, 'auth.recovery_codes_rotated', u.id);
    await securityNotice(db, u, 'Recovery codes replaced', 'Your previous recovery codes have been invalidated.');
    return codes;
  });
  return { recoveryCodes: codes };
}

export async function postAccountPassword(input: ActionInput) {
  const p = await passwordHash(validatePassword(input.body.new_password));
  await tx(async (db) => {
    const id = input.session.id,
      u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (u.mfa_secret) await consumeMfa(db, id, input.body.code, input.body.password);
    else if (!(await passwordValid(input.body.password, u.password_hash)))
      throw httpError(403, 'Authentication failed');
    await db.query('UPDATE users SET password_hash=$2,password_changed_at=now(),mfa_pending=NULL WHERE id=$1', [
      id,
      p,
    ]);
    await db.query(
      "UPDATE account_tokens SET used_at=now() WHERE user_id=$1 AND purpose='password_reset' AND used_at IS NULL",
      [id]
    );
    await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(db, id, 'account.password_changed', id);
    await securityNotice(
      db,
      u,
      'Password changed',
      'Your password changed and all previous sessions were revoked.'
    );
  });
  return new SessionChange(null);
}

export async function getAccountSessions(input: ActionInput) {
  const rows = (
    await pool.query(
      "SELECT id,created_at,last_seen_at,expires_at,user_agent,(token_hash=$2) AS current FROM sessions WHERE user_id=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' ORDER BY last_seen_at DESC",
      [input.session.id, input.session.token_hash]
    )
  ).rows;
  return rows;
}

export async function postAccountSessionsRevoke(input: ActionInput) {
  const id = input.body.id ? uuid(input.body.id) : null;
  await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [input.session.id]);
    if (input.session.mfa_enabled) await requireLiveSession(db, input);
    await db.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2 AND ($3::uuid IS NULL OR id=$3)', [
      input.session.id,
      input.session.token_hash,
      id,
    ]);
    await audit(db, input.session.id, 'auth.sessions_revoked', id || input.session.id);
  });
  return { ok: true };
}

export async function postLogout(input: PublicInput) {
  if (input.session) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [input.session.token_hash]);
  return new SessionChange(null);
}

export async function updateProfile(input: ActionInput) {
  const name = requiredText(input.body.name, 120),
    phone = requiredText(input.body.phone || '', 30, 0),
    country = requiredText(input.body.country || '', 100, 0);
  if (typeof input.body.newsletter !== 'boolean') throw httpError(400, 'Invalid preference');
  await tx(async (db) => {
    const current = await one(db, 'SELECT name,country,status FROM users WHERE id=$1 FOR UPDATE', [
      input.session.id,
    ]);
    if (current.status === 'verified' && (current.name !== name || current.country !== country))
      throw httpError(409, 'Verified identity fields must be changed through support');
    await db.query('UPDATE users SET name=$2,phone=$3,country=$4,newsletter=$5 WHERE id=$1', [
      input.session.id,
      name,
      phone,
      country,
      input.body.newsletter,
    ]);
    await audit(db, input.session.id, 'profile.updated', input.session.id);
  });
  return { ok: true };
}

export async function getAccountNotifications(input: ActionInput) {
  return (
    await pool.query(
      'SELECT t.code,t.label,t.description,COALESCE(p.email_enabled,t.default_enabled) AS email_enabled FROM notification_types t LEFT JOIN notification_preferences p ON p.kind=t.code AND p.user_id=$1 WHERE t.active ORDER BY t.label',
      [input.session.id]
    )
  ).rows;
}

export async function updateAccountNotifications(input: ActionInput) {
  if (
    !input.body.preferences ||
    typeof input.body.preferences !== 'object' ||
    Array.isArray(input.body.preferences)
  )
    throw httpError(400, 'Invalid preferences');
  await tx(async (db) => {
    for (const [kind, enabled] of Object.entries(input.body.preferences)) {
      if (
        typeof enabled !== 'boolean' ||
        !(await one(db, 'SELECT code FROM notification_types WHERE code=$1 AND active', [kind]))
      )
        throw httpError(400, 'Invalid preference');
      await db.query(
        'INSERT INTO notification_preferences(user_id,kind,email_enabled) VALUES($1,$2,$3) ON CONFLICT(user_id,kind) DO UPDATE SET email_enabled=EXCLUDED.email_enabled',
        [input.session.id, kind, enabled]
      );
    }
    await audit(db, input.session.id, 'notifications.preferences', input.session.id);
  });
  return { ok: true };
}
