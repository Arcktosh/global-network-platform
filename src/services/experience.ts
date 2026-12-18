import type { ActionInput, PublicInput } from '../contracts.js';
import { Content } from '../results.js';
import { PNG } from 'pngjs';
import { randomUUID } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import { requireLiveSession } from './auth.js';
import { pool, tx, one, audit } from '../db.js';
import { csvReport } from '../reporting.js';
import { pageOffset } from './membership.js';
import { uuid, hash, seal, unseal, requiredText, positiveUnits, httpError } from '../security.js';

function check(ok: unknown, msg = 'Invalid settings'): asserts ok {
  if (!ok) throw httpError(400, msg);
}
const vapid = () => ({
  publicKey: process.env.PUSH_PUBLIC_KEY,
  privateKey: process.env.PUSH_PRIVATE_KEY,
  subject: process.env.PUSH_CONTACT,
});
const providers = () =>
  new Set(
    (process.env.PUSH_ORIGINS || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  );
function pushKey() {
  const v = vapid();
  return v.publicKey && v.privateKey && v.subject && providers().size ? v.publicKey : null;
}
export function pushDetails(sub: import('web-push').PushSubscription) {
  let url;
  try {
    url = new URL(sub.endpoint);
  } catch {
    throw httpError(400, 'Invalid endpoint');
  }
  check(
    pushKey() &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      providers().has(url.origin),
    'Push provider unavailable'
  );
  check(typeof sub.keys?.auth === 'string' && typeof sub.keys?.p256dh === 'string' && sub.endpoint.length <= 4096);
  try {
    return generateRequestDetails({ endpoint: url.href, keys: sub.keys }, 'update', {
      TTL: 300,
      vapidDetails: vapid() as Required<import('web-push').VapidKeys> & { subject: string },
    });
  } catch {
    throw httpError(400, 'Invalid subscription or push configuration');
  }
}
export async function deliverPush(
  send: (
    url: string,
    options: {
      method: 'POST';
      headers: Record<string, string>;
      body: Buffer;
      redirect: 'error';
      signal: AbortSignal;
    }
  ) => Promise<Pick<Response, 'status'> & Partial<Pick<Response, 'body'>>> = (url, options) =>
    fetch(url, { ...options, body: new Uint8Array(options.body) })
) {
  if (!pushKey()) return 0;
  // A short lease lets the worker recover without holding a transaction across network I/O.
  // Keep the last selected alert's microseconds intact across the driver boundary.
  const jobs =
    await pool.query(`WITH due AS (SELECT p.id,a.cutoff FROM push_devices p JOIN users u ON u.id=p.member_id
  CROSS JOIN LATERAL (SELECT created_at::text cutoff FROM alerts WHERE user_id=p.member_id
   AND read_at IS NULL AND created_at>coalesce(p.last_sent,p.created_at) ORDER BY created_at DESC LIMIT 1) a
  WHERE p.available_at<=now() AND u.status<>'suspended'
  ORDER BY p.available_at LIMIT 20 FOR UPDATE OF p SKIP LOCKED)
  UPDATE push_devices p SET available_at=now()+interval '5 minutes' FROM due WHERE p.id=due.id
  RETURNING p.id,p.data,due.cutoff`);
  for (const job of jobs.rows) {
    let status = 0;
    try {
      if (!(await one(pool, 'SELECT id FROM push_devices WHERE id=$1', [job.id]))) continue;
      const d = pushDetails(JSON.parse(unseal(job.data, 'push:' + job.id).toString()));
      const response = await send(d.endpoint, {
        method: 'POST',
        headers: d.headers,
        body: d.body,
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      status = response.status;
      await response.body?.cancel();
    } catch {
      /* Never log push credentials. */
    }
    if ([404, 410].includes(status)) await pool.query('DELETE FROM push_devices WHERE id=$1', [job.id]);
    else if (status >= 200 && status < 300)
      await pool.query('UPDATE push_devices SET last_sent=$2,attempts=0,available_at=now() WHERE id=$1', [
        job.id,
        job.cutoff,
      ]);
    else
      await pool.query(
        "UPDATE push_devices SET attempts=attempts+1,available_at=now()+least(60,5*(attempts+1))*interval '1 minute' WHERE id=$1",
        [job.id]
      );
  }
  return jobs.rowCount;
}

function icon(size: number) {
  const image = new PNG({ width: size, height: size });
  const points = [
    [0.31, 0.36],
    [0.68, 0.32],
    [0.55, 0.69],
  ];
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) / size,
      y = Math.floor(i / size) / size;
    let rgb = [15, 36, 57];
    for (const [j, [a, b]] of points.entries()) {
      const [u, v] = points[(j + 1) % 3],
        dx = u - a,
        dy = v - b,
        t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(x - a - t * dx, y - b - t * dy) < 0.024) rgb = [63, 211, 188];
    }
    if (points.some(([a, b]) => Math.hypot(x - a, y - b) < 0.076)) rgb = [250, 255, 255];
    image.data.set([...rgb, 255], 4 * i);
  }
  return PNG.sync.write(image);
}
const sizes = [192, 512],
  icons = new Map(sizes.map((n) => [n, icon(n)]));
