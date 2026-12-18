import type {Database} from './contracts.js';
import type {Express,RequestHandler} from 'express';
import {pool,one,tx,audit,alert} from './db.js';
import {auth,consumeMfa} from './auth.js';
import {memberOnly} from './assurance.js';
import {verified} from './internal.js';
import {uuid,positiveUnits,httpError,requiredText,hash} from './security.js';
import {pageOffset} from './membership.js';

const cart=`SELECT i.id,i.title,i.price,x.quantity,i.vendor_id,i.asset_id,v.business_name,v.user_id seller,b.id link,
 a.symbol,a.network,a.scale,(i.retired_at IS NULL AND a.active AND b.id IS NOT NULL AND v.state='approved') available
 FROM basket_items x JOIN catalog_items i ON i.id=x.item_id JOIN assets a ON a.id=i.asset_id
 JOIN vendor_profiles v ON v.id=i.vendor_id LEFT JOIN beneficiaries b ON b.sender=x.member_id AND b.vendor_id=v.id
 AND b.recipient=v.user_id AND b.state='confirmed' WHERE x.member_id=$1 ORDER BY i.id`;
const digest=(rows:import('pg').QueryResultRow[])=>hash(JSON.stringify(rows.map(x=>[x.id,x.quantity,x.price,x.link])));
function check(ok:unknown){if(!ok)throw httpError(409,'Order unavailable or changed. Refresh and review the details.');}
export async function subscriptionItem(db:Database,item:string,link:string,asset:string,cap:string){
 const product=await one(db,`SELECT i.*,b.recipient FROM catalog_items i JOIN beneficiaries b ON b.vendor_id=i.vendor_id
  WHERE i.id=$1 AND b.id=$2 AND i.asset_id=$3 AND i.subscription AND i.retired_at IS NULL AND i.price=$4 FOR SHARE OF i`,[item,link,asset,cap]);
 check(product);
 return product;
}
export function orderRoutes(app:Express,limit:RequestHandler){
 app.get('/api/cart',auth,memberOnly,async(req,res)=>{
  const rows=(await pool.query(cart,[req.session.id])).rows;
  res.json({rows,digest:digest(rows)});
 });
 app.post('/api/cart/:item/quantity',auth,memberOnly,limit,async(req,res)=>{
  const id=req.session.id,item=uuid(req.params.item),n=req.body.quantity;
  if(!Number.isInteger(n)||n<0||n>1000)throw httpError(400,'Choose 0 to 1000 units');
  await tx(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[id]);
   if(!n)return db.query('DELETE FROM basket_items WHERE member_id=$1 AND item_id=$2',[id,item]);
   const row=await one(db,`SELECT i.* FROM catalog_items i JOIN vendor_profiles v ON v.id=i.vendor_id JOIN assets a ON a.id=i.asset_id
    JOIN beneficiaries b ON b.sender=$2 AND b.vendor_id=v.id AND b.state='confirmed' AND b.recipient=v.user_id
    WHERE i.id=$1 AND i.retired_at IS NULL AND v.state='approved' AND a.active`,[item,id]);
   check(row);
   const rows=(await db.query(cart,[id])).rows.filter(x=>x.id!==item);
   if(rows.length>=30||rows.some(x=>x.vendor_id!==row.vendor_id||x.asset_id!==row.asset_id))throw httpError(409,'Check out or clear the cart before changing vendor or currency. Maximum 30 items.');
   await db.query('INSERT INTO basket_items VALUES($1,$2,$3) ON CONFLICT(member_id,item_id) DO UPDATE SET quantity=excluded.quantity',[id,item,n]);
  });res.json({ok:true});
 });
 app.post('/api/cart/checkout',auth,memberOnly,limit,async(req,res)=>{
  const user=req.session.id,key=uuid(req.body.key);
  await tx(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user]);
   const existing=await one(db,'SELECT id,cart_digest FROM vendor_invoices WHERE id=$1 AND payer_id=$2',[key,user]);
   if(existing){check(existing.cart_digest&&existing.cart_digest===req.body.digest);return;}
   const rows=(await db.query(cart+' FOR SHARE OF i,v',[user])).rows,first=rows[0];
   check(first&&rows.every(x=>x.available&&x.vendor_id===first.vendor_id&&x.asset_id===first.asset_id)&&digest(rows)===req.body.digest);
   check(await one(db,"SELECT id FROM beneficiaries WHERE id=$1 AND state='confirmed' FOR SHARE",[first.link]));
   await verified(db,user);await verified(db,first.seller);
   const total=positiveUnits(String(rows.reduce((s,x)=>s+BigInt(x.quantity)*BigInt(x.price),0n)));
   await db.query(`INSERT INTO vendor_invoices(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at,cart_digest)
    VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 day',$8)`,[key,first.vendor_id,user,first.link,first.asset_id,total,'Cart · '+rows.length+' listings',req.body.digest]);
   await db.query('INSERT INTO order_lines SELECT $1,i.id,b.quantity,i.price FROM basket_items b JOIN catalog_items i ON i.id=b.item_id WHERE b.member_id=$2',[key,user]);
   await db.query('DELETE FROM basket_items WHERE member_id=$1',[user]);
   await audit(db,user,'cart.checked_out',key);
   await alert(db,first.seller,'Store order created','Confirm payment before fulfilling the order.','funds');
  });res.status(201).json({id:key});
 });
 app.get('/api/store-orders',auth,memberOnly,async(req,res)=>{
  const rows=await pool.query(`SELECT i.id,i.created_at,i.amount,i.subscription_plan,a.symbol,a.network,a.scale,v.business_name,
   v.user_id=$1 selling,u.member_no customer,
   CASE WHEN r.id IS NOT NULL THEN 'refunded' WHEN i.cancelled_at IS NOT NULL THEN 'cancelled'
    WHEN i.posting IS NULL THEN CASE WHEN i.expires_at>now() THEN 'unpaid' ELSE 'expired' END
    WHEN EXISTS(SELECT FROM order_events WHERE invoice_id=i.id AND stage='received') THEN 'received'
    WHEN EXISTS(SELECT FROM order_events WHERE invoice_id=i.id AND stage='fulfilled') THEN 'fulfilled'
    WHEN EXISTS(SELECT FROM order_events WHERE invoice_id=i.id AND stage='accepted') THEN 'accepted' ELSE 'paid' END stage,
   (SELECT json_agg(json_build_object('title',p.title,'price',l.unit_price::text,'quantity',l.quantity))
     FROM order_lines l JOIN catalog_items p ON p.id=l.item_id WHERE l.invoice_id=i.id) lines,
   (SELECT json_agg(json_build_object('stage',e.stage,'note',e.note,'time',e.created_at) ORDER BY e.created_at)
     FROM order_events e WHERE e.invoice_id=i.id) events
   FROM vendor_invoices i JOIN assets a ON a.id=i.asset_id JOIN users u ON u.id=i.payer_id
   JOIN vendor_profiles v ON v.id=i.vendor_id LEFT JOIN journal r ON r.refund_of=i.posting
   WHERE (v.user_id=$1 OR i.payer_id=$1) AND EXISTS(SELECT FROM order_lines WHERE invoice_id=i.id)
   ORDER BY i.created_at DESC,i.id LIMIT 40 OFFSET $2`,[req.session.id,pageOffset(req)]);
  res.json(rows.rows);
 });
 app.post('/api/store-orders/:id',auth,memberOnly,limit,async(req,res)=>{
  const id=uuid(req.params.id),user=req.session.id,b=req.body;
  const steps=['accepted','fulfilled','received'],index=steps.indexOf(b.stage);
  check(index>=0);
  await tx(async db=>{
   await consumeMfa(db,user,b.code,b.password);
   const order=await one(db,`SELECT i.payer_id,v.user_id,i.posting,v.state FROM vendor_invoices i JOIN vendor_profiles v ON v.id=i.vendor_id
    WHERE i.id=$1 AND i.posting IS NOT NULL AND EXISTS(SELECT FROM order_lines WHERE invoice_id=i.id)
    AND (i.payer_id=$2 OR v.user_id=$2) FOR UPDATE OF i FOR SHARE OF v`,[id,user]);
   check(order&&(index===2?order.payer_id===user:order.user_id===user&&order.state==='approved'));
   check(!await one(db,'SELECT id FROM journal WHERE refund_of=$1',[order.posting]));
   const history=await db.query('SELECT stage FROM order_events WHERE invoice_id=$1',[id]);
   check(history.rowCount===index);
   await db.query('INSERT INTO order_events(invoice_id,stage,actor,note) VALUES($1,$2,$3,$4)',[id,b.stage,user,requiredText(b.note,300)]);
   await audit(db,user,'store.'+b.stage,id);
   await alert(db,index===2?order.user_id:order.payer_id,'Order '+b.stage,'See Store orders for the latest update.');
  });res.json({ok:true});
 });
}
