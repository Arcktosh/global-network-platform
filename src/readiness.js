import {readdir} from 'node:fs/promises';
const expected=(await readdir(new URL('../db/',import.meta.url))).filter(n=>/^\d+.*\.sql$/.test(n)).sort();
export async function assertReady(db){
 const rows=(await db.query('SELECT name FROM schema_migrations WHERE name=ANY($1::text[])',[expected])).rows;
 if(rows.length!==expected.length)throw Error('Required database migrations are not applied');
 // Read-only privilege and schema checks, deliberately avoid sensitive rows.
 await db.query('SELECT id FROM platform_brand LIMIT 0');
 await db.query('SELECT id FROM passkeys LIMIT 0');
 await db.query('SELECT thread_id FROM support_escalations LIMIT 0');
 await db.query('SELECT id FROM finance_policy_changes LIMIT 0');
 await db.query('SELECT order_id FROM finance_order_reviews LIMIT 0');
 await db.query('SELECT id FROM reconciliation_runs LIMIT 0');
 if(!(await db.query('SELECT id FROM assurance_policy')).rows.length)throw Error('Assurance policy unavailable');
 await db.query('SELECT id FROM privacy_requests LIMIT 0');
 await db.query('SELECT id FROM security_incidents LIMIT 0');
}
