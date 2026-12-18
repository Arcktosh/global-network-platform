import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {generateVAPIDKeys} from 'web-push';
import {runPlans} from '../src/services/plans.js';
import {deliverPush} from '../src/services/experience.js';

export async function shop({payee,member,m,target,asset,pocket,request,pool,fresh}:Pick<import('./fixtures.js').Fixtures,'payee'|'member'|'m'|'target'|'asset'|'pocket'|'request'|'pool'|'fresh'>){
 const publish=async(price:string,subscription:boolean)=>payee.call('/store','POST',{asset:asset.id,title:'Synthetic '+price,description:'Service',price,subscription,...await fresh(target)},201);
 const a=await publish('2',true),b=await publish('3',false);
 const order:{key:string;digest?:string}={key:randomUUID()};
 for(const item of [a,b]){
  await member.call('/cart/'+item.id+'/quantity','POST',{quantity:1});
  if(item===a)order.digest=(await member.call('/cart')).digest;
 }
 assert.equal((await payee.call('/cart')).rows.length,0);
 await member.call('/cart/checkout','POST',order,409);
 order.digest=(await member.call('/cart')).digest;
 for(let i=0;i<2;i++)await member.call('/cart/checkout','POST',order,201);
 const get=async()=>(await member.call('/store-orders')).find(x=>x.id===order.key);
 assert.equal((await get())!.lines.length,2);
 const stage=async(stage:string,status=200,customer=false)=>(customer?member:payee).call('/store-orders/'+order.key,'POST',{stage,note:'Fixture',...await fresh(customer?m:target)},status);
 await stage('accepted',409);
 await member.call('/billing/'+order.key+'/pay','POST',{from:pocket.id,key:randomUUID(),...await fresh(m)});
 await stage('fulfilled',409);
 await stage('accepted',409,true);
 await stage('accepted');await stage('fulfilled');await stage('received',200,true);
 assert.equal((await get())!.events.length,3);
 const plan=await member.call('/plans','POST',{listing:a.id,asset:asset.id,from:pocket.id,to:'payment',beneficiary:request.id,cap:'2',cadence:'monthly',runs:3,
  start:new Date(Date.now()+3600000).toISOString(),key:randomUUID(),...await fresh(m)},201);
 const due=async()=>{await pool.query("UPDATE transfer_plans SET next_at=now()-interval '1 minute' WHERE id=$1",[plan.id]);await runPlans();};
 await due();
 assert.equal((await member.call('/store-orders')).find(x=>x.subscription_plan===plan.id)!.stage,'paid');
 await payee.call('/store/'+a.id+'/retire','POST',await fresh(target));await due();
 assert.equal((await member.call('/plans')).plans[0].state,'stopped');
}
export async function share({admin,approver,adminMfa,approverMfa,member,m,payee,target,personal,number,pocket,asset,fresh,pool}:Pick<import('./fixtures.js').Fixtures,'admin'|'approver'|'adminMfa'|'approverMfa'|'member'|'m'|'payee'|'target'|'personal'|'number'|'pocket'|'asset'|'fresh'|'pool'>){
 const create=async (mode:string)=>member.call('/sharing','POST',{mode,account:pocket.id,number,...await fresh(m)});
 const respond=async(id:string,state:string,type='share')=>payee.call('/sharing/'+id,'POST',{state,type,...await fresh(target)});
 const invite=await create('joint');
 assert.equal((await payee.call('/sharing')).shares[0].balances,null);
 await respond(invite.id,'active');
 assert.equal((await payee.call('/sharing')).shares[0].balances[0].balance,'13');
 await member.call('/payments/transfer','POST',{from:pocket.id,to:'payment',amount:'1',asset:asset.id,key:randomUUID(),...await fresh(m)},409);
 const proposal=await payee.call('/proposals','POST',{share:invite.id,asset:asset.id,amount:'1',number,...await fresh(target)});
 const payment='/proposals/'+proposal.id+'/pay';
 await payee.call(payment,'POST',{key:randomUUID(),...await fresh(target)},409);
 await member.call(payment,'POST',{key:randomUUID(),...await fresh(m)});
 await member.call(payment,'POST',{key:randomUUID(),...await fresh(m)},409);
 await respond(invite.id,'revoked');
 assert.equal((await payee.call('/sharing')).shares.length,0);
 const view=await create('view');await respond(view.id,'active');
 await payee.call('/proposals','POST',{share:view.id,asset:asset.id,amount:'1',number,...await fresh(target)},409);
 await respond(view.id,'revoked');
 const nomination=await create('nominate');
 await respond(nomination.id,'accepted','nomination');await respond(nomination.id,'claimed','nomination');
 const path='/admin/succession/'+nomination.id;
 const decision={previous:'claimed',decision:'advance',note:'Test evidence'};
 await admin.call(path,'POST',{...decision,...await fresh(adminMfa)});
 await admin.call(path,'POST',{...decision,previous:'reviewed',...await fresh(adminMfa)},403);
 await approver.call(path,'POST',{...decision,previous:'reviewed',...await fresh(approverMfa)});
 assert.equal((await admin.call('/admin/succession'))[0].reviews.length,2);
 await member.call('/sharing/'+nomination.id,'POST',{state:'revoked',type:'nomination',...await fresh(m)});
 const req=await payee.call('/requests','POST',{link:personal.id,asset:asset.id,amount:'1',memo:'Fixture',...await fresh(target)});
 const charge='/requests/'+req.id+'/pay',body={key:randomUUID(),from:'payment',...await fresh(m)};
 const result=await Promise.all([member.call(charge,'POST',body),member.call(charge,'POST',body)]);
 assert.equal(result[0].id,result[1].id);
 assert.equal((await member.call('/requests'))[0].state,'paid');
 assert.equal((await member.call('/transactions?direction=sent&q='+result[0].id)).entries.length,1);
 assert.equal((await payee.call('/transactions?direction=sent&q='+result[0].id)).entries.length,0);
 assert.equal((await admin.call('/admin/daily-reports'))[0].differences,0);
 await payee.call('/admin/daily-reports','GET',undefined,403);
 await member.call('/layout','POST',{widgets:['payment','news']});
 assert.equal((await member.call('/layout')).widgets[0].code,'payment');
 await member.call('/layout','POST',{widgets:['unknown']},400);
 const keys=generateVAPIDKeys();
 Object.assign(process.env,{PUSH_PUBLIC_KEY:keys.publicKey,PUSH_PRIVATE_KEY:keys.privateKey,PUSH_CONTACT:'mailto:test@example.test',PUSH_ORIGINS:'https://push.test'});
 const subscription={endpoint:'https://push.test/fixture',keys:{auth:Buffer.alloc(16,5).toString('base64url'),p256dh:generateVAPIDKeys().publicKey}};
 await member.call('/push','POST',{subscription:{...subscription,endpoint:'https://unlisted.example.test'}},400);
 const device=await member.call('/push','POST',{subscription});
 await payee.call('/push/'+device.id+'/remove','POST',{},404);
 // Force two alerts in one millisecond, while a third arrives during dispatch.
 await pool.query(`INSERT INTO alerts(user_id,title,body,kind,created_at)
   SELECT member_id,'Test','Sensitive','funds',date_trunc('milliseconds',created_at)+interval '1 millisecond'+n*interval '1 microsecond'
   FROM push_devices CROSS JOIN generate_series(1,2) n WHERE id=$1`,[device.id]);
 let sent=0;
 await deliverPush(async(url,options)=>{
  if(url===subscription.endpoint&&options.redirect==='error'&&!options.body.includes('Sensitive'))sent++;
  await pool.query(`INSERT INTO alerts(user_id,title,body,kind,created_at) SELECT member_id,'Update','Sensitive','funds',
   date_trunc('milliseconds',created_at)+interval '1003 microseconds' FROM push_devices WHERE id=$1`,[device.id]);
  return {status:201};
 });
 assert.equal(sent,1);
 assert.equal(await deliverPush(async()=>({status:201})),1);
 assert.equal((await pool.query("SELECT extract(microseconds from last_sent)::int % 1000 AS fraction FROM push_devices WHERE id=$1",[device.id])).rows[0].fraction,3);
 assert.equal(await deliverPush(()=>{throw Error('Duplicate notification');}),0);
 for(const k of ['PUSH_PUBLIC_KEY','PUSH_PRIVATE_KEY','PUSH_CONTACT','PUSH_ORIGINS'])delete process.env[k];
}
