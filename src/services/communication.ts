import type { ActionInput } from '../contracts.js';
import { csvReport } from '../reporting.js';
import { pool, one, tx, audit, alert } from '../db.js';
import { hasPermission } from './auth.js';
import { publishNewsletter } from '../news-publisher.js';
import { httpError, requiredText, uuid } from '../security.js';
function canAdmin(input: ActionInput) {
  return hasPermission(input, 'support.manage');
}
export async function getThreads(input: ActionInput) {
  const params = canAdmin(input) ? [] : [input.session.id];
  return (
    await pool.query(
      `SELECT ${params.length ? 't.id,t.user_id,t.subject,t.status,t.created_at' : 't.*,(SELECT created_at FROM support_escalations se WHERE se.thread_id=t.id) AS escalated_at'},u.name AS member_name,p.label AS priority, (SELECT max(created_at) FROM messages WHERE thread_id=t.id) AS last_message FROM threads t JOIN users u ON u.id=t.user_id JOIN support_priorities p ON p.id=t.priority_id ${params.length ? 'WHERE t.user_id=$1' : ''} ORDER BY ${params.length ? 'last_message DESC NULLS LAST' : "CASE WHEN t.status='open' THEN 0 ELSE 1 END,t.response_due_at NULLS LAST,last_message DESC"} LIMIT 200`,
      params
    )
  ).rows;
}

export async function postThreads(input: ActionInput) {
  if (input.session.role !== 'member') throw httpError(403, 'Member action only');
  const subject = requiredText(input.body.subject, 160),
    body = requiredText(input.body.body, 4000);
  const result = await tx(async (db) => {
    const p = await one(
      db,
      'SELECT id,response_hours FROM support_priorities WHERE active ORDER BY sort_order,id LIMIT 1'
    );
    if (!p) throw httpError(409, 'No support priority configured');
    const t = await one(
      db,
      "INSERT INTO threads(user_id,subject,priority_id,response_due_at) VALUES($1,$2,$3,now()+$4::int*interval '1 hour') RETURNING id",
      [input.session.id, subject, p.id, p.response_hours]
    );
    await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)', [
      t.id,
      input.session.id,
      body,
    ]);
    await audit(db, input.session.id, 'thread.created', t.id);
    return t;
  });
  return result;
}

export async function getThreadsById(input: ActionInput) {
  const id = uuid(input.params.id),
    t = await one(pool, 'SELECT * FROM threads WHERE id=$1', [id]);
  if (!t || (!canAdmin(input) && t.user_id !== input.session.id)) throw httpError(404, 'Conversation not found');
  const thread = canAdmin(input)
    ? t
    : { id: t.id, subject: t.subject, status: t.status, created_at: t.created_at };
  return {
    thread,
    ...(canAdmin(input)
      ? {
          notes: (
            await pool.query(
              'SELECT n.id,n.body,n.created_at,u.name FROM support_notes n JOIN users u ON u.id=n.author_id WHERE n.thread_id=$1 ORDER BY n.created_at LIMIT 200',
              [id]
            )
          ).rows,
        }
      : {}),
    messages: (
      await pool.query(
        'SELECT m.id,m.body,m.created_at,u.name,u.role FROM messages m JOIN users u ON u.id=m.sender_id WHERE thread_id=$1 ORDER BY m.created_at,m.id LIMIT 500',
        [id]
      )
    ).rows,
  };
}

export async function postThreadsByIdMessages(input: ActionInput) {
  const id = uuid(input.params.id),
    body = requiredText(input.body.body, 4000);
  await tx(async (db) => {
    const t = await one(db, 'SELECT * FROM threads WHERE id=$1 FOR UPDATE', [id]);
    if (!t || (!canAdmin(input) && t.user_id !== input.session.id)) throw httpError(404, 'Conversation not found');
    if (t.status !== 'open') throw httpError(409, 'Conversation closed');
    await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)', [
      id,
      input.session.id,
      body,
    ]);
    if (canAdmin(input)) {
      await db.query('UPDATE threads SET first_response_at=COALESCE(first_response_at,now()) WHERE id=$1', [id]);
      await alert(db, t.user_id, 'New support reply', t.subject, 'message');
    }
    await audit(db, input.session.id, 'thread.reply', id);
  });
  return { ok: true };
}

