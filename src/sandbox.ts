import type {Database,Row} from './contracts.js';
import type {Request,Response,NextFunction,Express,RequestHandler} from 'express';
import {config} from './config.js';
import {pool,one,tx,audit} from './db.js';
import {auth,permit} from './auth.js';
import {httpError,requiredText,positiveUnits,uuid,hash} from './security.js';

function enabled(req:Request,res:Response,next:NextFunction){if(!config.sandbox)throw httpError(404,'Purchase sandbox disabled');next();}
function member(req:Request,res:Response,next:NextFunction){if(req.session.role!=='member')throw httpError(403,'Member action only');next();}
function bool(v:unknown){if(typeof v!=='boolean')throw httpError(400,'Invalid active flag');return v;}
async function lockWallet(db:Database,id:string){if(!await one(db,'SELECT user_id FROM sandbox_wallets WHERE user_id=$1 FOR UPDATE',[id]))throw httpError(409,'Start the sandbox first');}
async function movement(db:Database,user:string,source:string,destination:string,amount:string,reference:string,actor:string){
 await db.query('INSERT INTO sandbox_journal(user_id,source,destination,amount,reference,actor_id) VALUES($1,$2,$3,$4,$5,$6)',[user,source,destination,positiveUnits(amount),reference,actor]);
}
async function balance(db:Database,id:string){
 const entries=(await db.query(`SELECT k,COALESCE(sum(CASE WHEN j.destination=k THEN j.amount ELSE -j.amount END),0)::text AS balance
 FROM unnest(ARRAY['vault','payment','hold','spent']) k LEFT JOIN sandbox_journal j ON j.user_id=$1 AND (j.source=k OR j.destination=k) GROUP BY k`,[id])).rows;
 return Object.fromEntries(entries.map(x=>[x.k,x.balance]));
}
async function orderLock(db:Database,id:string,user:string|null=null){
 const target=await one(db,'SELECT user_id FROM sandbox_orders WHERE id=$1',[id]);
 if(!target||(user&&target.user_id!==user))throw httpError(404,'Sandbox order not found');
 await lockWallet(db,target.user_id);
 return one(db,'SELECT * FROM sandbox_orders WHERE id=$1 FOR UPDATE',[id]);
}
async function command(req:Request,descriptor:string[],run:(db:Database,id:string,key:string)=>Promise<unknown>){
 const id=req.session.id,key=uuid(req.body.key),fingerprint=hash(JSON.stringify(descriptor));
 return tx(async db=>{
  await lockWallet(db,id);
  const old=await one(db,'SELECT fingerprint,response FROM sandbox_commands WHERE user_id=$1 AND key=$2',[id,key]);
  if(old){if(old.fingerprint!==fingerprint)throw httpError(409,'Command key conflict');return old.response;}
  const response=await run(db,id,key);
  await db.query('INSERT INTO sandbox_commands VALUES($1,$2,$3,$4)',[id,key,fingerprint,JSON.stringify(response)]);
  return response;
 });
}
async function transition(db:Database,o:Row,status:string,actor:string){
 if(o.status!=='held')throw httpError(409,'Order is not held');
 await movement(db,o.user_id,'hold',status==='settled'?'spent':'payment',o.amount,'final:'+o.id,actor);
 await db.query('UPDATE sandbox_orders SET status=$2,updated_at=now() WHERE id=$1',[o.id,status]);
 await audit(db,actor,'sandbox.order.'+status,o.id);
}
export function sandboxRoutes(app:Express,limiter:RequestHandler){
 app.get('/api/sandbox/availability',auth,(req,res)=>res.json({enabled:config.sandbox}));
 app.get('/api/sandbox',enabled,auth,member,async(req,res)=>{
  const id=req.session.id, wallet=await one(pool,'SELECT user_id FROM sandbox_wallets WHERE user_id=$1',[id]);
  const [balances,products,orders,history]=await Promise.all([balance(pool,id),pool.query(`SELECT p.id,p.title,p.description,p.price::text,m.name AS merchant
  FROM sandbox_products p JOIN sandbox_merchants m ON m.id=p.merchant_id WHERE p.active AND m.active ORDER BY p.title LIMIT 200`),
   pool.query(`SELECT o.id,o.product_title,o.merchant_name,o.amount::text,o.status,o.created_at,d.status AS dispute_status,d.reason,d.decision_note
   FROM sandbox_orders o LEFT JOIN sandbox_disputes d ON d.order_id=o.id WHERE o.user_id=$1 ORDER BY o.created_at DESC LIMIT 200`,[id]),
   pool.query('SELECT id,source,destination,amount::text,created_at FROM sandbox_journal WHERE user_id=$1 ORDER BY id DESC LIMIT 200',[id])]);
  res.json({started:!!wallet,balances,products:products.rows,orders:orders.rows,history:history.rows});
 });
 app.post('/api/sandbox/start',enabled,auth,member,limiter,async(req,res)=>{
  await tx(async db=>{
   const r=await one(db,'INSERT INTO sandbox_wallets(user_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING user_id',[req.session.id]);
   if(r){const policy=await one(db,'SELECT initial_credits::text FROM sandbox_policy WHERE id');
    await movement(db,req.session.id,'issuance','vault',policy.initial_credits,'initial:'+req.session.id,req.session.id);
    await audit(db,req.session.id,'sandbox.started',req.session.id);}
  });res.json({ok:true});
 });
 app.post('/api/sandbox/transfer',enabled,auth,member,limiter,async(req,res)=>{
  const amount=positiveUnits(req.body.amount),direction=req.body.direction;
  if(!['vault_to_payment','payment_to_vault'].includes(direction))throw httpError(400,'Invalid direction');
  res.json(await command(req,['transfer',amount,direction],async(db,user,key)=>{
   const [from,to]=direction.split('_to_');await movement(db,user,from,to,amount,'transfer:'+user+':'+key,user);
   return {ok:true};
  }));
 });
 app.post('/api/sandbox/orders',enabled,auth,member,limiter,async(req,res)=>{
  const product=uuid(req.body.product),price=positiveUnits(req.body.price);
  res.status(201).json(await command(req,['purchase',product,price],async(db,user)=>{
   const p=await one(db,`SELECT p.id,p.title,p.price::text,m.name FROM sandbox_products p JOIN sandbox_merchants m ON m.id=p.merchant_id
   WHERE p.id=$1 AND p.active AND m.active FOR SHARE OF p,m`,[product]);
   if(!p||p.price!==price)throw httpError(409,'Catalogue price or availability changed');
   const order=await one(db,'INSERT INTO sandbox_orders(user_id,product_id,product_title,merchant_name,amount) VALUES($1,$2,$3,$4,$5) RETURNING id',[user,product,p.title,p.name,price]);
   await movement(db,user,'payment','hold',price,'hold:'+order.id,user);
   await audit(db,user,'sandbox.order.held',order.id);
   return {id:order.id,status:'held'};
  }));
 });
 app.post('/api/sandbox/orders/:id/cancel',enabled,auth,member,limiter,async(req,res)=>{
  await tx(async db=>{const o=await orderLock(db,uuid(req.params.id),req.session.id);await transition(db,o,'cancelled',req.session.id);});res.json({ok:true});
 });
 app.post('/api/sandbox/orders/:id/dispute',enabled,auth,member,limiter,async(req,res)=>{
  const reason=requiredText(req.body.reason,2000);
  const d=await tx(async db=>{
   const o=await orderLock(db,uuid(req.params.id),req.session.id);
   if(o.status!=='settled')throw httpError(409,'Only settled sandbox orders may be disputed');
   const d=await one(db,'INSERT INTO sandbox_disputes(order_id,reason) VALUES($1,$2) RETURNING id',[o.id,reason]);
   await audit(db,req.session.id,'sandbox.dispute.open',d.id);return d;
  });res.status(201).json(d);
 });
 app.get('/api/admin/sandbox',enabled,permit('sandbox.manage'),async(req,res)=>{
  const [merchants,products,orders,totals]=await Promise.all([pool.query('SELECT * FROM sandbox_merchants ORDER BY name LIMIT 200'),
   pool.query('SELECT * FROM sandbox_products ORDER BY title LIMIT 200'),
   pool.query(`SELECT o.id,o.product_title,o.merchant_name,o.amount::text,o.status,o.created_at,d.id AS dispute_id,d.status AS dispute_status,d.reason,d.decision_note
   FROM sandbox_orders o LEFT JOIN sandbox_disputes d ON d.order_id=o.id ORDER BY o.created_at DESC LIMIT 200`),
   pool.query(`SELECT k,COALESCE(sum(CASE WHEN j.destination=k THEN j.amount ELSE -j.amount END),0)::text AS balance
   FROM unnest(ARRAY['issuance','vault','payment','hold','spent']) k LEFT JOIN sandbox_journal j ON j.source=k OR j.destination=k GROUP BY k`)]);
  res.json({merchants:merchants.rows,products:products.rows,orders:orders.rows,totals:totals.rows});
 });
 app.post('/api/admin/sandbox/merchants',enabled,permit('sandbox.manage'),limiter,async(req,res)=>{
  const name=requiredText(req.body.name,120),active=bool(req.body.active),id=req.body.id?uuid(req.body.id):null;
  const r=await tx(async db=>{const r=id?await one(db,'UPDATE sandbox_merchants SET name=$2,active=$3 WHERE id=$1 RETURNING id',[id,name,active]):await one(db,'INSERT INTO sandbox_merchants(name,active) VALUES($1,$2) RETURNING id',[name,active]);
   if(!r)throw httpError(404,'Sandbox merchant missing');await audit(db,req.session.id,'sandbox.merchant.saved',r.id);return r;});
  res.json(r);
 });
 app.post('/api/admin/sandbox/products',enabled,permit('sandbox.manage'),limiter,async(req,res)=>{
  const title=requiredText(req.body.title,160),description=requiredText(req.body.description,2000),price=positiveUnits(req.body.price),active=bool(req.body.active),id=req.body.id?uuid(req.body.id):null;
  const r=await tx(async db=>{
   const r=id?await one(db,'UPDATE sandbox_products SET title=$2,description=$3,price=$4,active=$5 WHERE id=$1 RETURNING id',[id,title,description,price,active]):await one(db,'INSERT INTO sandbox_products(merchant_id,title,description,price,active) SELECT id,$2,$3,$4,$5 FROM sandbox_merchants WHERE id=$1 RETURNING id',[uuid(req.body.merchant_id),title,description,price,active]);
   if(!r)throw httpError(404,'Sandbox product or merchant missing');await audit(db,req.session.id,'sandbox.product.saved',r.id);return r;
  });res.json(r);
 });
 app.post('/api/admin/sandbox/orders/:id/transition',enabled,permit('sandbox.manage'),limiter,async(req,res)=>{
  const status=req.body.status;if(!['settled','cancelled'].includes(status))throw httpError(400,'Invalid transition');
  await tx(async db=>{await transition(db,await orderLock(db,uuid(req.params.id)),status,req.session.id);});res.json({ok:true});
 });
 app.post('/api/admin/sandbox/disputes/:id/decide',enabled,permit('sandbox.manage'),limiter,async(req,res)=>{
  const id=uuid(req.params.id),decision=req.body.decision,note=requiredText(req.body.note,2000);
  if(!['approved','denied'].includes(decision))throw httpError(400,'Invalid decision');
  await tx(async db=>{
   const d=await one(db,'SELECT order_id FROM sandbox_disputes WHERE id=$1',[id]);if(!d)throw httpError(404,'Dispute not found');
   const o=await orderLock(db,d.order_id);
   const current=await one(db,'SELECT * FROM sandbox_disputes WHERE id=$1 FOR UPDATE',[id]);
   if(current.status!=='open'||o.status!=='settled')throw httpError(409,'Dispute already decided');
   if(decision==='approved'){
    await movement(db,o.user_id,'spent','payment',o.amount,'refund:'+o.id,req.session.id);
    await db.query("UPDATE sandbox_orders SET status='refunded',updated_at=now() WHERE id=$1",[o.id]);
   }
   await db.query('UPDATE sandbox_disputes SET status=$2,decision_note=$3,decided_by=$4,decided_at=now() WHERE id=$1',[id,decision,note,req.session.id]);
   await audit(db,req.session.id,'sandbox.dispute.'+decision,id);
  });res.json({ok:true});
 });
}
