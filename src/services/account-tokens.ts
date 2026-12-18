import type { ActionInput, PublicInput, Database, Row } from '../contracts.js';
import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { one, tx, audit } from '../db.js';
import { config } from '../config.js';
import { hash, randomToken, httpError, passwordHash, requiredText } from '../security.js';
import { enqueueMail, securityNotice } from '../mail.js';
export function validatePassword(p: unknown) {
  if (typeof p !== 'string' || p.length < 12 || p.length > 128)
    throw httpError(400, 'Use a password of 12–128 characters');
  return p;
}
export function validateEmail(email: unknown) {
  const value = requiredText(email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw httpError(400, 'Valid email required');
  return value;
}
export function tokenHash(v: unknown) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v)) throw httpError(400, 'Invalid or expired link');
  return hash(v);
}
export async function issueToken(db: Database, u: Row, purpose: string) {
  // Call while holding the user row lock (or newly inserted user). Rate-limit reissuance per account.
  const recent = await one(
    db,
    "SELECT id FROM account_tokens WHERE user_id=$1 AND purpose=$2 AND created_at>now()-interval '2 minutes' ORDER BY created_at DESC LIMIT 1",
    [u.id, purpose]
  );
  if (recent) return false;
  await db.query('UPDATE account_tokens SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL', [
    u.id,
    purpose,
  ]);
  const secret = randomToken(),
    verify = purpose === 'verify_email',
    ttl = verify ? 24 * 60 : 30;
  const t = await one(
    db,
    'INSERT INTO account_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,$2,$3,now()+make_interval(mins=>$4)) RETURNING id',
    [u.id, purpose, hash(secret), ttl]
  );
  const link = config.origin + '/#' + (verify ? 'verify-email' : 'reset-password') + '/' + secret;
  await enqueueMail(db, {
    user: u.id,
    recipient: u.email,
    kind: purpose,
    tokenId: t.id,
    subject: verify ? 'Verify your Global Network email' : 'Global Network password reset',
    body:
      (verify
        ? 'Confirm that you requested this account.'
        : 'You requested a password reset. Your existing MFA will still be required.') +
      ' Open this link and follow the instructions: ' +
      link +
      '\n\nThis link expires. If you did not request it, ignore this email.',
  });
  return true;
}
async function findToken(db: Database, purpose: string, value: string) {
  const digest = tokenHash(value);
  const hint = await one(db, 'SELECT user_id FROM account_tokens WHERE token_hash=$1 AND purpose=$2', [
    digest,
    purpose,
  ]);
  if (!hint) throw httpError(400, 'Invalid or expired link');
  const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [hint.user_id]);
  const t = await one(
    db,
    'SELECT * FROM account_tokens WHERE token_hash=$1 AND purpose=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE',
    [digest, purpose]
  );
  if (!t || !u || u.status === 'suspended') throw httpError(400, 'Invalid or expired link');
  return { t, u };
}
export async function postAccountVerifyEmailRequest(input: ActionInput) {
  await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [input.session.id]);
    if (!u.email_verified_at) await issueToken(db, u, 'verify_email');
  });
  return { message: 'If verification is needed, a verification email has been queued.' };
}

export async function postAccountVerifyEmail(input: PublicInput) {
  await tx(async (db) => {
    const { t, u } = await findToken(db, 'verify_email', input.body.token);
    await db.query('UPDATE account_tokens SET used_at=now() WHERE id=$1', [t.id]);
    await db.query('UPDATE users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1', [u.id]);
    await audit(db, u.id, 'account.email_verified', u.id);
  });
  return { ok: true };
}

export async function postAccountPasswordResetRequest(input: PublicInput) {
  const email = validateEmail(input.body.email),
    started = Date.now();
  await tx(async (db) => {
    const u = await one(db, 'SELECT * FROM users WHERE email=$1 FOR UPDATE', [email]);
    // Generic response for absent, suspended and unverified accounts.
    if (u?.email_verified_at && u.status !== 'suspended') await issueToken(db, u, 'password_reset');
  });
  await delay(Math.max(0, 300 + randomInt(0, 41) - (Date.now() - started)));
  return { message: 'If the account is eligible, reset instructions will be sent to its verified email.' };
}

export async function postAccountPasswordReset(input: PublicInput) {
  const p = await passwordHash(validatePassword(input.body.password));
  await tx(async (db) => {
    const { u } = await findToken(db, 'password_reset', input.body.token);
    if (!u.email_verified_at) throw httpError(400, 'Invalid or expired link');
    await db.query('UPDATE users SET password_hash=$2,password_changed_at=now(),mfa_pending=NULL WHERE id=$1', [
      u.id,
      p,
    ]);
    await db.query(
      "UPDATE account_tokens SET used_at=now() WHERE user_id=$1 AND purpose='password_reset' AND used_at IS NULL",
      [u.id]
    );
    await db.query('DELETE FROM sessions WHERE user_id=$1', [u.id]);
    await securityNotice(
      db,
      u,
      'Password reset completed',
      'Your password was reset and existing sessions revoked. Your authenticator is still required. Contact support if you did not request this.'
    );
    await audit(db, u.id, 'account.password_reset', u.id);
  });
  return { ok: true };
}