export async function postAdminThreadsByIdStatus(input: ActionInput) {
  const id = uuid(input.params.id),
    status = input.body.status;
  if (!['open', 'closed'].includes(status)) throw httpError(400, 'Invalid status');
  await tx(async (db) => {
    const t = await one(db, 'UPDATE threads SET status=$2 WHERE id=$1 RETURNING user_id', [id, status]);
    if (!t) throw httpError(404, 'Conversation not found');
    await audit(db, input.session.id, 'thread.status', id, { status });
    await alert(db, t.user_id, 'Support conversation updated', 'Conversation ' + status + '.', 'message');
  });
  return { ok: true };
}

export async function getAdminSupportConfig() {
  const [priorities, staff] = await Promise.all([
    pool.query('SELECT * FROM support_priorities ORDER BY sort_order,id'),
    pool.query(
      `SELECT u.id,u.name FROM users u JOIN staff_assignments a ON a.user_id=u.id AND a.active JOIN staff_roles r ON r.id=a.role_id AND r.active JOIN effective_permissions p ON p.role_id=r.id AND p.permission='support.manage' WHERE u.status<>'suspended' ORDER BY u.name`
    ),
  ]);
  return { priorities: priorities.rows, staff: staff.rows };
}

export async function postAdminSupportPriorities(input: ActionInput) {
  const label = requiredText(input.body.label, 80),
    hours = input.body.response_hours,
    sort = input.body.sort_order,
    active = input.body.active,
    id = input.body.id ? uuid(input.body.id) : null;
  if (
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 720 ||
    !Number.isInteger(sort) ||
    sort < 0 ||
    sort > 10000 ||
    typeof active !== 'boolean'
  )
    throw httpError(400, 'Invalid priority settings');
  const result = await tx(async (db) => {
    await db.query('SELECT id FROM support_priorities ORDER BY id FOR UPDATE');
    const r = id
      ? await one(
          db,
          'UPDATE support_priorities SET label=$2,response_hours=$3,sort_order=$4,active=$5 WHERE id=$1 RETURNING id',
          [id, label, hours, sort, active]
        )
      : await one(
          db,
          'INSERT INTO support_priorities(label,response_hours,sort_order,active) VALUES($1,$2,$3,$4) RETURNING id',
          [label, hours, sort, active]
        );
    if (!r) throw httpError(404, 'Priority missing');
    if (!(await one(db, 'SELECT id FROM support_priorities WHERE active LIMIT 1')))
      throw httpError(409, 'At least one priority must remain active');
    await audit(db, input.session.id, 'support.priority.saved', r.id);
    return r;
  });
  return result;
}

export async function postAdminThreadsByIdAssign(input: ActionInput) {
  const id = uuid(input.params.id),
    priority = uuid(input.body.priority_id),
    assigned = input.body.assigned_to ? uuid(input.body.assigned_to) : null;
  await tx(async (db) => {
    const p = await one(db, 'SELECT id,response_hours FROM support_priorities WHERE id=$1 AND active', [priority]);
    if (!p) throw httpError(400, 'Inactive priority');
    if (
      assigned &&
      !(await one(
        db,
        `SELECT u.id FROM users u JOIN staff_assignments a ON a.user_id=u.id AND a.active JOIN staff_roles r ON r.id=a.role_id AND r.active JOIN effective_permissions p ON p.role_id=r.id AND p.permission='support.manage' WHERE u.id=$1 AND u.status<>'suspended'`,
        [assigned]
      ))
    )
      throw httpError(400, 'Invalid support assignee');
    const t = await one(
      db,
      "UPDATE threads SET priority_id=$2,assigned_to=$3,response_due_at=created_at+$4::int*interval '1 hour' WHERE id=$1 RETURNING id",
      [id, priority, assigned, p.response_hours]
    );
    if (!t) throw httpError(404, 'Conversation not found');
    await audit(db, input.session.id, 'support.assigned', id, { priority, assigned });
  });
  return { ok: true };
}