export async function getManifestWebmanifest() {
  const brand = await one(pool, 'SELECT display_name FROM platform_brand WHERE id');
  return new Content(
    'application/manifest+json',
    JSON.stringify({
      name: brand.display_name,
      short_name: brand.display_name.slice(0, 24),
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#102235',
      background_color: '#f5f7fb',
      icons: sizes.map((n) => ({
        src: '/app-icon/' + n,
        sizes: n + 'x' + n,
        type: 'image/png',
        purpose: 'any maskable',
      })),
    })
  );
}

export async function getAppIconBySize(input: PublicInput) {
  const png = icons.get(Number(input.params.size));
  if (!png) throw httpError(404, 'Icon unavailable');
  return new Content('png', png);
}

export async function getLayout(input: ActionInput) {
  const rows = await pool.query(
    `SELECT w.code,w.label,coalesce(w.code=ANY(l.widgets),true) active FROM dashboard_widgets w
    LEFT JOIN dashboard_layout l ON l.member_id=$1 ORDER BY array_position(l.widgets,w.code),w.sort_order`,
    [input.session.id]
  );
  return { widgets: rows.rows };
}

export async function postLayout(input: ActionInput) {
  const w = input.body.widgets;
  check(
    Array.isArray(w) && w.length && w.length <= 30 && w.every((v) => typeof v === 'string'),
    'Select at least one widget'
  );
  check(
    (await pool.query('SELECT code FROM dashboard_widgets WHERE code=ANY($1::text[])', [w])).rowCount === w.length
  );
  await pool.query(
    'INSERT INTO dashboard_layout VALUES($1,$2) ON CONFLICT(member_id) DO UPDATE SET widgets=excluded.widgets',
    [input.session.id, w]
  );
  return { ok: true };
}

export async function getPush(input: ActionInput) {
  const devices = await pool.query(
    'SELECT id,created_at,last_sent FROM push_devices WHERE member_id=$1 ORDER BY created_at DESC',
    [input.session.id]
  );
  return { key: pushKey(), devices: devices.rows };
}

export async function postPush(input: ActionInput) {
  const sub = input.body.subscription,
    user = input.session.id,
    id = randomUUID();
  pushDetails(sub);
  const key = hash(sub.endpoint);
  const row = await tx(async (db) => {
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    await requireLiveSession(db, input);
    const prior = await one(db, 'SELECT id FROM push_devices WHERE member_id=$1 AND endpoint_hash=$2', [
      user,
      key,
    ]);
    if (prior) return prior;
    check(
      (await one(db, 'SELECT count(*)::int n FROM push_devices WHERE member_id=$1', [user])).n < 8,
      'Remove a previous device first'
    );
    const result = await one(
      db,
      'INSERT INTO push_devices(id,member_id,endpoint_hash,data) VALUES($1,$2,$3,$4) RETURNING id',
      [id, user, key, seal(Buffer.from(JSON.stringify(sub)), 'push:' + id)]
    );
    await audit(db, user, 'push.enabled', id);
    return result;
  });
  return row;
}

export async function postPushByIdRemove(input: ActionInput) {
  await tx(async (db) => {
    const device = await one(db, 'DELETE FROM push_devices WHERE id=$1 AND member_id=$2 RETURNING id', [
      uuid(input.params.id),
      input.session.id,
    ]);
    if (!device) throw httpError(404, 'Device unavailable');
    await audit(db, input.session.id, 'push.disabled', device.id);
  });
  return { ok: true };
}

