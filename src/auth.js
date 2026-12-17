import {config} from './config.js';
import {pool,one,tx,audit} from './db.js';
import {randomToken,hash,equal,passwordHash,passwordValid,dummyPassword,newMfa,base32,seal,unseal,checkTotp,httpError,requiredText} from './security.js';
const cookieName=config.prod?'__Host-gnp':'gnp';
const cookieOptions={httpOnly:true,secure:config.prod,sameSite:'strict',path:'/',maxAge:8*3600000};
function cookie(req){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
export async function loadSession(req,res,next){
 const token=cookie(req);if(token&&/^[A-Za-z0-9_-]{43}$/.test(token)){
  req.session=await one(pool,`SELECT s.token_hash,s.csrf,s.mfa_verified,u.id,u.email,u.name,u.phone,u.country,u.newsletter,u.role,u.status,(u.mfa_secret IS NOT NULL) AS mfa_enabled FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND expires_at>now()`,[hash(token)]);
 }
 next();
}
export function auth(req,res,next){if(!req.session||req.session.status==='suspended')throw httpError(401,'Sign in required');if(req.session.mfa_enabled&&!req.session.mfa_verified)throw httpError(403,'Complete two-factor sign-in');next();}
export function admin(req,res,next){auth(req,res,()=>{if(req.session.role!=='admin'||!req.session.mfa_enabled||!req.session.mfa_verified)throw httpError(403,'Administrator MFA required');next();});}
export function csrf(req,res,next){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
 if(req.headers.origin!==config.origin)throw httpError(403,'Invalid request origin');
 if(req.session&&(!req.headers['x-csrf-token']||!equal(req.headers['x-csrf-token'],req.session.csrf)))throw httpError(403,'Invalid request token');
 next();
}
export function publicSession(s){if(!s)return null;const {token_hash,...safe}=s;return safe;}
async function sessionFor(db,res,user,mfaVerified=false,previous){
 if(previous)await db.query('DELETE FROM sessions WHERE token_hash=$1',[previous]);
 const token=randomToken(),csrf=randomToken();
 await db.query("INSERT INTO sessions(token_hash,user_id,csrf,mfa_verified,expires_at) VALUES($1,$2,$3,$4,now()+interval '8 hours')",[hash(token),user,csrf,mfaVerified]);
 return {token,csrf};
}
function setSession(res,s){res.cookie(cookieName,s.token,cookieOptions);res.json({csrf:s.csrf});}
export async function consumeMfa(db,user,code,password,requirePassword=true){
 const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[user]);
 if(!u||u.status==='suspended'||!u.mfa_secret||(requirePassword&&!await passwordValid(password,u.password_hash)))throw httpError(403,'Authentication failed');
 const counter=checkTotp(unseal(u.mfa_secret,'mfa:'+user),code,u.mfa_counter);
 if(counter===null)throw httpError(403,'Invalid or already used authenticator code');
 await db.query('UPDATE users SET mfa_counter=$2 WHERE id=$1',[user,counter]);return u;
}
export function authRoutes(app,limiter){
 app.get('/api/session',(req,res)=>res.json({user:publicSession(req.session)}));
 app.post('/api/register',limiter,async(req,res)=>{
  const email=requiredText(req.body.email,254).toLowerCase(),name=requiredText(req.body.name,120);
  const pw=req.body.password;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof pw!=='string'||pw.length<12||pw.length>128)throw httpError(400,'Valid email and 12–128 character password required');
  const p=await passwordHash(pw);
  await tx(async db=>{
   const open=await one(db,"SELECT value FROM settings WHERE key='registration_open'");
   if(open?.value!==true)throw httpError(403,'Registration is currently closed');
   const u=await one(db,'INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id',[email,name,p]);
   if(u) await audit(db,u.id,'member.register',u.id);
  });
  res.status(202).json({message:'Registration request received. Sign in to submit your verification documents.'});
 });
 app.post('/api/login',limiter,async(req,res)=>{
  const email=requiredText(req.body.email,254).toLowerCase();
  const u=await one(pool,'SELECT * FROM users WHERE email=$1',[email]);
  if(!await passwordValid(req.body.password,u?.password_hash||dummyPassword)||!u||u.status==='suspended')throw httpError(401,'Invalid credentials');
  const s=await tx(async db=>{await audit(db,u.id,'auth.password',u.id);return sessionFor(db,res,u.id,false,req.session?.token_hash)});
  setSession(res,s);
 });
 app.post('/api/mfa/login',limiter,async(req,res)=>{
  if(!req.session||!req.session.mfa_enabled)throw httpError(403,'Sign in first');
  const s=await tx(async db=>{await consumeMfa(db,req.session.id,req.body.code,null,false); await audit(db,req.session.id,'auth.mfa',req.session.id);return sessionFor(db,res,req.session.id,true,req.session.token_hash)});
  setSession(res,s);
 });
 app.post('/api/mfa/setup',limiter,auth,async(req,res)=>{
  const id=req.session.id,secret=newMfa();
  await tx(async db=>{
   const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(u.mfa_secret||!await passwordValid(req.body.password,u.password_hash))throw httpError(403,'Authentication failed');
   await db.query('UPDATE users SET mfa_pending=$2 WHERE id=$1',[id,seal(secret,'mfa:'+id)]);
  });
  res.json({secret:base32(secret)});
 });
 app.post('/api/mfa/enable',limiter,auth,async(req,res)=>{
  const id=req.session.id;
  const s=await tx(async db=>{
   const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(u.mfa_secret||!u.mfa_pending)throw httpError(409,'No pending MFA enrollment');
   const counter=checkTotp(unseal(u.mfa_pending,'mfa:'+id),req.body.code);
   if(counter===null)throw httpError(400,'Invalid authenticator code');
   await db.query('UPDATE users SET mfa_secret=mfa_pending,mfa_pending=NULL,mfa_counter=$2 WHERE id=$1',[id,counter]);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await audit(db,id,'auth.mfa_enabled',id);
   return sessionFor(db,res,id,true);
  });setSession(res,s);
 });
 app.post('/api/logout',async(req,res)=>{if(req.session)await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.session.token_hash]);res.clearCookie(cookieName,{path:'/',secure:config.prod,httpOnly:true,sameSite:'strict'}).json({ok:true});});
 app.patch('/api/profile',auth,async(req,res)=>{
  const name=requiredText(req.body.name,120),phone=requiredText(req.body.phone||'',30,0),country=requiredText(req.body.country||'',100,0);
  if(typeof req.body.newsletter!=='boolean')throw httpError(400,'Invalid preference');
  await tx(async db=>{const current=await one(db,'SELECT name,country,status FROM users WHERE id=$1 FOR UPDATE',[req.session.id]);if(current.status==='verified'&&(current.name!==name||current.country!==country))throw httpError(409,'Verified identity fields must be changed through support');await db.query('UPDATE users SET name=$2,phone=$3,country=$4,newsletter=$5 WHERE id=$1',[req.session.id,name,phone,country,req.body.newsletter]);await audit(db,req.session.id,'profile.updated',req.session.id);});
  res.json({ok:true});
 });
}