export async function postAdminThreadsByIdNotes(input: ActionInput) {
  const id = uuid(input.params.id),
    body = requiredText(input.body.body, 4000);
  await tx(async (db) => {
    if (!(await one(db, 'SELECT id FROM threads WHERE id=$1', [id]))) throw httpError(404, 'Conversation missing');
    await db.query('INSERT INTO support_notes(thread_id,author_id,body) VALUES($1,$2,$3)', [
      id,
      input.session.id,
      body,
    ]);
    await audit(db, input.session.id, 'support.note', id);
  });
  return { ok: true };
}

export async function getNews() {
  return (
    await pool.query(
      'SELECT id,title,body,published_at FROM newsletters WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 100'
    )
  ).rows;
}

export async function getAdminNews() {
  return (await pool.query('SELECT * FROM newsletters ORDER BY created_at DESC LIMIT 100')).rows;
}

export async function postAdminNews(input: ActionInput) {
  const title = requiredText(input.body.title, 160),
    body = requiredText(input.body.body, 20000),
    id = input.body.id ? uuid(input.body.id) : null;
  const n = await tx(async (db) => {
    const n = id
      ? await one(
          db,
          'UPDATE newsletters SET title=$2,body=$3 WHERE id=$1 AND published_at IS NULL AND scheduled_at IS NULL RETURNING id',
          [id, title, body]
        )
      : await one(db, 'INSERT INTO newsletters(title,body,author_id) VALUES($1,$2,$3) RETURNING id', [
          title,
          body,
          input.session.id,
        ]);
    if (!n) throw httpError(409, 'Only drafts can be edited');
    await audit(db, input.session.id, 'newsletter.saved', n.id);
    return n;
  });
  return n;
}

export async function postAdminNewsByIdSchedule(input: ActionInput) {
  const id = uuid(input.params.id),
    value = input.body.scheduled_at;
  const date = value === null ? null : new Date(value);
  if (
    date !== null &&
    (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(+date) ||
      +date <= Date.now() ||
      +date > Date.now() + 366 * 86400000)
  )
    throw httpError(400, 'Select a future UTC date within one year');
  await tx(async (db) => {
    if (
      !(await one(db, 'UPDATE newsletters SET scheduled_at=$2 WHERE id=$1 AND published_at IS NULL RETURNING id', [
        id,
        date,
      ]))
    )
      throw httpError(409, 'Only drafts may be scheduled');
    await audit(db, input.session.id, 'newsletter.schedule', id, { scheduled_at: date });
  });
  return { ok: true };
}

export async function postAdminNewsByIdPublish(input: ActionInput) {
  const id = uuid(input.params.id);
  await tx(async (db) => {
    if (!(await publishNewsletter(db, id, input.session.id))) throw httpError(409, 'Already published or missing');
  });
  return { ok: true };
}

export async function getAlerts(input: ActionInput) {
  return (
    await pool.query('SELECT * FROM alerts WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200', [
      input.session.id,
    ])
  ).rows;
}

export async function postAlertsRead(input: ActionInput) {
  await pool.query(
    'UPDATE alerts SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid IS NULL OR id=$2)',
    [input.session.id, input.body.id ? uuid(input.body.id) : null]
  );
  return { ok: true };
}

export async function getAdminAudit(input: ActionInput) {
  const before = input.query.before === undefined ? null : input.query.before;
  if (
    before !== null &&
    (typeof before !== 'string' || !/^\d{1,19}$/.test(before) || BigInt(before) > 9223372036854775807n)
  )
    throw httpError(400, 'Invalid audit cursor');
  const rows = (
    await pool.query(
      'SELECT a.id,a.action,a.target_id,a.details,a.created_at,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::bigint IS NULL OR a.id<$1) ORDER BY a.id DESC LIMIT 250',
      [before]
    )
  ).rows;
  if (input.query.format === 'csv')
    return csvReport(
      'audit-activity',
      ['id', 'action', 'target', 'actor', 'created_utc', 'details'],
      rows.map((r) => [r.id, r.action, r.target_id, r.name, r.created_at.toISOString(), JSON.stringify(r.details)])
    );
  return rows;
}