export async function getAdminDailyReports(input: ActionInput) {
  const rows = (
    await pool.query(
      `SELECT r.run_day::text day_utc,r.captured_at,a.symbol,a.network,a.scale,d.member_total,d.fee_total,d.net,d.differences,d.postings
    FROM daily_reports d JOIN reconciliation_runs r ON r.id=d.run_id JOIN assets a ON a.id=d.asset_id
    ORDER BY r.run_day DESC,a.symbol,a.network LIMIT 100 OFFSET $1`,
      [pageOffset(input)]
    )
  ).rows;
  if (input.query.format === 'csv')
    return csvReport(
      'daily-reconciliation.csv',
      [
        'utc_day',
        'captured_at',
        'asset',
        'network',
        'scale',
        'member_atomic',
        'fee_atomic',
        'net_atomic',
        'differences',
        'postings',
      ],
      rows.map((r) => [
        r.day_utc,
        r.captured_at.toISOString(),
        r.symbol,
        r.network,
        r.scale,
        r.member_total,
        r.fee_total,
        r.net,
        r.differences,
        r.postings,
      ])
    );
  return rows;
}

export async function getTransactions(input: ActionInput) {
  const q = input.query,
    values: (string | Date)[] = [input.session.id],
    where = ['(d.user_id=$1 OR c.user_id=$1)'];
  function clause(sql: string, v: string | Date) {
    values.push(v);
    where.push(sql.replaceAll('?', '$' + values.length));
  }
  if (q.asset) clause('j.asset_id=?', uuid(q.asset));
  if (q.kind) clause('j.kind=?', requiredText(q.kind, 50));
  if (q.direction) {
    const filters: Record<string, string> = {
      sent: 'd.user_id=$1 AND c.user_id IS DISTINCT FROM $1',
      received: 'c.user_id=$1 AND d.user_id IS DISTINCT FROM $1',
      own: 'c.user_id=$1 AND d.user_id=$1',
    };
    check(typeof q.direction === 'string' && Object.hasOwn(filters, q.direction));
    where.push(filters[q.direction]);
  }
  for (const s of ['from', 'through'])
    if (q[s]) {
      const v = q[s];
      check(
        typeof v === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().slice(0, 10) === v,
        'Invalid date'
      );
      clause(
        s === 'from' ? 'j.created_at>=?' : 'j.created_at<?',
        new Date(Date.parse(v) + (s === 'from' ? 0 : 86400000))
      );
    }
  if (q.from && q.through) check(q.from <= q.through, 'Invalid date range');
  if (q.minimum || q.maximum) check(q.asset, 'Choose a currency for amount filters');
  if (q.minimum) clause('j.amount>=?', positiveUnits(q.minimum));
  if (q.maximum) clause('j.amount<=?', positiveUnits(q.maximum));
  if (q.q)
    clause(
      "strpos(lower(j.id::text||' '||coalesce(business_name,'')||' '||coalesce(other_no,'')),lower(?))>0",
      requiredText(q.q, 90)
    );
  const base = ` FROM journal j JOIN accounts d ON d.id=j.debit_id JOIN accounts c ON c.id=j.credit_id
    JOIN assets a ON a.id=j.asset_id LEFT JOIN beneficiaries b ON b.id=j.beneficiary_id
    LEFT JOIN vendor_profiles v ON v.id=b.vendor_id AND d.user_id=$1
    LEFT JOIN LATERAL (SELECT u.member_no other_no FROM users u WHERE j.kind IN ('member_transfer','member_refund') AND u.id=CASE WHEN d.user_id=$1 THEN c.user_id ELSE d.user_id END) other_person ON true`;
  const kinds = await pool.query('SELECT DISTINCT j.kind' + base + ' WHERE ' + where[0] + ' ORDER BY j.kind', [
    input.session.id,
  ]);
  const entries = await pool.query(
    `SELECT j.id,j.created_at,j.kind,j.amount,a.symbol,a.network,a.scale,other_no,v.business_name,
    CASE WHEN d.user_id=$1 AND c.user_id=$1 THEN 'own' WHEN d.user_id=$1 THEN 'sent' ELSE 'received' END direction` +
      base +
      ' WHERE ' +
      where.join(' AND ') +
      ' ORDER BY j.created_at DESC,j.id LIMIT 40 OFFSET $' +
      (values.length + 1),
    [...values, pageOffset(input)]
  );
  return { entries: entries.rows, kinds: kinds.rows.map((x) => x.kind) };
}
