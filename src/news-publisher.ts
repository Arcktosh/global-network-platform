import type {Database} from './contracts.js';
import {one,tx,audit} from './db.js';
export async function publishNewsletter(db:Database,id:string,actor:string|null){
 const n=await one(db,'UPDATE newsletters SET published_at=now(),scheduled_at=NULL WHERE id=$1 AND published_at IS NULL RETURNING title',[id]);
 if(!n)return false;
 await db.query("INSERT INTO alerts(user_id,title,body,kind) SELECT id,'Newsletter published',$1,'news' FROM users WHERE role='member' AND newsletter AND status<>'suspended'",[n.title]);
 await db.query(`INSERT INTO mail_outbox(user_id,recipient,kind,newsletter_id) SELECT u.id,u.email,'newsletter',$1 FROM users u JOIN notification_types t ON t.code='news' AND t.active LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.kind=t.code WHERE u.role='member' AND u.newsletter AND u.email_verified_at IS NOT NULL AND u.status<>'suspended' AND COALESCE(p.email_enabled,t.default_enabled) ON CONFLICT(user_id,newsletter_id) DO NOTHING`,[id]);
 await audit(db,actor,'newsletter.published',id);return true;
}
export async function publishDue(){
 let count=0;
 for(let i=0;i<50;i++){
  const done=await tx(async db=>{
   const n=await one(db,'SELECT id FROM newsletters WHERE published_at IS NULL AND scheduled_at<=now() ORDER BY scheduled_at,id LIMIT 1 FOR UPDATE SKIP LOCKED');
   return n?publishNewsletter(db,n.id,null):false;
  });
  if(!done)break;count++;
 }
 return count;
}
