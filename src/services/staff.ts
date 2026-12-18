import type { ActionInput, PublicInput, Database } from '../contracts.js';
import { pool, one, tx, audit } from '../db.js';
import { consumeMfa } from './auth.js';
import { config } from '../config.js';
import { validateEmail, tokenHash } from './account-tokens.js';
import { enqueueMail } from '../mail.js';
import { hash, randomToken, passwordHash, requiredText, uuid, httpError } from '../security.js';
const actions = ['invite', 'role_change', 'suspend', 'reactivate'];
async function assignable(db: Database, id: string) {
  const r = await one(db, 'SELECT * FROM staff_roles WHERE id=$1 AND active AND assignable', [id]);
  if (!r) throw httpError(400, 'Role cannot be assigned online');
  return r;
}
async function targetStaff(db: Database, id: string, actor: string) {
  if (id === actor) throw httpError(403, 'Cannot change your own staff access');
  const u = await one(
    db,
    "SELECT u.id,u.status,a.active,r.assignable FROM users u JOIN staff_assignments a ON a.user_id=u.id JOIN staff_roles r ON r.id=a.role_id WHERE u.id=$1 AND u.role='admin' FOR UPDATE OF u,a",
    [id]
  );
  if (!u || !u.assignable) throw httpError(403, 'Owner access is managed offline');
  return u;
}
export async function getAdminStaff() {
  const staff = (
    await pool.query(
      "SELECT u.id,u.name,u.email,u.status,(u.mfa_secret IS NOT NULL) AS mfa_enabled,r.label AS role,r.id AS role_id,r.assignable,a.active FROM users u JOIN staff_assignments a ON a.user_id=u.id JOIN staff_roles r ON r.id=a.role_id WHERE u.role='admin' ORDER BY u.name"
    )
  ).rows;
  const roles = (
    await pool.query(
      'SELECT r.id,r.code,r.label,r.assignable,r.active,ARRAY(SELECT q.label FROM role_parents e JOIN staff_roles q ON q.id=e.parent WHERE e.child=r.id ORDER BY q.label) parents,ARRAY(SELECT p.label FROM effective_permissions rp JOIN staff_permissions p ON p.code=rp.permission WHERE rp.role_id=r.id ORDER BY p.label) AS permissions FROM staff_roles r ORDER BY r.label'
    )
  ).rows;
  const changes = (
    await pool.query(
      "SELECT c.*,r.label AS role_label,u.name AS target_name,m.name AS requester_name, a.name AS decider_name FROM staff_changes c LEFT JOIN staff_roles r ON r.id=c.role_id LEFT JOIN users u ON u.id=c.target_id JOIN users m ON m.id=c.requested_by LEFT JOIN users a ON a.id=c.decided_by ORDER BY (c.status='pending') DESC,c.created_at DESC LIMIT 300"
    )
  ).rows;
  return { staff, roles, changes };
}

export async function postAdminStaffChanges(input: ActionInput) {
  const b = input.body,
    action = b.action,
    reason = requiredText(b.reason, 1000);
  if (!actions.includes(action)) throw httpError(400, 'Invalid staff action');
  const roleId = ['invite', 'role_change'].includes(action) ? uuid(b.role_id) : null,
    email = action === 'invite' ? validateEmail(b.email) : null,
    name = action === 'invite' ? requiredText(b.name, 120) : null,
    target = action === 'invite' ? null : uuid(b.target_id);
  const c = await tx(async (db) => {
    await consumeMfa(db, input.session.id, b.code, b.password);
    if (roleId) await assignable(db, roleId);
    if (target) await targetStaff(db, target, input.session.id);
    if (email && (await one(db, 'SELECT id FROM users WHERE email=$1', [email])))
      throw httpError(409, 'Email already registered; no member can be promoted through an invitation');
    const c = await one(
      db,
      'INSERT INTO staff_changes(action,email,name,target_id,role_id,requested_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [action, email, name, target, roleId, input.session.id, reason]
    );
    await audit(db, input.session.id, 'staff.change_requested', c.id, { action });
    return c;
  });
  return c;
}

