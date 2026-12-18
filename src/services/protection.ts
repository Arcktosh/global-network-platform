import type { ActionInput, Database, Row } from '../contracts.js';
import { pool, tx, one, audit, alert } from '../db.js';
import { consumeMfa, requireLiveSession } from './auth.js';
import { fresh } from './assurance.js';
import { securityNotice } from '../mail.js';
import { uuid, httpError } from '../security.js';
import { pageOffset } from './membership.js';

// Only expose event types belonging to the viewer. Audit details and targets stay private.
const actions = [
  'auth.password',
  'auth.mfa',
  'auth.passkey_verified',
  'auth.mfa_enabled',
  'auth.mfa_recovered',
  'auth.mfa_recovery_started',
  'auth.recovery_codes_rotated',
  'auth.sessions_revoked',
  'account.password_changed',
  'account.password_reset',
  'auth.passkey_registered',
  'auth.passkey_removed',
  'account.email_verified',
  'protection.frozen',
  'protection.requested',
  'protection.withdrawn',
  'push.enabled',
  'push.disabled',
];
const permission = 'members.suspend';
const active = ` FROM member_freezes f LEFT JOIN release_requests r ON r.freeze_id=f.id
 AND r.decision IS NULL AND r.expires_at>clock_timestamp() WHERE f.released_at IS NULL`;
const changed = () => httpError(409, 'Freeze or release request changed. Refresh and review again.');
async function lockMember(db: Database, id: string) {
  const user = await one(
    db,
    "SELECT * FROM users WHERE id=$1 AND role='member' AND status<>'suspended' FOR UPDATE",
    [id]
  );
  if (!user || !user.mfa_secret || user.mfa_recovery_required)
    throw httpError(403, 'Active member with an authenticator required');
  return user;
}
async function notify(db: Database, user: Row, title: string, body: string) {
  await alert(db, user.id, title, body, 'funds');
  await securityNotice(db, user, title, body);
}
export async function getAccountProtection(input: ActionInput) {
  const id = input.session.id;
  const events = await pool.query(
    `SELECT action,created_at FROM audit_log WHERE actor_id=$1 AND action=ANY($2)
   ORDER BY created_at DESC,id DESC LIMIT 30`,
    [id, actions]
  );
  const freeze = await one(
    pool,
    'SELECT f.id,f.created_at,r.id AS request,r.expires_at' + active + ' AND f.member_id=$1',
    [id]
  );
  return { events: events.rows, freeze: freeze || null };
}

export async function postAccountFreeze(input: ActionInput) {
  if (input.body.stop_plans !== true) throw httpError(400, 'Confirm stopping scheduled payments');
  const id = input.session.id;
  return await tx(async (db) => {
    const user = await lockMember(db, id);
    await requireLiveSession(db, input);
    const current = await one(db, 'SELECT id FROM member_freezes WHERE member_id=$1 AND released_at IS NULL', [
      id,
    ]);
    if (current) return current;
    const freeze = await one(db, 'INSERT INTO member_freezes(member_id) VALUES($1) RETURNING id', [id]);
    const plans = await db.query(
      "UPDATE transfer_plans SET state='stopped' WHERE owner_id=$1 AND state='active'",
      [id]
    );
    await db.query(
      "UPDATE payment_proposals p SET state='declined' FROM account_shares s WHERE s.id=p.share_id AND s.owner_id=$1 AND p.state='pending'",
      [id]
    );
    await db.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [id, input.session.token_hash]);
    await db.query('DELETE FROM push_devices WHERE member_id=$1', [id]);
    await audit(db, id, 'protection.frozen', freeze.id, { plans_stopped: plans.rowCount });
    await notify(
      db,
      user,
      'Spending frozen',
      'New spending is blocked. Active plans stopped, other sessions ended and push registrations were removed. Contact support if this was unexpected.'
    );
    return freeze;
  });
}

export async function postAccountFreezeByIdRequest(input: ActionInput) {
  const id = input.session.id,
    freeze = uuid(input.params.id);
  return await tx(async (db) => {
    const user = await lockMember(db, id);
    await requireLiveSession(db, input);
    if (
      !(await one(db, 'SELECT id FROM member_freezes WHERE id=$1 AND member_id=$2 AND released_at IS NULL', [
        freeze,
        id,
      ]))
    )
      throw changed();
    await consumeMfa(db, id, input.body.code, input.body.password);
    await db.query(
      "UPDATE release_requests SET decision='expired' WHERE freeze_id=$1 AND decision IS NULL AND expires_at<=clock_timestamp()",
      [freeze]
    );
    const request = await one(db, 'INSERT INTO release_requests(freeze_id) VALUES($1) RETURNING id,expires_at', [
      freeze,
    ]);
    await audit(db, id, 'protection.requested', request.id);
    await notify(
      db,
      user,
      'Release requested',
      'Spending remains frozen pending staff review. Withdraw the request in Account protection if this was unexpected.'
    );
    return request;
  });
}

export async function postAccountReleaseByIdWithdraw(input: ActionInput) {
  const id = input.session.id,
    request = uuid(input.params.id);
  await tx(async (db) => {
    const user = await lockMember(db, id);
    await requireLiveSession(db, input);
    if (
      !(await one(
        db,
        `UPDATE release_requests r SET decision='withdrawn' FROM member_freezes f
    WHERE r.id=$1 AND f.id=r.freeze_id AND f.member_id=$2 AND f.released_at IS NULL AND r.decision IS NULL RETURNING r.id`,
        [request, id]
      ))
    )
      throw changed();
    await audit(db, id, 'protection.withdrawn', request);
    await notify(db, user, 'Release withdrawn', 'Spending remains frozen.');
  });
  return { ok: true };
}

export async function getAdminFreezes(input: ActionInput) {
  return (
    await pool.query(
      `SELECT f.created_at,u.name,u.member_no,r.id AS request,r.expires_at
   FROM member_freezes f JOIN users u ON u.id=f.member_id LEFT JOIN release_requests r ON r.freeze_id=f.id
   AND r.decision IS NULL AND r.expires_at>clock_timestamp() WHERE f.released_at IS NULL
   ORDER BY r.expires_at NULLS LAST,f.created_at,f.id LIMIT 40 OFFSET $1`,
      [pageOffset(input)]
    )
  ).rows;
}

export async function postAdminReleaseById(input: ActionInput) {
  const request = uuid(input.params.id),
    decision = input.body.decision;
  if (
    !['approved', 'denied'].includes(decision) ||
    (decision === 'approved' && input.body.identity_checked !== true)
  )
    throw httpError(400, 'Verify member identity independently before approval');
  await tx(async (db) => {
    const actor = await fresh(db, input, permission);
    await requireLiveSession(db, input);
    const hint = await one(db, 'SELECT f.member_id' + active + ' AND r.id=$1', [request]);
    if (!hint || hint.member_id === actor) throw changed();
    const user = await lockMember(db, hint.member_id);
    if (
      !(await one(
        db,
        `UPDATE release_requests SET decision=$2,reviewer=$3 WHERE id=$1 AND decision IS NULL
    AND expires_at>clock_timestamp() RETURNING id`,
        [request, decision, actor]
      ))
    )
      throw changed();
    await audit(db, actor, 'protection.' + decision, request, {
      member: user.id,
      identity_checked: decision === 'approved',
    });
    await notify(
      db,
      user,
      decision === 'approved' ? 'Member freeze lifted' : 'Release denied',
      decision === 'approved'
        ? 'All other restrictions remain in effect. Stopped plans will not restart.'
        : 'Your spending freeze remains active. Contact support for assistance.'
    );
  });
  return { ok: true };
}
