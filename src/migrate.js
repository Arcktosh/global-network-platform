import 'dotenv/config';
import pg from 'pg';
import { readdir,readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const client=new pg.Client({connectionString:process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL,connectionTimeoutMillis:10000});
await client.connect();
try {
 await client.query('SELECT pg_advisory_lock(481090)');
 await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())');
 for(const name of (await readdir(new URL('../db/',import.meta.url))).filter(n=>/^\d+.*\.sql$/.test(n)).sort()) {
  const sql=await readFile(new URL('../db/'+name,import.meta.url),'utf8');
  const checksum=createHash('sha256').update(sql).digest('hex');
  const prior=(await client.query('SELECT checksum FROM schema_migrations WHERE name=$1',[name])).rows[0];
  if(prior){ if(prior.checksum!==checksum) throw Error('Migration checksum changed: '+name); continue; }
  await client.query('BEGIN');
  try {await client.query(sql); await client.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',[name,checksum]); await client.query('COMMIT'); console.log('Applied',name);}
  catch(e){await client.query('ROLLBACK');throw e;}
 }
} finally { await client.end(); }
