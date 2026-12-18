// Isolated restore verification only. No data values or decrypted content are logged.
import pg from 'pg';
import {readdir,readFile} from 'node:fs/promises';
import {createHash,createDecipheriv} from 'node:crypto';
const name=process.env.RESTORE_DRILL_DATABASE;
if(process.env.CONFIRM_DISPOSABLE_RESTORE!=='YES'||!name||!/^gnp_restore_[a-zA-Z0-9_]+$/.test(name)||process.env.PGDATABASE!==name||!process.env.PGHOST)throw Error('Require a separately confirmed disposable restore database');
const key=Buffer.from(process.env.DATA_KEY||'','base64');
if(key.length!==32)throw Error('Original DATA_KEY required');
const db=new pg.Client({database:name,statement_timeout:60000});
function decrypt(data:Buffer,aad:string){
 const d=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(data.subarray(12,28));return Buffer.concat([d.update(data.subarray(28)),d.final()]);
}
const sha=(x:Buffer)=>createHash('sha256').update(x).digest('hex');
async function inspect(sql:string,validate:(row:pg.QueryResultRow)=>void){
 let cursor:string|null=null,n=0;
 while(true){
  const {rows}:pg.QueryResult=await db.query(sql,[cursor]);if(!rows.length)return n;
  for(const row of rows){validate(row);n++;cursor=row.id;}
 }
}
await db.connect();
try{
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const migrations=(await readdir(new URL('../db/',import.meta.url))).filter(x=>/^\d+.*\.sql$/.test(x)).sort();
 const prior=new Map((await db.query('SELECT name,checksum FROM schema_migrations')).rows.map(x=>[x.name,x.checksum]));
 if(prior.size!==migrations.length)throw Error('Restored migration count differs from exact application version');
 for(const m of migrations)if(prior.get(m)!==sha(await readFile(new URL('../db/'+m,import.meta.url))))throw Error('Restored migration checksum mismatch');
 const {rows:[health]}=await db.query('SELECT * FROM governance_health');
 if(health.integrity_exceptions!==0)throw Error('Restored internal financial integrity checks failed');
 const invalidFreeze=await db.query(`SELECT f.id FROM member_freezes f WHERE
   (f.released_at IS NOT NULL) IS DISTINCT FROM EXISTS(SELECT FROM release_requests r WHERE r.freeze_id=f.id
    AND r.decision='approved' AND r.decided_at=f.released_at AND r.reviewer<>f.member_id)
   OR (f.released_at IS NULL AND EXISTS(SELECT FROM transfer_plans p WHERE p.owner_id=f.member_id AND p.state='active'))
   LIMIT 1`);
 if(invalidFreeze.rowCount)throw Error('Restored freeze or release evidence inconsistent');
 const documents=await inspect('SELECT id,encrypted_data,sha256,byte_size FROM uploads WHERE payload_purged_at IS NULL AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 5',r=>{
  const data=decrypt(r.encrypted_data,'upload:'+r.id);
  try{if(data.length!==r.byte_size||sha(data)!==r.sha256)throw Error('Restored document integrity check failed');}finally{data.fill(0);}
 });
 const {rows:[purged]}=await db.query("SELECT count(*)::int n FROM uploads u JOIN tickets t ON t.upload_id=u.id WHERE u.payload_purged_at IS NOT NULL AND (u.encrypted_data IS NOT NULL OR t.status<>'denied')");
 if(purged.n!==0)throw Error('Invalid purged document metadata');
 const authenticators=await inspect('SELECT id,mfa_secret,mfa_pending FROM users WHERE (mfa_secret IS NOT NULL OR mfa_pending IS NOT NULL) AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100',r=>{
  for(const encrypted of [r.mfa_secret,r.mfa_pending])if(encrypted){const data=decrypt(encrypted,'mfa:'+r.id);try{if(data.length!==20)throw Error('Restored authenticator format invalid');}finally{data.fill(0);}}
 });
 const mail=await inspect('SELECT id,payload FROM mail_outbox WHERE payload IS NOT NULL AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100',r=>{
  const data=decrypt(r.payload,'mail:'+r.id);try{const m=JSON.parse(data.toString('utf8'));if(typeof m.subject!=='string'||typeof m.body!=='string')throw Error('Restored mail format invalid');}finally{data.fill(0);}
 });
 const encryptedCases:[string,string,[string,string][]][]=[
  ['push_devices','id',[['data','push:']]],['nomination_reviews','id',[['note','succession:']]],
  ['member_answers','id',[['value','member-answer:']]],['vendor_profiles','id',[['registration','vendor:']]],
  ['privacy_requests','id',[['description','privacy-request:']]],
  ['privacy_decisions','id',[['response','privacy-response:'],['decision_note','privacy-decision:']]],
  ['privacy_holds','id',[['reason','privacy-hold:'],['release_note','privacy-hold-release:']]],
  ['document_purge_requests','id',[['reason','privacy-purge:'],['note','privacy-purge-decision:']]],
  ['security_incidents','id',[['summary','security-incident:']]],
  ['incident_events','event_key',[['note','incident-event:']]]
 ];
 let protectedCases=0;
 for(const [table,pk,fields] of encryptedCases)protectedCases+=await inspect(
  'SELECT '+pk+' AS id,'+fields.map(f=>f[0]).join(',')+' FROM '+table+' WHERE ($1::uuid IS NULL OR '+pk+'>$1) ORDER BY '+pk+' LIMIT 100',row=>{
   for(const [field,prefix] of fields)if(row[field]!==null){const data=decrypt(row[field],prefix+row.id);try{if(!new TextDecoder('utf-8',{fatal:true}).decode(data).length)throw Error('Empty protected case text');}finally{data.fill(0);}}
  });
 await db.query('ROLLBACK');
 console.log(JSON.stringify({migration_checksums:migrations.length,integrity_exceptions:health.integrity_exceptions,authenticated_documents:documents,authenticated_mfa_records:authenticators,authenticated_mail_records:mail,authenticated_protected_case_records:protectedCases,key_verified_with_data:documents+authenticators+mail+protectedCases>0,warning:'Internal checks only; external custody and restricted runtime startup require separate verification.'}));
}catch{console.error('Restore validation failed: schema, ledger, or encrypted-data integrity check failed. No sensitive record was logged.');process.exitCode=1;}
finally{key.fill(0);await db.end();}
