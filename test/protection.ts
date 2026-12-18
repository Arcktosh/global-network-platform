import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function protection({member,m,other,admin,adminMfa,approver,approverMfa,fresh,pool,runtimePool,asset,ac}:Pick<import('./fixtures.js').Fixtures,'member'|'m'|'other'|'admin'|'adminMfa'|'approver'|'approverMfa'|'fresh'|'pool'|'runtimePool'|'asset'|'ac'>){
 const self=()=>member.call('/account/protection');
 const freeze=(status=200)=>member.call('/account/freeze','POST',{stop_plans:true},status);
 const number=(await member.call('/session')).user!.member_no;
 await pool.query("INSERT INTO sessions(token_hash,csrf,user_id,expires_at) VALUES('extra-session','extra',$1,now()+interval '1 hour')",[m.id]);
 assert((await self()).events.every(x=>Object.keys(x).sort().join()==='action,created_at'));
 assert.equal((await self()).freeze,null);
 await member.call('/account/freeze','POST',{},400);
 await admin.call('/account/freeze','POST',{stop_plans:true},403);
 const before=await pool.query("SELECT id FROM transfer_plans WHERE owner_id=$1 AND state='active'",[m.id]);
 assert(before.rowCount);
 const device=(await pool.query("SELECT * FROM push_devices WHERE member_id=$1",[m.id])).rows[0];
 assert(device);
 const [f,again]=await Promise.all([freeze(),freeze()]);
 assert.equal(f.id,again.id);
 assert.equal((await self()).events.filter(e=>e.action==='protection.frozen').length,1);
 assert.equal((await member.call('/account/sessions')).length,1);
 assert.equal((await member.call('/push')).devices.length,0);
 assert.equal((await member.call('/payments')).enabled,false);
 assert.equal((await member.call('/finance')).enabled,false);
 assert.equal((await other.call('/account/protection')).freeze,null);
 await member.call('/admin/freezes','GET',undefined,403);
 await member.call('/finance/transfer','POST',{asset:asset.id,amount:'1',direction:'vault_to_payment',key:randomUUID(),...await fresh(m)},409);
 await assert.rejects(runtimePool.query("INSERT INTO journal(asset_id,debit_id,credit_id,amount,kind,reference) VALUES($1,$2,$3,1,'vault_to_payment',$4)",[asset.id,ac.vault.id,ac.payment.id,randomUUID()]),/spending restricted/);
 await assert.rejects(runtimePool.query('UPDATE member_freezes SET released_at=now()'),/permission denied/);
 const path=`/account/freeze/${f.id}/request` as const;
 await other.call(path,'POST',{},409);
 await member.call(path,'POST',{},403);
 const request=async()=>member.call(path,'POST',await fresh(m));
 const decide=async(r:{id:string},decision:string,status=200,checked=true)=>admin.call('/admin/release/'+r.id,'POST',{decision,identity_checked:checked,...await fresh(adminMfa)},status);
 const withdrawn=await request();
 await other.call('/account/release/'+withdrawn.id+'/withdraw','POST',{},409);
 await member.call('/account/release/'+withdrawn.id+'/withdraw','POST',{});
 await decide(withdrawn,'approved',409);
 const denied=await request();
 await decide(denied,'approved',400,false);
 await decide(denied,'denied');
 assert.equal((await self()).freeze!.request,null);
 await decide(denied,'approved',409);
 const invalid=await request();
 await pool.query("UPDATE users SET password_hash=password_hash||'x' WHERE id=$1",[m.id]);
 await pool.query("UPDATE users SET password_hash=left(password_hash,-1) WHERE id=$1",[m.id]);
 await decide(invalid,'approved',409);
 const stale=(await pool.query("INSERT INTO release_requests(freeze_id,created_at,expires_at) VALUES($1,now()-interval '2 days',now()-interval '1 day') RETURNING id",[f.id])).rows[0];
 await decide(stale,'approved',409);
 assert.equal((await admin.call('/admin/overview')).releases,0);
 const next=await request();
 assert.equal((await admin.call('/admin/overview')).releases,1);
 assert((await admin.call('/admin/freezes')).some(row=>row.member_no===number&&row.request===next.id));
 const hold=await admin.call('/admin/holds','POST',{mode:'frozen',reason:'Separate staff restriction',number,...await fresh(adminMfa)});
 // Two independent reviewers racing on one request must produce exactly one decision.
 const data={decision:'approved',identity_checked:true};
 const first=await fresh(adminMfa),second=await fresh(approverMfa);
 const race=await Promise.allSettled([admin.call('/admin/release/'+next.id,'POST',{...data,...first}),
  approver.call('/admin/release/'+next.id,'POST',{...data,...second})]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(race.find(x=>x.status==='rejected')!.reason.actual,409);
 assert.equal((await admin.call('/admin/overview')).releases,0);
 assert.equal((await self()).freeze,null);
 assert.equal((await member.call('/payments')).restriction,'frozen');
 await approver.call('/admin/holds/release','POST',{id:hold.id,reason:'Independently cleared',...await fresh(approverMfa)});
 assert.equal((await member.call('/payments')).enabled,true);
 assert.equal((await pool.query("SELECT id FROM transfer_plans WHERE owner_id=$1 AND state='stopped' AND id=ANY($2::uuid[])",[m.id,before.rows.map(x=>x.id)])).rowCount,before.rowCount);
 // Establish fresh authorizations so the subsequent password-reset checks stay meaningful.
 await member.call('/plans','POST',{asset:asset.id,from:'payment',to:'vault',cap:'1',cadence:'daily',runs:3,
  start:new Date(Date.now()+3600000).toISOString(),key:randomUUID(),...await fresh(m)},201);
 await pool.query('INSERT INTO push_devices(id,member_id,endpoint_hash,data) VALUES($1,$2,$3,$4)',[device.id,m.id,device.endpoint_hash,device.data]);
 await assert.rejects(runtimePool.query("UPDATE release_requests SET decision='withdrawn' WHERE id=$1",[next.id]),/invalid release transition/);
}
