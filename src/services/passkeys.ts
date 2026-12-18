import type { ActionInput, Database } from '../contracts.js';
import { SessionChange } from '../results.js';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { pool, one, tx, audit } from '../db.js';
import { signedIn, consumeMfa, sessionFor, throttle } from './auth.js';
import { securityNotice } from '../mail.js';
import { httpError, requiredText, uuid } from '../security.js';
// Keep the verifier responsible for the cryptographic checks. Only pass the
// WebAuthn fields it expects, never the complete submitted form.
function credential(body: ActionInput['body']) {
  const { id, rawId, type, response, clientExtensionResults, authenticatorAttachment } = body;
  if (
    typeof id !== 'string' ||
    typeof rawId !== 'string' ||
    type !== 'public-key' ||
    !response ||
    typeof response !== 'object' ||
    Array.isArray(response) ||
    !clientExtensionResults ||
    typeof clientExtensionResults !== 'object'
  )
    throw invalid();
  return { id, rawId, type: 'public-key' as const, response, clientExtensionResults, authenticatorAttachment };
}
function available() {
  if (!config.passkeys) throw httpError(403, 'Passkeys require the configured secure origin');
}
function incomplete(input: ActionInput) {
  available();
  signedIn(input);
  if (
    !input.session.mfa_enabled ||
    input.session.mfa_verified ||
    input.session.recovery_only ||
    input.session.mfa_recovery_required ||
    !input.session.passkey_enrolled
  )
    throw httpError(403, 'Password sign-in and an enrolled passkey are required');
}
async function validSession(db: Database, input: ActionInput) {
  const id = input.session.id;
  const u = await one(db, 'SELECT * FROM users WHERE id=$1 FOR UPDATE', [id]);
  if (
    !u ||
    u.status === 'suspended' ||
    u.mfa_recovery_required ||
    !u.mfa_secret ||
    !(await one(
      db,
      "SELECT id FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND NOT recovery_only",
      [input.session.token_hash, id]
    ))
  )
    throw httpError(403, 'Session no longer eligible');
  if (
    u.role === 'admin' &&
    !(await one(
      db,
      'SELECT a.user_id FROM staff_assignments a JOIN staff_roles r ON r.id=a.role_id WHERE a.user_id=$1 AND a.active AND r.active',
      [id]
    ))
  )
    throw httpError(403, 'Staff access revoked');
  return u;
}
async function saveChallenge(
  db: Database,
  input: ActionInput,
  purpose: string,
  options: { challenge: string },
  label: string | null = null
) {
  await db.query(
    `INSERT INTO passkey_challenges(session_hash,purpose,challenge,label,expires_at) VALUES($1,$2,$3,$4,now()+interval '2 minutes')
 ON CONFLICT(session_hash,purpose) DO UPDATE SET challenge=EXCLUDED.challenge,label=EXCLUDED.label,expires_at=EXCLUDED.expires_at`,
    [input.session.token_hash, purpose, options.challenge, label]
  );
}
async function take(input: ActionInput, purpose: string) {
  // Consume before parsing or verifying; a failed or replayed ceremony must restart.
  const c = await one(
    pool,
    'DELETE FROM passkey_challenges WHERE session_hash=$1 AND purpose=$2 RETURNING challenge,label,expires_at',
    [input.session.token_hash, purpose]
  );
  if (!c || +new Date(c.expires_at) <= Date.now())
    throw httpError(409, 'Passkey challenge expired or already used');
  return c;
}
const settings = { expectedOrigin: config.origin, expectedRPID: config.rpID, requireUserVerification: true };
function invalid() {
  return httpError(403, 'Passkey verification failed');
}
export async function getAccountPasskeys(input: ActionInput) {
  return {
    available: config.passkeys,
    credentials: (
      await pool.query(
        'SELECT id,label,device_type,backed_up,created_at,last_used_at FROM passkeys WHERE user_id=$1 ORDER BY created_at',
        [input.session.id]
      )
    ).rows,
  };
}

