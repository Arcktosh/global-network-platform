// Isolated restore verification only. No data values or decrypted content are logged.
import pg from 'pg';
import {readdir,readFile} from 'node:fs/promises';
import {createHash,createDecipheriv} from 'node:crypto';
const name=process.env.RESTORE_DRILL_DATABASE;
if(process.env.CONFIRM_DISPOSABLE_RESTORE!=='YES'||!name||!/^gnp_restore_[a-zA-Z0-9_]+$/.test(name)||process.env.PGDATABASE!==name||!process.env.PGHOST)throw Error('Require a separately confirmed disposable restore database');
const key=Buffer.from(process.env.DATA_KEY||'','base64');
if(key.length!==32)throw Error('Original DATA_KEY required');
const db=new pg.Client({database:name,statement_timeout:60000});
function decrypt(data,aad){
 const d=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(data.subarray(12,28));return Buffer.concat([d.update(data.subarray(28)),d.final()]);
}
const sha=x=>createHash('sha256').update(x).digest('hex');
async function inspect(sql,validate){
 let cursor=null,n=0;
 while(true){
  const {rows}=await db.query(sql,[cursor]);if(!rows.length)return n;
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
 const documents=await inspect('SELECT id,encrypted_data,sha256,byte_size FROM uploads WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 5',r=>{
  const data=decrypt(r.encrypted_data,'upload:'+r.id);
  try{if(data.length!==r.byte_size||sha(data)!==r.sha256)throw Error('Restored document integrity check failed');}finally{data.fill(0);}
 });
 const authenticators=await inspect('SELECT id,mfa_secret,mfa_pending FROM users WHERE (mfa_secret IS NOT NULL OR mfa_pending IS NOT NULL) AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100',r=>{
  for(const encrypted of [r.mfa_secret,r.mfa_pending])if(encrypted){const data=decrypt(encrypted,'mfa:'+r.id);try{if(data.length!==20)throw Error('Restored authenticator format invalid');}finally{data.fill(0);}}
 });
 const mail=await inspect('SELECT id,payload FROM mail_outbox WHERE payload IS NOT NULL AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100',r=>{
  const data=decrypt(r.payload,'mail:'+r.id);try{const m=JSON.parse(data.toString('utf8'));if(typeof m.subject!=='string'||typeof m.body!=='string')throw Error('Restored mail format invalid');}finally{data.fill(0);}
 });
 await db.query('ROLLBACK');
 console.log(JSON.stringify({migration_checksums:migrations.length,integrity_exceptions:health.integrity_exceptions,authenticated_documents:documents,authenticated_mfa_records:authenticators,authenticated_mail_records:mail,key_verified_with_data:documents+authenticators+mail>0,warning:'Internal checks only; external custody and restricted runtime startup require separate verification.'}));
}catch{console.error('Restore validation failed: schema, ledger, or encrypted-data integrity check failed. No sensitive record was logged.');process.exitCode=1;}
finally{key.fill(0);await db.end();}
