import {randomUUID} from 'node:crypto';
import {config} from './config.js';
import {seal,unseal} from './security.js';
export async function enqueueMail(db,{user=null,recipient,kind,subject,body,tokenId=null,inviteId=null,notificationKind=null}){
 const id=randomUUID();
 const payload=seal(Buffer.from(JSON.stringify({subject,body})), 'mail:'+id);
 await db.query('INSERT INTO mail_outbox(id,user_id,recipient,kind,payload,token_id,staff_invite_id,notification_kind) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,user,recipient,kind,payload,tokenId,inviteId,notificationKind]);
 return id;
}
export function decodeMail(row){return JSON.parse(unseal(row.payload,'mail:'+row.id).toString('utf8'));}
export async function securityNotice(db,user,subject,body){
 if(user.email_verified_at&&user.email) await enqueueMail(db,{user:user.id,recipient:user.email,kind:'security',subject,body});
}
export async function notificationEmail(db,user,kind){
 const {rows:[r]}=await db.query(`SELECT u.email,COALESCE(p.email_enabled,t.default_enabled) AS enabled FROM users u JOIN notification_types t ON t.code=$2 AND t.active LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.kind=t.code WHERE u.id=$1 AND u.email_verified_at IS NOT NULL AND u.status<>'suspended'`,[user,kind]);
 if(!r?.enabled)return;
 const {rows:[t]}=await db.query('SELECT p.display_name,n.subject,n.body FROM platform_brand p LEFT JOIN notice_templates n ON n.kind=$1',[kind]);
 const brand=t.display_name.replace(/[\r\n]/g,' ');
 const render=value=>value.replaceAll('{brand}',()=>brand).replaceAll('{kind}',()=>kind);
 const subject=render(t.subject||'{brand}: account update');
 const body=render(t.body||'You have a new {kind} notification in your {brand} account.')+' Sign in directly at '+config.origin+' to review it.';
 await enqueueMail(db,{user,recipient:r.email,kind:'notice',notificationKind:kind,subject,body});
}
