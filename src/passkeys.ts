import type {Database} from './contracts.js';
import type {Request,Express,RequestHandler} from 'express';
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {config} from './config.js';
import {pool,one,tx,audit} from './db.js';
import {auth,signedIn,consumeMfa,sessionFor,setSession,throttle} from './auth.js';
import {securityNotice} from './mail.js';
import {httpError,requiredText,uuid} from './security.js';
function available(){if(!config.passkeys)throw httpError(403,'Passkeys require the configured secure origin');}
function incomplete(req:Request){
 available();signedIn(req);
 if(!req.session.mfa_enabled||req.session.mfa_verified||req.session.recovery_only||req.session.mfa_recovery_required||!req.session.passkey_enrolled)throw httpError(403,'Password sign-in and an enrolled passkey are required');
}
async function validSession(db:Database,req:Request){
 const id=req.session.id;
 const u=await one(db,'SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
 if(!u||u.status==='suspended'||u.mfa_recovery_required||!u.mfa_secret||!await one(db,"SELECT id FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND NOT recovery_only",[req.session.token_hash,id]))throw httpError(403,'Session no longer eligible');
 if(u.role==='admin'&&!await one(db,'SELECT a.user_id FROM staff_assignments a JOIN staff_roles r ON r.id=a.role_id WHERE a.user_id=$1 AND a.active AND r.active',[id]))throw httpError(403,'Staff access revoked');
 return u;
}
async function saveChallenge(db:Database,req:Request,purpose:string,options:{challenge:string},label:string|null=null){
 await db.query(`INSERT INTO passkey_challenges(session_hash,purpose,challenge,label,expires_at) VALUES($1,$2,$3,$4,now()+interval '2 minutes')
 ON CONFLICT(session_hash,purpose) DO UPDATE SET challenge=EXCLUDED.challenge,label=EXCLUDED.label,expires_at=EXCLUDED.expires_at`,[req.session.token_hash,purpose,options.challenge,label]);
}
async function take(req:Request,purpose:string){
 // Consume before parsing or verifying; a failed or replayed ceremony must restart.
 const c=await one(pool,'DELETE FROM passkey_challenges WHERE session_hash=$1 AND purpose=$2 RETURNING challenge,label,expires_at',[req.session.token_hash,purpose]);
 if(!c||+new Date(c.expires_at)<=Date.now())throw httpError(409,'Passkey challenge expired or already used');
 return c;
}
const settings={expectedOrigin:config.origin,expectedRPID:config.rpID,requireUserVerification:true};
function invalid(){return httpError(403,'Passkey verification failed');}
export function passkeyRoutes(app:Express,limiter:RequestHandler){
 app.get('/api/account/passkeys',auth,async(req,res)=>res.json({available:config.passkeys,credentials:(await pool.query('SELECT id,label,device_type,backed_up,created_at,last_used_at FROM passkeys WHERE user_id=$1 ORDER BY created_at',[req.session.id])).rows}));
 app.post('/api/account/passkeys/register/options',limiter,auth,async(req,res)=>{
  available();const label=requiredText(req.body.label,80);await throttle('passkey-register:'+req.session.id);
  const options=await tx(async db=>{
   await validSession(db,req);
   const u=await consumeMfa(db,req.session.id,req.body.code,req.body.password);
   if(!u.email_verified_at)throw httpError(403,'Verify your email before enrolling a passkey');
   const existing=(await db.query('SELECT credential_id FROM passkeys WHERE user_id=$1',[u.id])).rows;
   if(existing.length>=10)throw httpError(409,'Maximum ten passkeys');
   const opts=await generateRegistrationOptions({rpName:'Global Network Platform',rpID:config.rpID,userID:Buffer.from(u.id),userName:u.email,userDisplayName:u.name,timeout:120000,attestationType:'none',excludeCredentials:existing.map(k=>({id:k.credential_id})),authenticatorSelection:{residentKey:'required',userVerification:'required'},supportedAlgorithmIDs:[-7,-257,-8]});
   await saveChallenge(db,req,'register',opts,label);return opts;
  });res.json(options);
 });
 app.post('/api/account/passkeys/register/verify',limiter,auth,async(req,res)=>{
  available();const c=await take(req,'register');let result;
  try{result=await verifyRegistrationResponse({response:req.body,expectedChallenge:c.challenge,...settings,supportedAlgorithmIDs:[-7,-257,-8]});}catch{throw invalid();}
  if(!result.verified||!result.registrationInfo.userVerified)throw invalid();
  const info=result.registrationInfo,cred=info.credential;
  const s=await tx(async db=>{
   const u=await validSession(db,req);
   const count=await one(db,'SELECT count(*)::int n FROM passkeys WHERE user_id=$1',[u.id]);if(count.n>=10)throw httpError(409,'Maximum ten passkeys');
   await db.query('INSERT INTO passkeys(user_id,credential_id,public_key,counter,label,device_type,backed_up) VALUES($1,$2,$3,$4,$5,$6,$7)',[u.id,cred.id,Buffer.from(cred.publicKey),cred.counter,c.label,info.credentialDeviceType,info.credentialBackedUp]);
   await db.query('DELETE FROM sessions WHERE user_id=$1',[u.id]);await audit(db,u.id,'auth.passkey_registered',u.id);
   await securityNotice(db,u,'Passkey added','A passkey was added. Future sign-ins require it or account recovery. Previous sessions were revoked.');
   return sessionFor(db,req,u.id,true,null,false,'passkey');
  });setSession(res,s);
 });
 app.post('/api/mfa/passkey/options',limiter,async(req,res)=>{
  incomplete(req);await throttle('passkey-login:'+req.session.id);
  const opts=await tx(async db=>{
   await validSession(db,req);
   const keys=(await db.query('SELECT credential_id FROM passkeys WHERE user_id=$1',[req.session.id])).rows;
   if(!keys.length)throw invalid();
   const opts=await generateAuthenticationOptions({rpID:config.rpID,timeout:120000,userVerification:'required',allowCredentials:keys.map(k=>({id:k.credential_id}))});
   await saveChallenge(db,req,'authenticate',opts);return opts;
  });res.json(opts);
 });
 app.post('/api/mfa/passkey/verify',limiter,async(req,res)=>{
  incomplete(req);const c=await take(req,'authenticate');
  const s=await tx(async db=>{
   const u=await validSession(db,req);
   if(typeof req.body?.id!=='string'||req.body.id.length>2048)throw invalid();
   const k=await one(db,'SELECT * FROM passkeys WHERE credential_id=$1 AND user_id=$2 FOR UPDATE',[req.body.id,u.id]);if(!k)throw invalid();
   if(req.body.response?.userHandle&&req.body.response.userHandle!==Buffer.from(u.id).toString('base64url'))throw invalid();
   let result;try{result=await verifyAuthenticationResponse({response:req.body,expectedChallenge:c.challenge,...settings,credential:{id:k.credential_id,publicKey:new Uint8Array(k.public_key),counter:Number(k.counter)}});}catch{throw invalid();}
   if(!result.verified||!result.authenticationInfo.userVerified||result.authenticationInfo.credentialDeviceType!==k.device_type)throw invalid();
   await db.query('UPDATE passkeys SET counter=$2,last_used_at=now(),backed_up=$3 WHERE id=$1',[k.id,result.authenticationInfo.newCounter,result.authenticationInfo.credentialBackedUp]);
   await audit(db,u.id,'auth.passkey_verified',k.id);return sessionFor(db,req,u.id,true,req.session.token_hash,false,'passkey');
  });setSession(res,s);
 });
 app.post('/api/account/passkeys/:id/remove',limiter,auth,async(req,res)=>{
  const id=uuid(req.params.id);
  const s=await tx(async db=>{
   await validSession(db,req);
   const u=await consumeMfa(db,req.session.id,req.body.code,req.body.password);
   if(!await one(db,'DELETE FROM passkeys WHERE id=$1 AND user_id=$2 RETURNING id',[id,u.id]))throw httpError(404,'Passkey not found');
   await db.query('DELETE FROM sessions WHERE user_id=$1',[u.id]);await audit(db,u.id,'auth.passkey_removed',id);
   await securityNotice(db,u,'Passkey removed','A passkey was removed and previous sessions were revoked.');
   const remaining=await one(db,'SELECT id FROM passkeys WHERE user_id=$1 LIMIT 1',[u.id]);
   return sessionFor(db,req,u.id,true,null,false,remaining?'passkey':'totp');
  });setSession(res,s);
 });
}
