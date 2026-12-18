import type {Database} from './contracts.js';
import type {Request,Response,NextFunction,Express,RequestHandler} from 'express';
import {registrationData} from './membership.js';
import {config} from './config.js';
import {pool,one,tx,audit} from './db.js';
import {randomToken,hash,equal,passwordHash,passwordValid,dummyPassword,newMfa,base32,seal,unseal,checkTotp,httpError,requiredText,uuid} from './security.js';
import {validateEmail,validatePassword,issueToken,tokenRoutes} from './account-tokens.js';
import {securityNotice} from './mail.js';
const cookieName=config.prod?'__Host-gnp':'gnp';
const cookieOptions:import('express').CookieOptions={httpOnly:true,secure:config.prod,sameSite:'strict',path:'/',maxAge:8*3600000};
function cookie(req:Request){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
export async function loadSession(req:Request,res:Response,next:NextFunction){
 const token=cookie(req);if(token&&/^[A-Za-z0-9_-]{43}$/.test(token)){
  req.session=await one(pool,`SELECT s.id AS session_id,s.token_hash,s.csrf,s.mfa_verified,s.mfa_method,s.recovery_only,u.id,u.member_no,EXISTS(SELECT FROM member_freezes WHERE member_id=u.id AND released_at IS NULL) spending_frozen,u.email,u.name,u.phone,u.country,u.locale,u.newsletter,u.role,u.status,(u.email_verified_at IS NOT NULL) AS email_verified,(u.mfa_secret IS NOT NULL) AS mfa_enabled,u.mfa_recovery_required,EXISTS(SELECT 1 FROM passkeys pk WHERE pk.user_id=u.id) AS passkey_enrolled,r.label AS staff_role,COALESCE(r.active AND sa.active,false) AS staff_active,ARRAY(SELECT rp.permission FROM effective_permissions rp WHERE rp.role_id=r.id AND r.active AND sa.active) AS permissions
  FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN staff_assignments sa ON sa.user_id=u.id LEFT JOIN staff_roles r ON r.id=sa.role_id
  WHERE s.token_hash=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND (s.mfa_verified OR s.recovery_only OR u.mfa_secret IS NULL OR s.created_at>now()-interval '5 minutes')`,[hash(token)]);
  if(req.session)await pool.query("UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1 AND last_seen_at<now()-interval '1 minute'",[req.session.token_hash]);
 }
 next();
}
// Call after locking the user when a request may have waited behind a revocation.
export async function requireLiveSession(db:Database,req:Request){
 if(!await one(db,`SELECT id FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()
  AND last_seen_at>clock_timestamp()-interval '30 minutes' AND (mfa_verified OR recovery_only OR created_at>clock_timestamp()-interval '5 minutes') FOR SHARE`,
  [req.session.id,req.session.token_hash]))throw httpError(401,'Sign in again');
}
export function signedIn(req:Request){if(!req.session||req.session.status==='suspended'||(req.session.role==='admin'&&!req.session.staff_active))throw httpError(401,'Sign in required');}
export function auth(req:Request,res:Response,next:NextFunction){signedIn(req);if(req.session.recovery_only||req.session.mfa_recovery_required)throw httpError(403,'Complete authenticator recovery');if(req.session.mfa_enabled&&(!req.session.mfa_verified||(req.session.passkey_enrolled&&req.session.mfa_method!=='passkey')))throw httpError(403,'Complete two-factor sign-in');next();}
export function hasPermission(req:Request,permission:string){return req.session?.role==='admin'&&req.session.staff_active&&req.session.mfa_enabled&&req.session.mfa_verified&&(!req.session.passkey_enrolled||req.session.mfa_method==='passkey')&&!req.session.recovery_only&&!req.session.mfa_recovery_required&&req.session.permissions.includes(permission);}
export function admin(req:Request,res:Response,next:NextFunction){auth(req,res,()=>{if(req.session.role!=='admin'||!req.session.mfa_enabled||!req.session.mfa_verified)throw httpError(403,'Administrator MFA required');next();});}
export const permit=(permission:string):RequestHandler=>(req,res,next)=>admin(req,res,()=>{if(!hasPermission(req,permission))throw httpError(403,'Permission denied');next();});
export function csrf(req:Request,res:Response,next:NextFunction){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
 if(req.headers.origin!==config.origin)throw httpError(403,'Invalid request origin');
 if(req.session&&(typeof req.headers['x-csrf-token']!=='string'||!equal(req.headers['x-csrf-token'],req.session.csrf)))throw httpError(403,'Invalid request token');
 next();
}
export function publicSession(s:import('./contracts.js').Session|undefined){if(!s||s.status==='suspended'||(s.role==='admin'&&!s.staff_active))return null;const {token_hash,...safe}=s;return {...safe,sandbox_enabled:config.sandbox,passkeys_available:config.passkeys};}
export async function sessionFor(db:Database,req:Request,user:string,mfaVerified=false,previous?:string|null,recovery=false,method=mfaVerified?'totp':'password'){
 if(previous)await db.query('DELETE FROM sessions WHERE token_hash=$1',[previous]);
 const token=randomToken(),csrf=randomToken();
 await db.query("INSERT INTO sessions(token_hash,user_id,csrf,mfa_verified,expires_at,user_agent,recovery_only,mfa_method) VALUES($1,$2,$3,$4,now()+interval '8 hours',$5,$6,$7)",[hash(token),user,csrf,mfaVerified,String(req.headers['user-agent']||'Unknown').slice(0,300),recovery,method]);
 return {token,csrf};
}
export function setSession(res:Response,s:import('./contracts.js').SessionTokens,extras={}){res.cookie(cookieName,s.token,cookieOptions);res.json({csrf:s.csrf,...extras});}
export async function consumeMfa(db:Database,user:string,code:unknown,password:unknown,requirePassword=true){
 const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[user]);
 if(!u||u.status==='suspended'||u.mfa_recovery_required||!u.mfa_secret||(requirePassword&&!await passwordValid(password,u.password_hash)))throw httpError(403,'Authentication failed');
 const counter=checkTotp(unseal(u.mfa_secret,'mfa:'+user),code,u.mfa_counter);
 if(counter===null)throw httpError(403,'Invalid or already used authenticator code');
 await db.query('UPDATE users SET mfa_counter=$2 WHERE id=$1',[user,counter]);return u;
}
export async function throttle(key:string,maximum=10){
 const r=await one(pool,`INSERT INTO auth_throttle(key) VALUES($1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_throttle.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_throttle.attempts+1 END,window_started_at=CASE WHEN auth_throttle.window_started_at<now()-interval '15 minutes' THEN now() ELSE auth_throttle.window_started_at END RETURNING attempts`,[hash(key)]);
 if(r.attempts>maximum)throw httpError(429,'Too many attempts. Please try again later.');
}
async function rotateCodes(db:Database,user:string){
 await db.query('DELETE FROM recovery_codes WHERE user_id=$1',[user]);
 const codes=Array.from({length:8},()=>randomToken());
 for(const code of codes)await db.query('INSERT INTO recovery_codes(user_id,code_hash) VALUES($1,$2)',[user,hash(code)]);
 return codes;
}
export function authRoutes(app:Express,limiter:RequestHandler){
 tokenRoutes(app,limiter,auth);
 app.get('/api/session',(req,res)=>res.json({user:publicSession(req.session)}));
 app.post('/api/register',limiter,async(req,res)=>{
  const email=validateEmail(req.body.email),name=requiredText(req.body.name,120),p=await passwordHash(validatePassword(req.body.password));
  await tx(async db=>{
   const save=await registrationData(db,req.body);
   const open=await one(db,"SELECT value FROM settings WHERE key='registration_open'");
   if(open?.value!==true)throw httpError(403,'Registration is currently closed');
   // Reserve pending staff invitation addresses against public registration.
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[email]);
   const invited=await one(db,'SELECT id FROM staff_invites WHERE email=$1 AND used_at IS NULL AND expires_at>now()',[email]);
   if(invited)return;
   const u=await one(db,'INSERT INTO users(email,name,password_hash,locale) SELECT $1,$2,$3,default_locale FROM platform_brand WHERE id ON CONFLICT(email) DO NOTHING RETURNING id,email',[email,name,p]);
   if(u){await save(u.id);await issueToken(db,u,'verify_email');await audit(db,u.id,'member.register',u.id);}
  });
  res.status(202).json({message:'Registration received. Sign in to submit documents and check your email to verify ownership.'});
 });
 app.post('/api/login',limiter,async(req,res)=>{
  const email=validateEmail(req.body.email);
  await throttle('password:'+email);
  const u=await one(pool,'SELECT * FROM users WHERE email=$1',[email]);
  if(!await passwordValid(req.body.password,u?.password_hash||dummyPassword)||!u||u.status==='suspended')throw httpError(401,'Invalid credentials');
  const s=await tx(async db=>{
   const current=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[u.id]);
   if(current.password_hash!==u.password_hash||current.status==='suspended')throw httpError(401,'Invalid credentials');
   if(current.role==='admin'&&!await one(db,'SELECT 1 FROM staff_assignments a JOIN staff_roles r ON r.id=a.role_id WHERE a.user_id=$1 AND a.active AND r.active',[current.id]))throw httpError(401,'Invalid credentials');
   await audit(db,u.id,'auth.password',u.id);return sessionFor(db,req,u.id,false,req.session?.token_hash)
  });
  setSession(res,s);
 });
 app.post('/api/mfa/login',limiter,async(req,res)=>{
  signedIn(req);if(!req.session.mfa_enabled||req.session.recovery_only||req.session.mfa_recovery_required||req.session.mfa_verified)throw httpError(403,'Sign in first');
  await throttle('mfa:'+req.session.id);
  const s=await tx(async db=>{await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[req.session.id]);await requireLiveSession(db,req);if(await one(db,'SELECT id FROM passkeys WHERE user_id=$1 LIMIT 1',[req.session.id]))throw httpError(403,'Use your enrolled passkey or a recovery code');await consumeMfa(db,req.session.id,req.body.code,null,false); await audit(db,req.session.id,'auth.mfa',req.session.id);return sessionFor(db,req,req.session.id,true,req.session.token_hash)});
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
 async function finishEnroll(req:Request,res:Response,recovery:boolean){
  const id=req.session.id;
  const result=await tx(async db=>{
   const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(u.status==='suspended'||!u.mfa_pending||(recovery?!u.mfa_recovery_required:!!u.mfa_secret))throw httpError(409,'No pending MFA enrollment');
   const counter=checkTotp(unseal(u.mfa_pending,'mfa:'+id),req.body.code);
   if(counter===null)throw httpError(400,'Invalid authenticator code');
   await db.query('UPDATE users SET mfa_secret=mfa_pending,mfa_pending=NULL,mfa_counter=$2,mfa_recovery_required=false WHERE id=$1',[id,counter]);
   const codes=await rotateCodes(db,id);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await audit(db,id,recovery?'auth.mfa_recovered':'auth.mfa_enabled',id);
   await securityNotice(db,u,'Authenticator configured','Your account authenticator was configured and previous sessions were revoked. Contact support if you did not request this.');
   return {s:await sessionFor(db,req,id,true),codes};
  });setSession(res,result.s,{recoveryCodes:result.codes});
 }
 app.post('/api/mfa/enable',limiter,auth,(req,res)=>finishEnroll(req,res,false));
 app.post('/api/mfa/recovery/start',limiter,async(req,res)=>{
  signedIn(req);if(!req.session.mfa_enabled||req.session.mfa_verified||req.session.recovery_only)throw httpError(403,'Password sign-in required');
  await throttle('mfa:'+req.session.id);
  const id=req.session.id,code=requiredText(req.body.code,43,43);
  const s=await tx(async db=>{
   const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(!u||u.status==='suspended'||!u.mfa_secret)throw httpError(403,'Authentication failed');
   await requireLiveSession(db,req);
   const matched=await one(db,'UPDATE recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING user_id',[id,hash(code)]);
   if(!matched)throw httpError(403,'Invalid or already used recovery code');
   await db.query('UPDATE users SET mfa_recovery_required=true,mfa_pending=NULL WHERE id=$1',[id]);
   await db.query('DELETE FROM passkeys WHERE user_id=$1',[id]);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await audit(db,id,'auth.mfa_recovery_started',id);
   await securityNotice(db,u,'Authenticator recovery initiated','A recovery code was used and previous sessions were revoked. Contact support immediately if this was not you.');
   return sessionFor(db,req,id,false,null,true);
  });setSession(res,s);
 });
 app.post('/api/mfa/recovery/setup',limiter,async(req,res)=>{
  signedIn(req);if(!req.session.recovery_only)throw httpError(403,'Recovery session required');
  const id=req.session.id,secret=newMfa();
  await tx(async db=>{const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(!u.mfa_recovery_required||!await passwordValid(req.body.password,u.password_hash))throw httpError(403,'Authentication failed');
   await db.query('UPDATE users SET mfa_pending=$2 WHERE id=$1',[id,seal(secret,'mfa:'+id)]);
  });res.json({secret:base32(secret)});
 });
 app.post('/api/mfa/recovery/finish',limiter,async(req,res)=>{signedIn(req);if(!req.session.recovery_only)throw httpError(403,'Recovery session required');return finishEnroll(req,res,true);});
 app.post('/api/mfa/recovery-codes',limiter,auth,async(req,res)=>{
  const codes=await tx(async db=>{const u=await consumeMfa(db,req.session.id,req.body.code,req.body.password);const codes=await rotateCodes(db,u.id);await audit(db,u.id,'auth.recovery_codes_rotated',u.id);await securityNotice(db,u,'Recovery codes replaced','Your previous recovery codes have been invalidated.');return codes;});res.json({recoveryCodes:codes});
 });
 app.post('/api/account/password',limiter,auth,async(req,res)=>{
  const p=await passwordHash(validatePassword(req.body.new_password));
  await tx(async db=>{
   const id=req.session.id,u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(u.mfa_secret)await consumeMfa(db,id,req.body.code,req.body.password);
   else if(!await passwordValid(req.body.password,u.password_hash))throw httpError(403,'Authentication failed');
   await db.query('UPDATE users SET password_hash=$2,password_changed_at=now(),mfa_pending=NULL WHERE id=$1',[id,p]);
   await db.query("UPDATE account_tokens SET used_at=now() WHERE user_id=$1 AND purpose='password_reset' AND used_at IS NULL",[id]);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[id]);await audit(db,id,'account.password_changed',id);
   await securityNotice(db,u,'Password changed','Your password changed and all previous sessions were revoked.');
  });res.clearCookie(cookieName,{path:'/',secure:config.prod,httpOnly:true,sameSite:'strict'}).json({ok:true});
 });
 app.get('/api/account/sessions',auth,async(req,res)=>{
  const rows=(await pool.query("SELECT id,created_at,last_seen_at,expires_at,user_agent,(token_hash=$2) AS current FROM sessions WHERE user_id=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' ORDER BY last_seen_at DESC",[req.session.id,req.session.token_hash])).rows;
  res.json(rows);
 });
 app.post('/api/account/sessions/revoke',limiter,auth,async(req,res)=>{
  const id=req.body.id?uuid(req.body.id):null;
  await tx(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[req.session.id]);
   if(req.session.mfa_enabled)await requireLiveSession(db,req);
   await db.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2 AND ($3::uuid IS NULL OR id=$3)',[req.session.id,req.session.token_hash,id]);
   await audit(db,req.session.id,'auth.sessions_revoked',id||req.session.id);
  });res.json({ok:true});
 });
 app.post('/api/logout',async(req,res)=>{if(req.session)await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.session.token_hash]);res.clearCookie(cookieName,{path:'/',secure:config.prod,httpOnly:true,sameSite:'strict'}).json({ok:true});});
 app.patch('/api/profile',auth,async(req,res)=>{
  const name=requiredText(req.body.name,120),phone=requiredText(req.body.phone||'',30,0),country=requiredText(req.body.country||'',100,0);
  if(typeof req.body.newsletter!=='boolean')throw httpError(400,'Invalid preference');
  await tx(async db=>{const current=await one(db,'SELECT name,country,status FROM users WHERE id=$1 FOR UPDATE',[req.session.id]);if(current.status==='verified'&&(current.name!==name||current.country!==country))throw httpError(409,'Verified identity fields must be changed through support');await db.query('UPDATE users SET name=$2,phone=$3,country=$4,newsletter=$5 WHERE id=$1',[req.session.id,name,phone,country,req.body.newsletter]);await audit(db,req.session.id,'profile.updated',req.session.id);});
  res.json({ok:true});
 });
 app.get('/api/account/notifications',auth,async(req,res)=>res.json((await pool.query('SELECT t.code,t.label,t.description,COALESCE(p.email_enabled,t.default_enabled) AS email_enabled FROM notification_types t LEFT JOIN notification_preferences p ON p.kind=t.code AND p.user_id=$1 WHERE t.active ORDER BY t.label',[req.session.id])).rows));
 app.patch('/api/account/notifications',auth,async(req,res)=>{
  if(!req.body.preferences||typeof req.body.preferences!=='object'||Array.isArray(req.body.preferences))throw httpError(400,'Invalid preferences');
  await tx(async db=>{
   for(const [kind,enabled] of Object.entries(req.body.preferences)){
    if(typeof enabled!=='boolean'||!await one(db,'SELECT code FROM notification_types WHERE code=$1 AND active',[kind]))throw httpError(400,'Invalid preference');
    await db.query('INSERT INTO notification_preferences(user_id,kind,email_enabled) VALUES($1,$2,$3) ON CONFLICT(user_id,kind) DO UPDATE SET email_enabled=EXCLUDED.email_enabled',[req.session.id,kind,enabled]);
   }await audit(db,req.session.id,'notifications.preferences',req.session.id);
  });res.json({ok:true});
 });
}
