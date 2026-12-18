import type {Database,Row} from './contracts.js';
import type {Request,Express,RequestHandler} from 'express';
import {randomUUID} from 'node:crypto';
import {pool,tx,one,audit,alert} from './db.js';
import {auth,consumeMfa,permit} from './auth.js';
import {memberOnly,fresh} from './assurance.js';
import {uuid,hash,positiveUnits,requiredText,seal,unseal,httpError} from './security.js';
import {verified,execute,prepare} from './internal.js';
import {runCommand} from './finance.js';
import {pageOffset} from './membership.js';

function check(ok:unknown){if(!ok)throw httpError(409,'Unavailable or already changed. Check the account, member and approval status.');}
async function lock(db:Database,ids:string[]){await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);}
const proof=(db:Database,req:Request)=>consumeMfa(db,req.session.id,req.body.code,req.body.password);
const partner=async(db:Database,owner:string,number:string)=>one(db,`SELECT u.id,b.id link FROM beneficiaries b JOIN users u ON u.id=b.recipient
 WHERE b.sender=$1 AND u.member_no=$2 AND b.state='confirmed' AND b.vendor_id IS NULL FOR SHARE OF b`,[owner,requiredText(number,16).toUpperCase()]);
const paymentSources={
 request:`SELECT r.id,b.sender owner,b.recipient,r.asset_id,r.amount,b.id link,b.source_account,
  r.state='open' AND r.expires_at>now() valid FROM payment_requests r JOIN beneficiaries b ON b.id=r.link_id`,
 proposal:`SELECT r.id,b.sender owner,b.recipient,r.asset_id,r.amount,b.id link,s.account_id source_account,s.partner_id,
  r.state='pending' AND s.state='active' AND s.mode<>'view' AND r.expires_at>now() valid
  FROM payment_proposals r JOIN account_shares s ON s.id=r.share_id JOIN beneficiaries b ON b.id=r.link_id AND b.sender=s.owner_id`
};
export function sharingRoutes(app:Express,limit:RequestHandler){
 const get=(path:string,fn:(id:string,req:Request)=>Promise<unknown>)=>app.get('/api/'+path,auth,memberOnly,async(req,res)=>res.json(await fn(req.session.id,req)));
 const post=(path:string,fn:(db:Database,id:string,body:Row,req:Request)=>Promise<unknown>)=>app.post('/api/'+path,auth,memberOnly,limit,async(req,res)=>res.json(await tx(db=>fn(db,req.session.id,req.body,req))));
 get('requests',async(user,req)=>(await pool.query(`SELECT r.id,r.memo,r.amount,r.expires_at,
  CASE WHEN r.state='open' AND r.expires_at<=now() THEN 'expired' ELSE r.state END state,
  b.sender=$1 payer,CASE WHEN b.sender=$1 THEN b.source_account END source_account,a.id asset_id,a.symbol,a.scale,a.network,u.member_no
  FROM payment_requests r JOIN beneficiaries b ON b.id=r.link_id JOIN assets a ON a.id=r.asset_id
  JOIN users u ON u.id=CASE WHEN b.sender=$1 THEN b.recipient ELSE b.sender END
  WHERE $1 IN(b.sender,b.recipient) ORDER BY r.created_at DESC,r.id LIMIT 40 OFFSET $2`,[user,pageOffset(req)])).rows);
 post('requests',async(db,user,b,req)=>{
  await proof(db,req);await verified(db,user);
  const link=await one(db,"SELECT sender FROM beneficiaries WHERE id=$1 AND recipient=$2 AND vendor_id IS NULL AND state='confirmed' FOR SHARE",[uuid(b.link),user]);
  check(link&&await one(db,'SELECT id FROM assets WHERE id=$1 AND active',[uuid(b.asset)]));
  const row=await one(db,`INSERT INTO payment_requests(link_id,asset_id,amount,memo,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '7 days') RETURNING id`,[b.link,b.asset,positiveUnits(b.amount),requiredText(b.memo,180)]);
  await audit(db,user,'payment.requested',row.id);
  await alert(db,link.sender,'Payment requested','Review or decline in Payment requests.','funds');
  return row;
 });
 post('requests/:id/close',async(db,user,b,req)=>{
  const r=await one(db,`UPDATE payment_requests p SET state=CASE WHEN b.sender=$2 THEN 'declined' ELSE 'cancelled' END
   FROM beneficiaries b WHERE p.id=$1 AND b.id=p.link_id AND $2 IN(b.sender,b.recipient) AND p.state='open'
   RETURNING p.id,b.sender,b.recipient`,[uuid(req.params.id),user]);
  check(r);await audit(db,user,'request.closed',r.id);
  await alert(db,user===r.sender?r.recipient:r.sender,'Payment request closed','The payment request was closed without payment.','funds');
  return {ok:true};
 });
 for(const [type,source] of Object.entries(paymentSources)){
  const joint=type==='proposal';
  app.post('/api/'+type+'s/:id/pay',auth,memberOnly,limit,async(req,res)=>{
   const user=req.session.id,id=uuid(req.params.id),b=req.body;
   const sql=source+' WHERE r.id=$1 AND b.sender=$2';
   const hint=await one(pool,sql,[id,user]);check(hint);
   const from=joint?hint.source_account:requiredText(b.from,36);
   const fp=hash(JSON.stringify([type,id,from,b.fee]));
   res.json(await runCommand(req,fp,async db=>{
    const r=await one(db,sql+' FOR UPDATE OF r',[id,user]);check(r?.valid);
    if(joint)await verified(db,r.partner_id);
    const route=await prepare(db,{id:user,asset:r.asset_id,from,to:'payment',payee:r.link,recipient:r.recipient});
    const result=await execute(db,route,r.amount,type+':'+id,b.fee);
    const table=joint?'payment_proposals':'payment_requests';
    check(await one(db,"UPDATE "+table+" SET state='paid',posting=$2 WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id",[id,result.id]));
    await audit(db,user,type+'.paid',id,{posting:result.id});
    return result;
   },{internal:true,recipient:hint.recipient,recipients:joint?[hint.partner_id]:[]}));
  });
 }
 get('sharing',async user=>{
  const shares=await pool.query(`SELECT s.id,s.mode,s.state,s.owner_id=$1 mine,p.label,u.member_no,
   CASE WHEN s.state='active' AND member_compliance_ready($1) AND terms_current($1) AND member_compliance_ready(s.owner_id) THEN
    (SELECT json_agg(json_build_object('symbol',a.symbol,'network',a.network,'scale',a.scale,'balance',c.balance::text))
     FROM accounts c JOIN assets a ON a.id=c.asset_id WHERE c.payment_account=p.id) END balances
   FROM account_shares s JOIN payment_accounts p ON p.id=s.account_id JOIN users u ON u.id=CASE WHEN s.owner_id=$1 THEN s.partner_id ELSE s.owner_id END
   WHERE $1 IN(s.owner_id,s.partner_id) AND s.state<>'revoked' ORDER BY s.created_at DESC`,[user]);
  const proposals=await pool.query(`SELECT r.id,r.expires_at,r.asset_id,r.amount,p.label,u.member_no,s.owner_id=$1 mine,a.symbol,a.network,a.scale
   FROM payment_proposals r JOIN account_shares s ON s.id=r.share_id JOIN payment_accounts p ON p.id=s.account_id
   JOIN beneficiaries b ON b.id=r.link_id JOIN users u ON u.id=b.recipient JOIN assets a ON a.id=r.asset_id
   WHERE $1 IN(s.owner_id,s.partner_id) AND s.state='active' AND r.state='pending' AND r.expires_at>now() ORDER BY r.expires_at`,[user]);
  const nominations=await pool.query(`SELECT n.id,n.state,n.owner_id=$1 mine,p.label,u.member_no FROM nominations n JOIN payment_accounts p ON p.id=n.account_id
    JOIN users u ON u.id=CASE WHEN n.owner_id=$1 THEN n.nominee_id ELSE n.owner_id END
    WHERE $1 IN(n.owner_id,n.nominee_id) AND n.state<>'revoked' ORDER BY n.created_at DESC`,[user]);
  return {shares:shares.rows,proposals:proposals.rows,nominations:nominations.rows};
 });
 post('sharing',async(db,user,b,req)=>{
  await proof(db,req);await verified(db,user);
  const account=uuid(b.account),target=await partner(db,user,b.number);
  check(target&&await one(db,'SELECT id FROM payment_accounts WHERE user_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE',[user,account]));
  await verified(db,target.id);
  check(['view','propose','joint','nominate'].includes(b.mode));
  const row=b.mode==='nominate'?
    await one(db,'INSERT INTO nominations(owner_id,account_id,nominee_id) VALUES($1,$2,$3) RETURNING id',[user,account,target.id]):
    await one(db,'INSERT INTO account_shares(owner_id,account_id,partner_id,mode) VALUES($1,$2,$3,$4) RETURNING id',[user,account,target.id,b.mode]);
  await alert(db,target.id,'Account invitation','Review your invitation in Shared accounts.','account');
  await audit(db,user,'sharing.'+b.mode,row.id);
  return row;
 });
 post('sharing/:id',async(db,user,b,req)=>{
  const nomination=b.type==='nomination',id=uuid(req.params.id);
  const table=nomination?'nominations':'account_shares',other=nomination?'nominee_id':'partner_id';
  const sql='SELECT owner_id,'+other+' partner,account_id,state FROM '+table+' WHERE id=$1 AND $2 IN(owner_id,'+other+')';
  const hint=await one(db,sql,[id,user]);check(hint);
  await lock(db,[user,hint.owner_id]);await proof(db,req);
  const r=await one(db,sql+' FOR UPDATE',[id,user]);check(r);
  const accepted=nomination?'accepted':'active';
  const valid=b.state==='revoked'?!['declined','revoked'].includes(r.state):
    user===r.partner&&((r.state==='invited'&&b.state===accepted)||(nomination&&r.state==='accepted'&&b.state==='claimed'));
  check(valid);
  if(b.state!=='revoked')await verified(db,user);
  await db.query('UPDATE '+table+' SET state=$2 WHERE id=$1',[id,b.state]);
  await alert(db,user===r.owner_id?r.partner:r.owner_id,'Account invitation updated','Review the status in Shared accounts.','account');
  await audit(db,user,table+'.'+b.state,id);
  return {ok:true};
 });
 post('proposals',async(db,user,b,req)=>{
  await proof(db,req);await verified(db,user);
  const s=await one(db,"SELECT * FROM account_shares WHERE id=$1 AND partner_id=$2 AND state='active' AND mode<>'view' FOR SHARE",[uuid(b.share),user]);
  check(s);
  const target=await partner(db,s.owner_id,b.number);check(target);
  check(await one(db,'SELECT id FROM assets WHERE id=$1 AND active',[uuid(b.asset)]));
  const r=await one(db,'INSERT INTO payment_proposals(share_id,link_id,asset_id,amount) VALUES($1,$2,$3,$4) RETURNING id',[s.id,target.link,b.asset,positiveUnits(b.amount)]);
  await audit(db,user,'proposal.created',r.id);
  await alert(db,s.owner_id,'Payment proposed','Check the recipient and amount in Shared accounts.','funds');
  return r;
 });
 post('proposals/:id/close',async(db,user,b,req)=>{
  const result=await one(db,`UPDATE payment_proposals r SET state='declined' FROM account_shares s
    WHERE s.id=r.share_id AND r.id=$1 AND $2 IN(s.owner_id,s.partner_id) AND r.state='pending' RETURNING r.id`,[uuid(req.params.id),user]);
  check(result);await audit(db,user,'proposal.closed',result.id);return {ok:true};
 });
 app.get('/api/admin/succession',permit('succession.review'),async(req,res)=>{
  const rows=await pool.query(`SELECT n.id,n.state,n.created_at,u.member_no owner,m.member_no nominee,p.label,
   (SELECT json_agg(json_build_object('id',r.id,'note',encode(r.note,'base64'),'decision',r.decision) ORDER BY r.created_at)
    FROM nomination_reviews r WHERE r.nomination_id=n.id) reviews
   FROM nominations n JOIN users u ON u.id=n.owner_id JOIN users m ON m.id=n.nominee_id JOIN payment_accounts p ON p.id=n.account_id
   WHERE n.state IN ('claimed','reviewed','declined','referred') ORDER BY (n.state IN ('claimed','reviewed')) DESC,n.created_at,n.id LIMIT 40 OFFSET $1`,[pageOffset(req)]);
  for(const row of rows.rows)for(const r of row.reviews||[])r.note=unseal(Buffer.from(r.note,'base64'),'succession:'+r.id).toString();
  res.json(rows.rows);
 });
 app.post('/api/admin/succession/:id',permit('succession.review'),limit,async(req,res)=>{
  const id=uuid(req.params.id),b=req.body;
  await tx(async db=>{
   const actor=await fresh(db,req,'succession.review');
   const r=await one(db,"SELECT * FROM nominations WHERE id=$1 AND state IN ('claimed','reviewed') FOR UPDATE",[id]);check(r&&r.state===b.previous);
   if(await one(db,'SELECT id FROM nomination_reviews WHERE reviewer=$1 AND nomination_id=$2',[actor,id]))throw httpError(403,'Independent reviewer required');
   const state=b.decision==='decline'?'declined':r.state==='claimed'?'reviewed':'referred';
   check(['decline','advance'].includes(b.decision));
   const key=randomUUID();
   await db.query('INSERT INTO nomination_reviews(id,nomination_id,reviewer,decision,note) VALUES($1,$2,$3,$4,$5)',[key,id,actor,state,seal(Buffer.from(requiredText(b.note,500)),'succession:'+key)]);
   await db.query('UPDATE nominations SET state=$2 WHERE id=$1',[id,state]);
   await audit(db,actor,'succession.'+state,id);
   for(const u of [r.owner_id,r.nominee_id])await alert(db,u,'Succession review updated','Check the status in Shared accounts. No funds have moved.','account');
  });res.json({ok:true});
 });
}