export async function postAccountPasskeysRegisterOptions(input: ActionInput) {
  available();
  const label = requiredText(input.body.label, 80);
  await throttle('passkey-register:' + input.session.id);
  const options = await tx(async (db) => {
    await validSession(db, input);
    const u = await consumeMfa(db, input.session.id, input.body.code, input.body.password);
    if (!u.email_verified_at) throw httpError(403, 'Verify your email before enrolling a passkey');
    const existing = (await db.query('SELECT credential_id FROM passkeys WHERE user_id=$1', [u.id])).rows;
    if (existing.length >= 10) throw httpError(409, 'Maximum ten passkeys');
    const opts = await generateRegistrationOptions({
      rpName: 'Global Network Platform',
      rpID: config.rpID,
      userID: Buffer.from(u.id),
      userName: u.email,
      userDisplayName: u.name,
      timeout: 120000,
      attestationType: 'none',
      excludeCredentials: existing.map((k) => ({ id: k.credential_id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      supportedAlgorithmIDs: [-7, -257, -8],
    });
    await saveChallenge(db, input, 'register', opts, label);
    return opts;
  });
  return options;
}

export async function postAccountPasskeysRegisterVerify(input: ActionInput) {
  available();
  const c = await take(input, 'register');
  let result;
  try {
    result = await verifyRegistrationResponse({
      response: credential(input.body),
      expectedChallenge: c.challenge,
      ...settings,
      supportedAlgorithmIDs: [-7, -257, -8],
    });
  } catch {
    throw invalid();
  }
  if (!result.verified || !result.registrationInfo.userVerified) throw invalid();
  const info = result.registrationInfo,
    cred = info.credential;
  const s = await tx(async (db) => {
    const u = await validSession(db, input);
    const count = await one(db, 'SELECT count(*)::int n FROM passkeys WHERE user_id=$1', [u.id]);
    if (count.n >= 10) throw httpError(409, 'Maximum ten passkeys');
    await db.query(
      'INSERT INTO passkeys(user_id,credential_id,public_key,counter,label,device_type,backed_up) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        u.id,
        cred.id,
        Buffer.from(cred.publicKey),
        cred.counter,
        c.label,
        info.credentialDeviceType,
        info.credentialBackedUp,
      ]
    );
    await db.query('DELETE FROM sessions WHERE user_id=$1', [u.id]);
    await audit(db, u.id, 'auth.passkey_registered', u.id);
    await securityNotice(
      db,
      u,
      'Passkey added',
      'A passkey was added. Future sign-ins require it or account recovery. Previous sessions were revoked.'
    );
    return sessionFor(db, input, u.id, true, null, false, 'passkey');
  });
  return new SessionChange(s);
}

export async function postMfaPasskeyOptions(input: ActionInput) {
  incomplete(input);
  await throttle('passkey-login:' + input.session.id);
  const opts = await tx(async (db) => {
    await validSession(db, input);
    const keys = (await db.query('SELECT credential_id FROM passkeys WHERE user_id=$1', [input.session.id])).rows;
    if (!keys.length) throw invalid();
    const opts = await generateAuthenticationOptions({
      rpID: config.rpID,
      timeout: 120000,
      userVerification: 'required',
      allowCredentials: keys.map((k) => ({ id: k.credential_id })),
    });
    await saveChallenge(db, input, 'authenticate', opts);
    return opts;
  });
  return opts;
}

export async function postMfaPasskeyVerify(input: ActionInput) {
  incomplete(input);
  const c = await take(input, 'authenticate');
  const s = await tx(async (db) => {
    const u = await validSession(db, input);
    if (typeof input.body?.id !== 'string' || input.body.id.length > 2048) throw invalid();
    const k = await one(db, 'SELECT * FROM passkeys WHERE credential_id=$1 AND user_id=$2 FOR UPDATE', [
      input.body.id,
      u.id,
    ]);
    if (!k) throw invalid();
    if (
      input.body.response?.userHandle &&
      input.body.response.userHandle !== Buffer.from(u.id).toString('base64url')
    )
      throw invalid();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: credential(input.body),
        expectedChallenge: c.challenge,
        ...settings,
        credential: { id: k.credential_id, publicKey: new Uint8Array(k.public_key), counter: Number(k.counter) },
      });
    } catch {
      throw invalid();
    }
    if (
      !result.verified ||
      !result.authenticationInfo.userVerified ||
      result.authenticationInfo.credentialDeviceType !== k.device_type
    )
      throw invalid();
    await db.query('UPDATE passkeys SET counter=$2,last_used_at=now(),backed_up=$3 WHERE id=$1', [
      k.id,
      result.authenticationInfo.newCounter,
      result.authenticationInfo.credentialBackedUp,
    ]);
    await audit(db, u.id, 'auth.passkey_verified', k.id);
    return sessionFor(db, input, u.id, true, input.session.token_hash, false, 'passkey');
  });
  return new SessionChange(s);
}

export async function postAccountPasskeysByIdRemove(input: ActionInput) {
  const id = uuid(input.params.id);
  const s = await tx(async (db) => {
    await validSession(db, input);
    const u = await consumeMfa(db, input.session.id, input.body.code, input.body.password);
    if (!(await one(db, 'DELETE FROM passkeys WHERE id=$1 AND user_id=$2 RETURNING id', [id, u.id])))
      throw httpError(404, 'Passkey not found');
    await db.query('DELETE FROM sessions WHERE user_id=$1', [u.id]);
    await audit(db, u.id, 'auth.passkey_removed', id);
    await securityNotice(db, u, 'Passkey removed', 'A passkey was removed and previous sessions were revoked.');
    const remaining = await one(db, 'SELECT id FROM passkeys WHERE user_id=$1 LIMIT 1', [u.id]);
    return sessionFor(db, input, u.id, true, null, false, remaining ? 'passkey' : 'totp');
  });
  return new SessionChange(s);
}
