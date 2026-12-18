// Runs only inside the migration job with the migration owner's environment.
import {readFile} from 'node:fs/promises';
import pg from 'pg';
const connectionString=process.env.MIGRATION_DATABASE_URL||process.env.DATABASE_URL;
if(!connectionString)throw Error('Migration database required');
const db=new pg.Client({connectionString,connectionTimeoutMillis:5000,statement_timeout:60000});
try{
 await db.connect();
 const {rows}=await db.query("SELECT rolname FROM pg_roles WHERE rolname IN ('gnp_runtime','gnp_mail','gnp_monitor') AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)");
 if(rows.length!==3)throw Error('Provision separate restricted login roles first');
 await import('./migrate.js');
 await db.query('BEGIN');
 for(const file of ['permissions.sql','mail_permissions.sql','monitor_permissions.sql'])
  await db.query(await readFile(new URL('../db/'+file,import.meta.url),'utf8'));
 await db.query('COMMIT');
}finally{await db.end();}
