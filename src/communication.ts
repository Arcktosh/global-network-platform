import type {Request,Express} from 'express';
import {sendCsv} from './reporting.js';
import {pool,one,tx,audit,alert} from './db.js';
import {auth,permit,hasPermission} from './auth.js';
import {publishNewsletter} from './news-publisher.js';
import {httpError,requiredText,uuid} from './security.js';
function canAdmin(req:Request){return hasPermission(req,'support.manage');}
export function communicationRoutes(app:Express){
 app.get('/api/threads',auth,async(req,res)=>{
  const params=canAdmin(req)?[]:[req.session.id];
  res.json((await pool.query(`SELECT ${params.length?'t.id,t.user_id,t.subject,t.status,t.created_at':'t.*,(SELECT created_at FROM support_escalations se WHERE se.thread_id=t.id) AS escalated_at'},u.name AS member_name,p.label AS priority, (SELECT max(created_at) FROM messages WHERE thread_id=t.id) AS last_message FROM threads t JOIN users u ON u.id=t.user_id JOIN support_priorities p ON p.id=t.priority_id ${params.length?'WHERE t.user_id=$1':''} ORDER BY ${params.length?'last_message DESC NULLS LAST':"CASE WHEN t.status='open' THEN 0 ELSE 1 END,t.response_due_at NULLS LAST,last_message DESC"} LIMIT 200`,params)).rows);
 });
 app.post('/api/threads',auth,async(req,res)=>{
  if(req.session.role!=='member')throw httpError(403,'Member action only');
  const subject=requiredText(req.body.subject,160),body=requiredText(req.body.body,4000);
  const result=await tx(async db=>{
   const p=await one(db,'SELECT id,response_hours FROM support_priorities WHERE active ORDER BY sort_order,id LIMIT 1');
   if(!p)throw httpError(409,'No support priority configured');
   const t=await one(db,"INSERT INTO threads(user_id,subject,priority_id,response_due_at) VALUES($1,$2,$3,now()+$4::int*interval '1 hour') RETURNING id",[req.session.id,subject,p.id,p.response_hours]);
   await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)',[t.id,req.session.id,body]);await audit(db,req.session.id,'thread.created',t.id);return t;
  });res.status(201).json(result);
 });
 app.get('/api/threads/:id',auth,async(req,res)=>{
  const id=uuid(req.params.id),t=await one(pool,'SELECT * FROM threads WHERE id=$1',[id]);
  if(!t||(!canAdmin(req)&&t.user_id!==req.session.id))throw httpError(404,'Conversation not found');
  const thread=canAdmin(req)?t:{id:t.id,subject:t.subject,status:t.status,created_at:t.created_at};
  res.json({thread,...(canAdmin(req)?{notes:(await pool.query('SELECT n.id,n.body,n.created_at,u.name FROM support_notes n JOIN users u ON u.id=n.author_id WHERE n.thread_id=$1 ORDER BY n.created_at LIMIT 200',[id])).rows}:{}),messages:(await pool.query('SELECT m.id,m.body,m.created_at,u.name,u.role FROM messages m JOIN users u ON u.id=m.sender_id WHERE thread_id=$1 ORDER BY m.created_at,m.id LIMIT 500',[id])).rows});
 });
 app.post('/api/threads/:id/messages',auth,async(req,res)=>{
  const id=uuid(req.params.id),body=requiredText(req.body.body,4000);
  await tx(async db=>{
   const t=await one(db,'SELECT * FROM threads WHERE id=$1 FOR UPDATE',[id]);
   if(!t||(!canAdmin(req)&&t.user_id!==req.session.id))throw httpError(404,'Conversation not found');
   if(t.status!=='open')throw httpError(409,'Conversation closed');
   await db.query('INSERT INTO messages(thread_id,sender_id,body) VALUES($1,$2,$3)',[id,req.session.id,body]);
   if(canAdmin(req)){await db.query('UPDATE threads SET first_response_at=COALESCE(first_response_at,now()) WHERE id=$1',[id]);await alert(db,t.user_id,'New support reply',t.subject,'message');}
   await audit(db,req.session.id,'thread.reply',id);
  });res.json({ok:true});
 });
 app.post('/api/admin/threads/:id/status',permit('support.manage'),async(req,res)=>{
  const id=uuid(req.params.id),status=req.body.status;if(!['open','closed'].includes(status))throw httpError(400,'Invalid status');
  await tx(async db=>{const t=await one(db,'UPDATE threads SET status=$2 WHERE id=$1 RETURNING user_id',[id,status]);if(!t)throw httpError(404,'Conversation not found');await audit(db,req.session.id,'thread.status',id,{status});await alert(db,t.user_id,'Support conversation updated','Conversation '+status+'.','message');});res.json({ok:true});
 });
 app.get('/api/admin/support/config',permit('support.manage'),async(req,res)=>{
  const [priorities,staff]=await Promise.all([pool.query('SELECT * FROM support_priorities ORDER BY sort_order,id'),pool.query(`SELECT u.id,u.name FROM users u JOIN staff_assignments a ON a.user_id=u.id AND a.active JOIN staff_roles r ON r.id=a.role_id AND r.active JOIN effective_permissions p ON p.role_id=r.id AND p.permission='support.manage' WHERE u.status<>'suspended' ORDER BY u.name`)]);
  res.json({priorities:priorities.rows,staff:staff.rows});
 });
 app.post('/api/admin/support/priorities',permit('support.configure'),async(req,res)=>{
  const label=requiredText(req.body.label,80),hours=req.body.response_hours,sort=req.body.sort_order,active=req.body.active,id=req.body.id?uuid(req.body.id):null;
  if(!Number.isInteger(hours)||hours<1||hours>720||!Number.isInteger(sort)||sort<0||sort>10000||typeof active!=='boolean')throw httpError(400,'Invalid priority settings');
  const result=await tx(async db=>{
   await db.query('SELECT id FROM support_priorities ORDER BY id FOR UPDATE');
   const r=id?await one(db,'UPDATE support_priorities SET label=$2,response_hours=$3,sort_order=$4,active=$5 WHERE id=$1 RETURNING id',[id,label,hours,sort,active]):await one(db,'INSERT INTO support_priorities(label,response_hours,sort_order,active) VALUES($1,$2,$3,$4) RETURNING id',[label,hours,sort,active]);
   if(!r)throw httpError(404,'Priority missing');if(!await one(db,'SELECT id FROM support_priorities WHERE active LIMIT 1'))throw httpError(409,'At least one priority must remain active');
   await audit(db,req.session.id,'support.priority.saved',r.id);return r;
  });res.json(result);
 });
 app.post('/api/admin/threads/:id/assign',permit('support.manage'),async(req,res)=>{
  const id=uuid(req.params.id),priority=uuid(req.body.priority_id),assigned=req.body.assigned_to?uuid(req.body.assigned_to):null;
  await tx(async db=>{
   const p=await one(db,'SELECT id,response_hours FROM support_priorities WHERE id=$1 AND active',[priority]);if(!p)throw httpError(400,'Inactive priority');
   if(assigned&&!await one(db,`SELECT u.id FROM users u JOIN staff_assignments a ON a.user_id=u.id AND a.active JOIN staff_roles r ON r.id=a.role_id AND r.active JOIN effective_permissions p ON p.role_id=r.id AND p.permission='support.manage' WHERE u.id=$1 AND u.status<>'suspended'`,[assigned]))throw httpError(400,'Invalid support assignee');
   const t=await one(db,"UPDATE threads SET priority_id=$2,assigned_to=$3,response_due_at=created_at+$4::int*interval '1 hour' WHERE id=$1 RETURNING id",[id,priority,assigned,p.response_hours]);
   if(!t)throw httpError(404,'Conversation not found');await audit(db,req.session.id,'support.assigned',id,{priority,assigned});
  });res.json({ok:true});
 });
 app.post('/api/admin/threads/:id/notes',permit('support.manage'),async(req,res)=>{
  const id=uuid(req.params.id),body=requiredText(req.body.body,4000);
  await tx(async db=>{if(!await one(db,'SELECT id FROM threads WHERE id=$1',[id]))throw httpError(404,'Conversation missing');await db.query('INSERT INTO support_notes(thread_id,author_id,body) VALUES($1,$2,$3)',[id,req.session.id,body]);await audit(db,req.session.id,'support.note',id);});res.json({ok:true});
 });
 app.get('/api/news',auth,async(req,res)=>res.json((await pool.query('SELECT id,title,body,published_at FROM newsletters WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 100')).rows));
 app.get('/api/admin/news',permit('newsletter.manage'),async(req,res)=>res.json((await pool.query('SELECT * FROM newsletters ORDER BY created_at DESC LIMIT 100')).rows));
 app.post('/api/admin/news',permit('newsletter.manage'),async(req,res)=>{
  const title=requiredText(req.body.title,160),body=requiredText(req.body.body,20000),id=req.body.id?uuid(req.body.id):null;
  const n=await tx(async db=>{
   const n=id?await one(db,'UPDATE newsletters SET title=$2,body=$3 WHERE id=$1 AND published_at IS NULL AND scheduled_at IS NULL RETURNING id',[id,title,body]):await one(db,'INSERT INTO newsletters(title,body,author_id) VALUES($1,$2,$3) RETURNING id',[title,body,req.session.id]);
   if(!n)throw httpError(409,'Only drafts can be edited');await audit(db,req.session.id,'newsletter.saved',n.id);return n;
  });res.json(n);
 });
 app.post('/api/admin/news/:id/schedule',permit('newsletter.manage'),async(req,res)=>{
  const id=uuid(req.params.id),value=req.body.scheduled_at;
  const date=value===null?null:new Date(value);
  if(date!==null&&(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)||!Number.isFinite(+date)||+date<=Date.now()||+date>Date.now()+366*86400000))throw httpError(400,'Select a future UTC date within one year');
  await tx(async db=>{if(!await one(db,'UPDATE newsletters SET scheduled_at=$2 WHERE id=$1 AND published_at IS NULL RETURNING id',[id,date]))throw httpError(409,'Only drafts may be scheduled');await audit(db,req.session.id,'newsletter.schedule',id,{scheduled_at:date});});res.json({ok:true});
 });
 app.post('/api/admin/news/:id/publish',permit('newsletter.manage'),async(req,res)=>{
  const id=uuid(req.params.id);
  await tx(async db=>{
   if(!await publishNewsletter(db,id,req.session.id))throw httpError(409,'Already published or missing');
  });res.json({ok:true});
 });
 app.get('/api/alerts',auth,async(req,res)=>res.json((await pool.query('SELECT * FROM alerts WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200',[req.session.id])).rows));
 app.post('/api/alerts/read',auth,async(req,res)=>{await pool.query('UPDATE alerts SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid IS NULL OR id=$2)',[req.session.id,req.body.id?uuid(req.body.id):null]);res.json({ok:true})});
 app.get('/api/admin/audit',permit('audit.read'),async (req,res)=>{
  const before=req.query.before===undefined?null:req.query.before;
  if(before!==null&&(typeof before!=='string'||!/^\d{1,19}$/.test(before)||BigInt(before)>9223372036854775807n))throw httpError(400,'Invalid audit cursor');
  const rows=(await pool.query('SELECT a.id,a.action,a.target_id,a.details,a.created_at,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::bigint IS NULL OR a.id<$1) ORDER BY a.id DESC LIMIT 250',[before])).rows;
  if(req.query.format==='csv')return sendCsv(res,'audit-activity',['id','action','target','actor','created_utc','details'],rows.map(r=>[r.id,r.action,r.target_id,r.name,r.created_at.toISOString(),JSON.stringify(r.details)]));
  res.json(rows);
 });
}
