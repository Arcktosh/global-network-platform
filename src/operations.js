import {pool,one,tx,audit} from './db.js';
import {permit} from './auth.js';
import {httpError,requiredText,uuid} from './security.js';
export function operationsRoutes(app){
 app.get('/api/branding',async(req,res)=>res.json(await one(pool,'SELECT display_name,member_label FROM platform_brand WHERE id')));
 app.post('/api/admin/branding',permit('branding.manage'),async(req,res)=>{
  const name=requiredText(req.body.display_name,60),label=requiredText(req.body.member_label,60);
  await tx(async db=>{await db.query('UPDATE platform_brand SET display_name=$1,member_label=$2 WHERE id',[name,label]);await audit(db,req.session.id,'branding.updated',null);});res.json({ok:true});
 });
 app.get('/api/admin/announcements',permit('newsletter.manage'),async(req,res)=>{
  const [audiences,history]=await Promise.all([pool.query(`SELECT a.code,a.label,count(u.id)::int AS recipients FROM announcement_audiences a LEFT JOIN users u ON u.role='member' AND u.status<>'suspended' AND (a.member_status IS NULL OR a.member_status=u.status) WHERE a.active GROUP BY a.code ORDER BY a.label`),pool.query('SELECT id,title,audience_code,recipient_count,created_at FROM announcements ORDER BY created_at DESC LIMIT 200')]);
  res.json({audiences:audiences.rows,history:history.rows});
 });
 app.post('/api/admin/announcements',permit('newsletter.manage'),async(req,res)=>{
  const title=requiredText(req.body.title,160),body=requiredText(req.body.body,2000),audience=requiredText(req.body.audience_code,80),key=uuid(req.body.key);
  const result=await tx(async db=>{
   const a=await one(db,'SELECT * FROM announcement_audiences WHERE code=$1 AND active',[audience]);
   if(!a)throw httpError(400,'Audience unavailable');
   const n=await one(db,'INSERT INTO announcements(id,title,body,audience_code,author_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',[key,title,body,audience,req.session.id]);
   if(!n){const old=await one(db,'SELECT * FROM announcements WHERE id=$1',[key]);if(old.author_id!==req.session.id||old.title!==title||old.body!==body||old.audience_code!==audience)throw httpError(409,'Announcement key conflict');return {id:old.id,recipient_count:old.recipient_count};}
   const r=await db.query("INSERT INTO alerts(user_id,title,body,kind) SELECT id,$1,$2,'update' FROM users WHERE role='member' AND status<>'suspended' AND ($3::text IS NULL OR status=$3)",[title,body,a.member_status]);
   await db.query('UPDATE announcements SET recipient_count=$2 WHERE id=$1',[n.id,r.rowCount]);await audit(db,req.session.id,'announcement.published',n.id,{audience,recipients:r.rowCount});
   return {...n,recipient_count:r.rowCount};
  });res.status(201).json(result);
 });
 app.get('/api/admin/operations',permit('audit.read'),async(req,res)=>res.json(await one(pool,'SELECT * FROM operations_health')));
}
