import type {Row} from './contracts.js';
import nodemailer from 'nodemailer';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {fileURLToPath} from 'node:url';
import {pool as appPool,one} from './db.js';
const pool=process.env.MAIL_DATABASE_URL?new pg.Pool({connectionString:process.env.MAIL_DATABASE_URL,max:3,statement_timeout:15000}):appPool;
if(pool!==appPool)pool.on('error',()=>console.error('Idle mail database connection lost'));
export const closeMailPool=()=>pool===appPool?Promise.resolve():pool.end();
async function tx<T>(fn:import('./contracts.js').Transaction<T>){const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
import {config} from './config.js';
import {decodeMail} from './mail.js';
const maxAttempts=6;
export async function claimMail(){
 return tx(async db=>{
  await db.query("UPDATE mail_outbox SET status='failed',payload=NULL,lease_id=NULL,locked_until=NULL,last_error='Retry limit exceeded' WHERE status='sending' AND locked_until<now() AND attempts>=$1",[maxAttempts]);
  const job=await one(db,`SELECT * FROM mail_outbox WHERE ((status='queued' AND next_attempt_at<=now()) OR (status='sending' AND locked_until<now())) AND attempts<$1 ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1`,[maxAttempts]);
  if(!job)return null;
  return one(db,"UPDATE mail_outbox SET status='sending',attempts=attempts+1,locked_until=now()+interval '5 minutes',lease_id=$2 WHERE id=$1 RETURNING *",[job.id,randomUUID()]);
 });
}
export async function prepareMail(job:Row){
 if(job.token_id){
  const t=await one(pool,'SELECT u.email,u.status AS user_status FROM account_tokens t JOIN users u ON u.id=t.user_id WHERE t.id=$1 AND t.used_at IS NULL AND t.expires_at>now()',[job.token_id]);
  if(!t||t.email!==job.recipient||t.user_status==='suspended')return null;
 }
 if(job.staff_invite_id){
  const i=await one(pool,'SELECT email FROM staff_invites WHERE id=$1 AND used_at IS NULL AND expires_at>now()',[job.staff_invite_id]);
  if(!i||i.email!==job.recipient)return null;
 }
 if(job.kind==='newsletter'){
  const r=await one(pool,`SELECT n.title,u.email,COALESCE(p.email_enabled,t.default_enabled) AS opted_in FROM newsletters n JOIN users u ON u.id=$2 JOIN notification_types t ON t.code='news' AND t.active LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.kind=t.code WHERE n.id=$1 AND n.published_at IS NOT NULL AND u.email_verified_at IS NOT NULL AND u.newsletter AND u.status<>'suspended'`,[job.newsletter_id,job.user_id]);
  if(!r?.opted_in||r.email!==job.recipient)return null;
  return {subject:'Global Network: '+r.title,body:'A new newsletter is available. Sign in at '+config.origin+'/#news to read it. Manage email preferences in Profile & security.'};
 }
 if(job.kind==='notice'){
  const r=await one(pool,`SELECT u.email,u.email_verified_at,u.status,COALESCE(p.email_enabled,t.default_enabled) AS enabled FROM users u JOIN notification_types t ON t.code=$2 AND t.active LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.kind=t.code WHERE u.id=$1`,[job.user_id,job.notification_kind]);
  if(!r?.enabled||r.email!==job.recipient||!r.email_verified_at||r.status==='suspended')return null;
 }
 return decodeMail(job);
}
export async function processOne(transport:import('./contracts.js').MailTransport,from:string){
 const job=await claimMail();if(!job)return false;
 try{
  const mail=await prepareMail(job);
  if(mail)await transport.sendMail({from,to:job.recipient,subject:mail.subject,text:mail.body,messageId:'<gnp-'+job.id+'@'+new URL(config.origin).hostname+'>'});
  await pool.query("UPDATE mail_outbox SET status=$3,payload=NULL,sent_at=CASE WHEN $3='sent' THEN now() ELSE NULL END,lease_id=NULL,locked_until=NULL,last_error=NULL WHERE id=$1 AND lease_id=$2",[job.id,job.lease_id,mail?'sent':'cancelled']);
 }catch{
  // Do not persist SMTP responses, message bodies or recipient credentials in logs.
  await pool.query("UPDATE mail_outbox SET status=CASE WHEN attempts>=$3 THEN 'failed' ELSE 'queued' END,payload=CASE WHEN attempts>=$3 THEN NULL ELSE payload END,next_attempt_at=now()+make_interval(secs=>LEAST(3600,60*power(2,attempts)::int)),lease_id=NULL,locked_until=NULL,last_error='Delivery attempt failed' WHERE id=$1 AND lease_id=$2",[job.id,job.lease_id,maxAttempts]);
 }
 return true;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 if(!process.env.MAIL_DATABASE_URL)throw Error('MAIL_DATABASE_URL with the restricted mail worker role is required');
 if(process.env.MAIL_ENABLED!=='true')throw Error('MAIL_ENABLED must be true to run the email worker');
 const host=process.env.SMTP_HOST,from=process.env.MAIL_FROM,port=Number(process.env.SMTP_PORT||587),secure=process.env.SMTP_SECURE==='true';
 if(!host||!from||!Number.isInteger(port)||!process.env.SMTP_USER||!process.env.SMTP_PASSWORD)throw Error('SMTP host, credentials and verified sender are required');
 const transport=nodemailer.createTransport({host,port,secure,requireTLS:!secure,auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,disableFileAccess:true,disableUrlAccess:true});
 let stop=false;for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stop=true});
 try{await transport.verify();console.log('Email worker started');while(!stop){if(!await processOne(transport,from))await new Promise(r=>setTimeout(r,3000));}}finally{transport.close();await closeMailPool();await appPool.end();}
}
