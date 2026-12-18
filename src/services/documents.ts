import type { ActionInput, Database } from '../contracts.js';
import { Content } from '../results.js';
import { searchParams } from './membership.js';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool, tx, one, audit, alert } from '../db.js';
import { hasPermission } from './auth.js';
import { hash, seal, unseal, requiredText, uuid, httpError } from '../security.js';
export function detectMime(b: Buffer) {
  if (b.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg';
  return null;
}
const mimeExtensions = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' };
async function scan(buffer: Buffer) {
  if (config.demo) return 'demo';
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: config.clamdHost, port: config.clamdPort });
    let output = '',
      done = false;
    const end = (status: string) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      socket.destroy();
      resolve(status);
    };
    const deadline = setTimeout(() => end('quarantined'), 12000);
    socket.setTimeout(15000, () => end('quarantined'));
    socket.on('error', () => end('quarantined'));
    socket.on('close', () => end('quarantined'));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let i = 0; i < buffer.length; i += 65536) {
        const chunk = buffer.subarray(i, i + 65536),
          size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (b) => {
      output += b.toString();
      if (output.length > 4096) return end('quarantined');
      if (output.includes('\0') || output.includes('\n'))
        end(/: OK[\0\n]/.test(output) ? 'clean' : / FOUND[\0\n]/.test(output) ? 'infected' : 'quarantined');
    });
  });
}
const reqsQuery = `SELECT r.*,l.expires_at,t.id AS ticket_id,t.status,t.reason_snapshot,t.note,u.id AS upload_id,u.filename,u.scan_status,u.payload_purged_at,u.created_at AS submitted_at,COALESCE((SELECT stage<>'current' FROM member_review_schedule WHERE user_id=$1),true) OR NOT member_compliance_ready($1) OR COALESCE(l.warn_at<=now(),false) AS renewal_allowed FROM verification_requirements r LEFT JOIN document_deadlines l ON l.user_id=$1 AND l.requirement_id=r.id LEFT JOIN LATERAL (SELECT * FROM uploads WHERE requirement_id=r.id AND user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1) u ON true LEFT JOIN tickets t ON t.upload_id=u.id WHERE r.active ORDER BY r.sort_order,r.title`;
export async function verifiedRequirements(db: Database, id: string) {
  const row = await one(
    db,
    `SELECT current_documents($1) AND NOT EXISTS(SELECT 1 FROM verification_requirements r WHERE r.active AND r.required AND NOT EXISTS (SELECT 1 FROM uploads u JOIN tickets t ON t.upload_id=u.id WHERE u.user_id=$1 AND u.requirement_id=r.id AND t.status='approved' AND u.scan_status='clean')) AS ok`,
    [id]
  );
  return row.ok;
}
export async function getDocuments(input: ActionInput) {
  return (await pool.query(reqsQuery, [input.session.id])).rows;
}

export async function getDocumentsHistory(input: ActionInput) {
  return (
    await pool.query(
      `SELECT u.id,u.filename,u.created_at,r.title,t.status,t.id AS ticket_id,t.reason_snapshot,t.note,u.scan_status,u.payload_purged_at FROM uploads u JOIN verification_requirements r ON r.id=u.requirement_id JOIN tickets t ON t.upload_id=u.id WHERE u.user_id=$1 ORDER BY u.created_at DESC LIMIT 200`,
      [input.session.id]
    )
  ).rows;
}

export async function postDocumentsByRequirement(input: ActionInput) {
  const requirement = uuid(input.params.requirement),
    file = input.file;
  if (!file) throw httpError(400, 'Choose a file');
  const mime = detectMime(file.buffer);
  if (!mime) throw httpError(400, 'Unsupported file contents');
  const rule = await one(pool, 'SELECT * FROM verification_requirements WHERE id=$1 AND active', [requirement]);
  if (!rule || !rule.allowed_mimes.includes(mime) || file.size > rule.max_bytes)
    throw httpError(400, 'File does not meet this requirement');
  const status = await scan(file.buffer);
  if (status === 'infected') throw httpError(400, 'File failed malware screening');
  const id = randomUUID(),
    filename = 'document-' + id.slice(0, 8) + mimeExtensions[mime];
  const ticket = await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [input.session.id]);
    await db.query('SELECT pg_advisory_xact_lock_shared(702001)');
    const latest = await one(
      db,
      'SELECT t.status FROM tickets t JOIN uploads u ON u.id=t.upload_id WHERE u.user_id=$1 AND u.requirement_id=$2 ORDER BY u.created_at DESC LIMIT 1',
      [input.session.id, requirement]
    );
    if (latest?.status === 'pending') throw httpError(409, 'A document for this requirement is already pending');
    if (
      latest?.status === 'approved' &&
      !(
        await one(
          db,
          "SELECT (stage<>'current' OR NOT member_compliance_ready($1) OR EXISTS(SELECT FROM document_deadlines WHERE user_id=$1 AND requirement_id=$2 AND warn_at<=now())) AS allowed FROM member_review_schedule WHERE user_id=$1",
          [input.session.id, requirement]
        )
      )?.allowed
    )
      throw httpError(409, 'Approved document may be renewed during verification or reassessment');
    const r = await one(db, 'SELECT * FROM verification_requirements WHERE id=$1 AND active FOR SHARE', [
      requirement,
    ]);
    if (!r || !r.allowed_mimes.includes(mime) || file.size > r.max_bytes)
      throw httpError(400, 'Requirement changed; refresh and retry');
    await db.query(
      'INSERT INTO uploads(id,user_id,requirement_id,filename,mime,byte_size,sha256,encrypted_data,scan_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        id,
        input.session.id,
        requirement,
        filename,
        mime,
        file.size,
        hash(file.buffer),
        seal(file.buffer, 'upload:' + id),
        status,
      ]
    );
    const t = await one(db, 'INSERT INTO tickets(upload_id) VALUES($1) RETURNING id', [id]);
    await audit(db, input.session.id, 'document.upload', id, { ticket: t.id, scan: status });
    await alert(
      db,
      input.session.id,
      'Document received',
      'Your upload has been submitted for review.',
      'document'
    );
    return t.id;
  });
  return { ticket, status };
}

