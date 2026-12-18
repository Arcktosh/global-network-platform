import type {Database} from './contracts.js';
import pg from 'pg';
import {assertReady} from './readiness.js';
import {readHealth,receiver} from './monitoring.js';
import {fileURLToPath} from 'node:url';

export async function checkRole(db:Database,role:string){
 const {rows:[identity]}=await db.query(`
 SELECT current_user AS name, session_user AS login,
  rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
  OR pg_is_in_recovery() OR has_schema_privilege('public','CREATE')
  OR has_column_privilege('accounts','balance','UPDATE')
  OR has_column_privilege('transfer_plans','authorized_fee','UPDATE')
  OR has_column_privilege('finance_policy_changes','transfer_fee','UPDATE')
  OR has_column_privilege('catalog_items','price','UPDATE')
  OR has_table_privilege('order_lines','UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('order_events','UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('nomination_reviews','UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('daily_reports','UPDATE,DELETE,TRUNCATE')
  OR has_column_privilege('account_shares','mode','UPDATE')
  OR has_column_privilege('payment_proposals','amount','UPDATE')
  OR has_column_privilege('payment_requests','amount','UPDATE')
  OR has_column_privilege('transfer_plans','listing','UPDATE')
  OR has_any_column_privilege('member_freezes','UPDATE')
  OR has_table_privilege('member_freezes','DELETE,TRUNCATE')
  OR has_column_privilege('release_requests','expires_at','UPDATE')
  OR has_table_privilege('release_requests','DELETE,TRUNCATE')
  OR has_table_privilege('journal','DELETE,UPDATE,TRUNCATE')
  OR has_table_privilege('schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('monitor_rules','INSERT,UPDATE,DELETE,TRUNCATE')
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS unsafe
 FROM pg_roles r WHERE rolname=current_user`);
 if(!identity||identity.name!==role||identity.login!==role||identity.unsafe)throw Error('Restricted primary database role required');
}
export async function checkRuntime(db:Database,unseal:typeof import('./security.js').unseal){
 await checkRole(db,'gnp_runtime');
 await assertReady(db);
 const {rows:[status]}=await db.query(`SELECT
  has_column_privilege('mail_outbox','payload','SELECT') OR
  has_column_privilege('uploads','encrypted_data','UPDATE') AS unsafe,
  (SELECT value FROM settings WHERE key='funds_paused') AS paused,
  (SELECT integrity_exceptions FROM governance_health) AS exceptions`);
 if(status.unsafe||status.paused!==true||status.exceptions!==0)throw Error('Runtime release checks failed');
 const {rows:[sample]}=await db.query("SELECT id,mfa_secret FROM users WHERE mfa_secret IS NOT NULL LIMIT 1");
 if(sample){
  const bytes=unseal(sample.mfa_secret,'mfa:'+sample.id);
  try{if(bytes.length!==20)throw Error('Unexpected key material');}finally{bytes.fill(0);}
 }
 return {key_sample_verified:!!sample};
}
async function main(){
 const monitor=process.argv[2]==='monitor';
 const url=monitor?process.env.MONITOR_DATABASE_URL:process.env.DATABASE_URL;
 if(!url)throw Error();
 const db=new pg.Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:15000});
 try{
  await db.connect();
  if(monitor){
   await checkRole(db,'gnp_monitor');
   const {rows:[access]}=await db.query("SELECT has_any_column_privilege('users','SELECT') OR has_any_column_privilege('journal','SELECT') AS unsafe");
   if(access.unsafe)throw Error();
   await readHealth(db);
   console.log(JSON.stringify({monitor:true,webhook_configured:!!receiver(process.env)}));
  }else{
   const {config}=await import('./config.js');
   if(!config.prod||config.internal||config.gateway||config.demo||config.sandbox||config.secret.length||!config.trustProxy)throw Error();
   const {unseal}=await import('./security.js');
   console.log(JSON.stringify(await checkRuntime(db,unseal)));
  }
 }finally{await db.end();}
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(()=>{
 console.error('Release preflight failed. Check role, environment, migration checksums, key and financial pause.');
 process.exitCode=1;
});
