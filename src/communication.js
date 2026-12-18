import {pool,one,tx,audit,alert} from './db.js';
import {auth,permit,hasPermission} from './auth.js';
import {httpError,requiredText,uuid} from './security.js';
function canAdmin(req){return hasPermission(req,'support.manage');}
export function communicationRoutes(app){
 app.get('/api/threads',auth,async(req,res)=>{
  const params=canAdmin(req)?[]:[req.session.id];
  res.json((await pool.query(`SELECT t.*,u.name AS member_name, (SELECT max(created_at) FROM messages WHERE thread_id=t.id) AS last_message FROM threads t JOIN users u ON u.id=t.user_id ${params.length?'WHERE t.user_id=$1':''} ORDER BY last_message DESC NULLS LAST LIMIT 200`,params)).rows);
 });
 app.post('/api/threads',auth,async(req,res)=>{
  if(req.session.role!=='member')throw httpError(403,'Member action only');
  const subject=requiredText(req.body.subject,160),body=requiredText(req.body.body,4000);
  const result=await tx(async db=>{
   const t=await one(db,'INSERT INTO threads(user_id,subject) VALUES($1,$2) RETURNING id',[req.session.id,subject]);
   await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)',[t.id,req.session.id,body]);await audit(db,req.session.id,'thread.created',t.id);return t;
  });res.status(201).json(result);
 });
 app.get('/api/threads/:id',auth,async(req,res)=>{
  const id=uuid(req.params.id),t=await one(pool,'SELECT * FROM threads WHERE id=$1',[id]);
  if(!t||(!canAdmin(req)&&t.user_id!==req.session.id))throw httpError(404,'Conversation not found');
  res.json({thread:t,messages:(await pool.query('SELECT m.id,m.body,m.created_at,u.name,u.role FROM messages m JOIN users u ON u.id=m.sender_id WHERE thread_id=$1 ORDER BY m.created_at,m.id LIMIT 500',[id])).rows});
 });
 app.post('/api/threads/:id/messages',auth,async(req,res)=>{
  const id=uuid(req.params.id),body=requiredText(req.body.body,4000);
  await tx(async db=>{
   const t=await one(db,'SELECT * FROM threads WHERE id=$1 FOR UPDATE',[id]);
   if(!t||(!canAdmin(req)&&t.user_id!==req.session.id))throw httpError(404,'Conversation not found');
   if(t.status!=='open')throw httpError(409,'Conversation closed');
   await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)',[id,req.session.id,body]);
   if(canAdmin(req))await alert(db,t.user_id,'New support reply',t.subject,'message');
   await audit(db,req.session.id,'thread.reply',id);
  });res.json({ok:true});
 });
 app.post('/api/admin/threads/:id/status',permit('support.manage'),async(req,res)=>{
  const id=uuid(req.params.id),status=req.body.status;if(!['open','closed'].includes(status))throw httpError(400,'Invalid status');
  await tx(async db=>{const t=await one(db,'UPDATE threads SET status=$2 WHERE id=$1 RETURNING user_id',[id,status]);if(!t)throw httpError(404,'Conversation not found');await audit(db,req.session.id,'thread.status',id,{status});await alert(db,t.user_id,'Support conversation updated','Conversation '+status+'.','message');});res.json({ok:true});
 });
 app.get('/api/news',auth,async(req,res)=>res.json((await pool.query('SELECT id,title,body,published_at FROM newsletters WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 100')).rows));
 app.get('/api/admin/news',permit('newsletter.manage'),async(req,res)=>res.json((await pool.query('SELECT * FROM newsletters ORDER BY created_at DESC LIMIT 100')).rows));
 app.post('/api/admin/news',permit('newsletter.manage'),async(req,res)=>{
  const title=requiredText(req.body.title,160),body=requiredText(req.body.body,20000),id=req.body.id?uuid(req.body.id):null;
  const n=await tx(async db=>{
   const n=id?await one(db,'UPDATE newsletters SET title=$2,body=$3 WHERE id=$1 AND published_at IS NULL RETURNING id',[id,title,body]):await one(db,'INSERT INTO newsletters(title,body,author_id) VALUES($1,$2,$3) RETURNING id',[title,body,req.session.id]);
   if(!n)throw httpError(409,'Only drafts can be edited');await audit(db,req.session.id,'newsletter.saved',n.id);return n;
  });res.json(n);
 });
 app.post('/api/admin/news/:id/publish',permit('newsletter.manage'),async(req,res)=>{
  const id=uuid(req.params.id);
  await tx(async db=>{
   const n=await one(db,'UPDATE newsletters SET published_at=now() WHERE id=$1 AND published_at IS NULL RETURNING title',[id]);
   if(!n)throw httpError(409,'Already published or missing');
   await db.query("INSERT INTO alerts(user_id,title,body,kind) SELECT id,'Newsletter published',$1,'news' FROM users WHERE role='member' AND newsletter AND status<>'suspended'",[n.title]);
   await db.query(`INSERT INTO mail_outbox(user_id,recipient,kind,newsletter_id) SELECT u.id,u.email,'newsletter',$1 FROM users u JOIN notification_types t ON t.code='news' AND t.active LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.kind=t.code WHERE u.role='member' AND u.newsletter AND u.email_verified_at IS NOT NULL AND u.status<>'suspended' AND COALESCE(p.email_enabled,t.default_enabled) ON CONFLICT(user_id,newsletter_id) DO NOTHING`,[id]);
   await audit(db,req.session.id,'newsletter.published',id);
  });res.json({ok:true});
 });
 app.get('/api/alerts',auth,async(req,res)=>res.json((await pool.query('SELECT * FROM alerts WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200',[req.session.id])).rows));
 app.post('/api/alerts/read',auth,async(req,res)=>{await pool.query('UPDATE alerts SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid IS NULL OR id=$2)',[req.session.id,req.body.id?uuid(req.body.id):null]);res.json({ok:true})});
 app.get('/api/admin/audit',permit('audit.read'),async (req,res)=>res.json((await pool.query('SELECT a.id,a.action,a.target_id,a.details,a.created_at,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 250')).rows));
}