export async function getDocumentsFileById(input: ActionInput) {
  const id = uuid(input.params.id),
    u = await one(pool, 'SELECT * FROM uploads WHERE id=$1', [id]);
  const isAdmin = hasPermission(input, 'tickets.review');
  if (!u || (!isAdmin && u.user_id !== input.session.id)) throw httpError(404, 'File not found');
  if (u.payload_purged_at || !u.encrypted_data)
    throw httpError(410, 'Document payload has been removed under the retention process');
  if (u.scan_status !== 'clean' && !(config.demo && u.scan_status === 'demo'))
    throw httpError(423, 'File is quarantined');
  const data = unseal(u.encrypted_data, 'upload:' + id);
  await audit(pool, input.session.id, 'document.download', id);
  return new Content('application/octet-stream', data, u.filename);
}

export async function getAdminTickets(input: ActionInput) {
  return (
    await pool.query(
      `SELECT t.*,u.id AS upload_id,u.user_id,u.filename,u.scan_status,u.payload_purged_at,u.byte_size,r.title,m.name,m.email,m.member_no FROM tickets t JOIN uploads u ON u.id=t.upload_id JOIN verification_requirements r ON r.id=u.requirement_id JOIN users m ON m.id=u.user_id WHERE strpos(lower(concat_ws(' ',m.name,m.email,m.member_no,t.id,t.status,r.title)),lower($1))>0 ORDER BY (t.status='pending') DESC,t.created_at DESC,t.id LIMIT 100 OFFSET $2`,
      searchParams(input)
    )
  ).rows;
}

export async function postAdminTicketsByIdRescan(input: ActionInput) {
  const id = uuid(input.params.id);
  const status = await tx(async (db) => {
    const hint = await one(
      db,
      'SELECT u.user_id FROM uploads u JOIN tickets t ON t.upload_id=u.id WHERE t.id=$1',
      [id]
    );
    if (!hint) throw httpError(404, 'Ticket not found');
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [hint.user_id]);
    const u = await one(
      db,
      `SELECT u.* FROM uploads u JOIN tickets t ON t.upload_id=u.id WHERE t.id=$1 AND t.status='pending' FOR UPDATE OF t`,
      [id]
    );
    if (!u || !u.encrypted_data) throw httpError(404, 'Pending ticket not found');
    if (u.scan_status !== 'quarantined')
      throw httpError(409, 'Only quarantined pending documents can be rescanned');
    // Keep the member/ticket locked across bounded scanning so approval cannot race a rescan.
    const data = unseal(u.encrypted_data, 'upload:' + u.id);
    let result;
    try {
      result = await scan(data);
    } finally {
      data.fill(0);
    }
    await db.query('UPDATE uploads SET scan_status=$2 WHERE id=$1', [
      u.id,
      result === 'infected' ? 'quarantined' : result,
    ]);
    await audit(db, input.session.id, 'document.rescan', u.id, { status: result });
    return result;
  });
  return { status };
}

export async function postAdminTicketsByIdReview(input: ActionInput) {
  const id = uuid(input.params.id),
    decision = input.body.decision,
    note = requiredText(input.body.note || '', 2000, 0);
  if (!['approved', 'denied'].includes(decision)) throw httpError(400, 'Invalid decision');
  await tx(async (db) => {
    const hint = await one(
      db,
      'SELECT u.user_id FROM tickets t JOIN uploads u ON u.id=t.upload_id WHERE t.id=$1',
      [id]
    );
    if (!hint) throw httpError(404, 'Ticket not found');
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [hint.user_id]);
    const t = await one(
      db,
      `SELECT t.*,u.user_id,u.scan_status FROM tickets t JOIN uploads u ON u.id=t.upload_id WHERE t.id=$1 FOR UPDATE OF t`,
      [id]
    );
    if (!t || t.status !== 'pending') throw httpError(409, 'Ticket is not pending');
    if (t.user_id === input.session.id) throw httpError(403, 'Cannot review your own upload');
    if (decision === 'approved' && t.scan_status !== 'clean' && !(config.demo && t.scan_status === 'demo'))
      throw httpError(423, 'Malware screening must pass');
    const reason =
      decision === 'denied'
        ? await one(db, 'SELECT id,label FROM rejection_reasons WHERE id=$1 AND active FOR SHARE', [
            uuid(input.body.reason_id),
          ])
        : null;
    if (decision === 'denied' && !reason) throw httpError(400, 'Select an active rejection reason');
    await db.query(
      'UPDATE tickets SET status=$2,reason_id=$3,reason_snapshot=$4,note=$5,reviewed_by=$6,reviewed_at=now() WHERE id=$1',
      [id, decision, reason?.id || null, reason?.label || null, note, input.session.id]
    );
    await alert(
      db,
      t.user_id,
      'Document ' + decision,
      decision === 'denied' ? reason!.label + (note ? ' — ' + note : '') : 'Your document was approved.',
      'document'
    );
    await audit(db, input.session.id, 'ticket.' + decision, id, { reason: reason?.id });
  });
  return { ok: true };
}