export async function postAdminStaffChangesByIdDecide(input: ActionInput) {
  const id = uuid(input.params.id),
    b = input.body,
    note = requiredText(b.note, 1000);
  if (!['approve', 'reject'].includes(b.decision)) throw httpError(400, 'Invalid decision');
  await tx(async (db) => {
    await consumeMfa(db, input.session.id, b.code, b.password);
    const c = await one(db, 'SELECT * FROM staff_changes WHERE id=$1 FOR UPDATE', [id]);
    if (!c || c.status !== 'pending') throw httpError(409, 'Change is not pending');
    if (c.requested_by === input.session.id) throw httpError(403, 'Independent administrator required');
    if (b.decision === 'approve') {
      if (c.role_id) await assignable(db, c.role_id);
      if (c.action === 'invite') {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [c.email]);
        if (
          (await one(db, 'SELECT id FROM users WHERE email=$1', [c.email])) ||
          (await one(db, 'SELECT id FROM staff_invites WHERE email=$1 AND used_at IS NULL AND expires_at>now()', [
            c.email,
          ]))
        )
          throw httpError(409, 'Email already registered or invited');
        const token = randomToken(),
          i = await one(
            db,
            "INSERT INTO staff_invites(change_id,email,name,role_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '48 hours') RETURNING id",
            [id, c.email, c.name, c.role_id, hash(token)]
          );
        await enqueueMail(db, {
          recipient: c.email,
          kind: 'staff_invite',
          inviteId: i.id,
          subject: 'Global Network staff invitation',
          body:
            'An approved staff invitation has been issued for your email. Accept within 48 hours: ' +
            config.origin +
            '/#staff-invite/' +
            token +
            '\n\nIf you were not expecting this, ignore the email.',
        });
      } else {
        await targetStaff(db, c.target_id, input.session.id);
        if (c.target_id === c.requested_by) throw httpError(403, 'Cannot change requester access');
        if (c.action === 'role_change')
          await db.query('UPDATE staff_assignments SET role_id=$2,assigned_at=now() WHERE user_id=$1', [
            c.target_id,
            c.role_id,
          ]);
        else {
          const active = c.action === 'reactivate';
          await db.query('UPDATE staff_assignments SET active=$2 WHERE user_id=$1', [c.target_id, active]);
          await db.query('UPDATE users SET status=$2 WHERE id=$1', [
            c.target_id,
            active ? 'verified' : 'suspended',
          ]);
        }
        await db.query('DELETE FROM sessions WHERE user_id=$1', [c.target_id]);
      }
    }
    await db.query(
      'UPDATE staff_changes SET status=$2,decided_by=$3,decision_note=$4,decided_at=now() WHERE id=$1',
      [id, b.decision === 'approve' ? 'approved' : 'rejected', input.session.id, note]
    );
    await audit(db, input.session.id, 'staff.change_' + b.decision, id, { action: c.action });
  });
  return { ok: true };
}

export async function postStaffInviteAccept(input: PublicInput) {
  const digest = tokenHash(input.body.token),
    password = input.body.password;
  if (typeof password !== 'string' || password.length < 16 || password.length > 128)
    throw httpError(400, 'Staff password must contain 16–128 characters');
  const p = await passwordHash(password);
  await tx(async (db) => {
    const hint = await one(db, 'SELECT email FROM staff_invites WHERE token_hash=$1', [digest]);
    if (!hint) throw httpError(400, 'Invalid or expired invitation');
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [hint.email]);
    const i = await one(
      db,
      'SELECT * FROM staff_invites WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE',
      [digest]
    );
    if (!i || !(await one(db, "SELECT id FROM staff_changes WHERE id=$1 AND status='approved'", [i.change_id])))
      throw httpError(400, 'Invalid or expired invitation');
    await assignable(db, i.role_id);
    const u = await one(
      db,
      "INSERT INTO users(email,name,password_hash,role,status,email_verified_at) VALUES($1,$2,$3,'admin','verified',now()) ON CONFLICT(email) DO NOTHING RETURNING id",
      [i.email, i.name, p]
    );
    if (!u) throw httpError(409, 'Email already registered');
    await db.query('INSERT INTO staff_assignments(user_id,role_id) VALUES($1,$2)', [u.id, i.role_id]);
    await db.query('UPDATE staff_invites SET used_at=now() WHERE id=$1', [i.id]);
    await audit(db, u.id, 'staff.invite_accepted', i.id);
  });
  return { ok: true };
}

export async function getAdminDelivery() {
  const rows = (
    await pool.query(
      'SELECT id,kind,status,attempts,created_at,next_attempt_at,sent_at,last_error FROM mail_outbox ORDER BY created_at DESC LIMIT 300'
    )
  ).rows;
  const counts = (await pool.query('SELECT status,count(*)::int AS count FROM mail_outbox GROUP BY status')).rows;
  return { counts, rows, workerConfigured: process.env.MAIL_ENABLED === 'true' };
}
