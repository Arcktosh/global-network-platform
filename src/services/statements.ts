import type { ActionInput } from '../contracts.js';
import { Statement } from '../results.js';
import { csvReport } from '../reporting.js';
import { pool, tx } from '../db.js';
import { httpError } from '../security.js';
function range(query: ActionInput['query']) {
  const now = new Date(),
    defaultEnd = now.toISOString().slice(0, 10),
    defaultStart = new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const from = query.from ?? defaultStart,
    to = query.to ?? defaultEnd;
  function parse(v: unknown) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw httpError(400, 'Use YYYY-MM-DD dates');
    const d = new Date(v + 'T00:00:00Z');
    if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== v) throw httpError(400, 'Invalid date');
    return +d;
  }
  if (typeof from !== 'string' || typeof to !== 'string') throw httpError(400, 'Use YYYY-MM-DD dates');
  const start = parse(from),
    last = parse(to);
  if (last < start || last - start > 365 * 86400000) throw httpError(400, 'Select a period of at most 366 days');
  return { from, to, start: new Date(start), end: new Date(last + 86400000) };
}
export async function getFinanceStatement(input: ActionInput) {
  const period = range(input.query),
    user = input.session.id;
  const data = await tx(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const totals = (
      await db.query(
        `WITH movements AS (
     SELECT j.asset_id,COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=d.payment_account),d.kind) AS kind,-j.amount AS delta,j.created_at FROM journal j JOIN accounts d ON d.id=j.debit_id WHERE d.user_id=$1
     UNION ALL SELECT j.asset_id,COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=c.payment_account),c.kind) AS kind,j.amount,j.created_at FROM journal j JOIN accounts c ON c.id=j.credit_id WHERE c.user_id=$1
    ) SELECT a.symbol,a.network,a.scale,m.kind,
    COALESCE(sum(m.delta) FILTER(WHERE m.created_at<$2),0)::text opening,
    COALESCE(sum(m.delta) FILTER(WHERE m.created_at>=$2 AND m.created_at<$3 AND m.delta>0),0)::text credits,
    COALESCE(-sum(m.delta) FILTER(WHERE m.created_at>=$2 AND m.created_at<$3 AND m.delta<0),0)::text debits,
    COALESCE(sum(m.delta) FILTER(WHERE m.created_at<$3),0)::text closing
    FROM movements m JOIN assets a ON a.id=m.asset_id WHERE m.created_at<$3 GROUP BY a.id,m.kind ORDER BY a.symbol,a.network,m.kind`,
        [user, period.start, period.end]
      )
    ).rows;
    const entries = (
      await db.query(
        `SELECT j.id,j.kind,j.created_at,j.amount::text,a.symbol,a.network,a.scale,
   CASE WHEN d.user_id=$1 THEN COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=d.payment_account),d.kind) WHEN j.kind IN ('member_transfer','member_refund') THEN 'member' ELSE 'external' END AS source, CASE WHEN c.user_id=$1 THEN COALESCE((SELECT 'Account · '||label FROM payment_accounts WHERE id=c.payment_account),c.kind) WHEN j.kind IN ('member_transfer','member_refund') THEN 'member' ELSE 'external' END AS destination
   FROM journal j JOIN accounts d ON d.id=j.debit_id JOIN accounts c ON c.id=j.credit_id JOIN assets a ON a.id=j.asset_id
   WHERE (d.user_id=$1 OR c.user_id=$1) AND j.created_at>=$2 AND j.created_at<$3 ORDER BY j.created_at,j.id LIMIT 10001`,
        [user, period.start, period.end]
      )
    ).rows;
    if (entries.length > 10000)
      throw httpError(413, 'Statement has more than 10,000 entries; choose a shorter date range');
    return { totals, entries };
  });
  if (input.query.format === 'pdf') return new Statement(period, data, input.session.member_no);
  if (input.query.format === 'csv')
    return csvReport(
      'member-statement-' + period.from + '-' + period.to,
      ['id', 'utc_time', 'activity', 'asset', 'network', 'atomic_amount', 'scale', 'from', 'to'],
      data.entries.map((j) => [
        j.id,
        j.created_at.toISOString(),
        j.kind,
        j.symbol,
        j.network,
        j.amount,
        j.scale,
        j.source,
        j.destination,
      ])
    );
  return { from: period.from, to: period.to, ...data };
}

export async function getAdminFinanceReconciliation(input: ActionInput) {
  const period = range(input.query);
  const rows = (
    await pool.query(
      `WITH movements AS (
  SELECT debit_id AS id,-amount AS delta,created_at FROM journal UNION ALL SELECT credit_id,amount,created_at FROM journal),
  totals AS(SELECT id,COALESCE(sum(delta) FILTER(WHERE created_at<$1),0) AS opening,
   COALESCE(sum(delta) FILTER(WHERE created_at>=$1 AND created_at<$2),0) AS movement,
   COALESCE(sum(delta) FILTER(WHERE created_at<$2),0) AS closing, sum(delta) AS lifetime FROM movements GROUP BY id)
  SELECT a.symbol,a.network,a.scale,c.kind,COALESCE(sum(t.opening),0)::text opening,
  COALESCE(sum(t.movement),0)::text movement,COALESCE(sum(t.closing),0)::text closing,
  COALESCE(sum(c.balance),0)::text current_balance,
  count(c.id) FILTER(WHERE c.balance<>COALESCE(t.lifetime,0))::int mismatched_accounts
  FROM accounts c JOIN assets a ON a.id=c.asset_id LEFT JOIN totals t ON t.id=c.id GROUP BY a.id,c.kind ORDER BY a.symbol,a.network,c.kind`,
      [period.start, period.end]
    )
  ).rows;
  if (input.query.format === 'csv')
    return csvReport(
      'ledger-reconciliation-' + period.from + '-' + period.to,
      [
        'asset',
        'network',
        'scale',
        'account',
        'opening_atomic',
        'movement_atomic',
        'closing_atomic',
        'current_atomic',
        'mismatched_accounts',
      ],
      rows.map((r) => [
        r.symbol,
        r.network,
        r.scale,
        r.kind,
        r.opening,
        r.movement,
        r.closing,
        r.current_balance,
        r.mismatched_accounts,
      ])
    );
  return { from: period.from, to: period.to, rows };
}