export async function getAdminRequirements() {
  return (await pool.query('SELECT * FROM verification_requirements ORDER BY sort_order,title')).rows;
}

export async function postAdminRequirements(input: ActionInput) {
  const { id, title, description, allowed_mimes, max_bytes, required, active, sort_order } = input.body;
  if (
    !Array.isArray(allowed_mimes) ||
    !allowed_mimes.length ||
    allowed_mimes.some((x) => typeof x !== 'string' || !Object.hasOwn(mimeExtensions, x)) ||
    !Number.isInteger(max_bytes) ||
    max_bytes < 1 ||
    max_bytes > 10485760 ||
    typeof required !== 'boolean' ||
    typeof active !== 'boolean' ||
    !Number.isInteger(sort_order)
  )
    throw httpError(400, 'Invalid requirement settings');
  const days = input.body.valid_days ?? null;
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650))
    throw httpError(400, 'Invalid validity period');
  const args = [
    requiredText(title, 150),
    requiredText(description || '', 2000, 0),
    [...new Set(allowed_mimes)],
    max_bytes,
    required,
    active,
    sort_order,
    days,
  ];
  const r = await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(702001)');
    const r = id
      ? await one(
          db,
          'UPDATE verification_requirements SET title=$1,description=$2,allowed_mimes=$3,max_bytes=$4,required=$5,active=$6,sort_order=$7,valid_days=$8 WHERE id=$9 RETURNING id',
          [...args, uuid(id)]
        )
      : await one(
          db,
          'INSERT INTO verification_requirements(title,description,allowed_mimes,max_bytes,required,active,sort_order,valid_days) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
          args
        );
    if (!r) throw httpError(404, 'Requirement not found');
    await audit(db, input.session.id, 'requirement.saved', r.id);
    return r;
  });
  return r;
}

export async function getAdminReasons() {
  return (await pool.query('SELECT * FROM rejection_reasons ORDER BY label')).rows;
}

export async function postAdminReasons(input: ActionInput) {
  const { id, label, active } = input.body;
  if (typeof active !== 'boolean') throw httpError(400, 'Invalid status');
  const r = await tx(async (db) => {
    const r = id
      ? await one(db, 'UPDATE rejection_reasons SET label=$1,active=$2 WHERE id=$3 RETURNING id', [
          requiredText(label, 180),
          active,
          uuid(id),
        ])
      : await one(db, 'INSERT INTO rejection_reasons(label,active) VALUES($1,$2) RETURNING id', [
          requiredText(label, 180),
          active,
        ]);
    if (!r) throw httpError(404, 'Reason not found');
    await audit(db, input.session.id, 'reason.saved', r.id);
    return r;
  });
  return r;
}

export async function getAdminMembers(input: ActionInput) {
  return (
    await pool.query(
      "SELECT id,member_no,name,email,phone,country,status,created_at,(email_verified_at IS NOT NULL) AS email_verified,(mfa_secret IS NOT NULL) AS mfa_enabled FROM users WHERE role='member' AND strpos(lower(concat_ws(' ',member_no,name,email,status,country)),lower($1))>0 ORDER BY created_at DESC,id LIMIT 100 OFFSET $2",
      searchParams(input)
    )
  ).rows;
}

export async function postAdminMembersByIdStatus(input: ActionInput) {
  const id = uuid(input.params.id),
    status = input.body.status;
  if (!['verified', 'pending', 'suspended'].includes(status)) throw httpError(400, 'Invalid status');
  await tx(async (db) => {
    const u = await one(db, "SELECT * FROM users WHERE id=$1 AND role='member' FOR UPDATE", [id]);
    if (!u) throw httpError(404, 'Member not found');
    if (status === 'verified')
      throw httpError(409, 'Verification requires a separate compliance reviewer and approver');
    await db.query('UPDATE users SET status=$2 WHERE id=$1', [id, status]);
    if (status === 'suspended') await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await alert(db, id, 'Account status updated', 'Your account is now ' + status + '.', 'account');
    await audit(db, input.session.id, 'member.status', id, { from: u.status, to: status });
  });
  return { ok: true };
}
