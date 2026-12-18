import type {Database} from './contracts.js';
import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
const expected=(await readdir(new URL('../db/',import.meta.url))).filter(n=>/^\d+.*\.sql$/.test(n)).sort();
const checksums=new Map(await Promise.all(expected.map(async name=>[
 name,createHash('sha256').update(await readFile(new URL('../db/'+name,import.meta.url))).digest('hex')
] as const)));
export async function assertReady(db:Database){
 const rows=(await db.query('SELECT name,checksum FROM schema_migrations')).rows;
 if(rows.length!==expected.length||rows.some(r=>checksums.get(r.name)!==r.checksum))throw Error('Database migration set or checksum mismatch');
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
 if((await db.query('SELECT operations_stale FROM worker_health')).rowCount!==1)throw Error('Missing worker policy');
 await db.query('SELECT metric FROM monitor_rules LIMIT 0');
 await db.query('SELECT id FROM payment_accounts LIMIT 0');
 await db.query('SELECT id FROM account_shares LIMIT 0');
 await db.query('SELECT id FROM pay_batches LIMIT 0');
 await db.query('SELECT member_id,freeze_id FROM member_freezes f JOIN release_requests r ON r.freeze_id=f.id LIMIT 0');
 await db.query('SELECT id FROM transfer_plans LIMIT 0');
}
