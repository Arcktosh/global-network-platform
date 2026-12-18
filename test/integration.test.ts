import type {Result,ApiRecord} from '../client/contracts.js';
import type {Authenticator} from './fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
import {spawnSync,spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {authenticator} from './passkey-fixture.js';
import {PNG} from 'pngjs';
// This serial fixture runs the full password and MFA checks across all phases.
// Bound individual API calls separately so a hung request fails with its route.
test('account, role, compliance, communication, ledger and isolated commerce integration', {skip:!process.env.TEST_DATABASE_URL,timeout:240000},async t=>{
 // Run only against a disposable database. Synthetic scanner and provider; no real funds.
 const scanner=net.createServer(socket=>{let b=Buffer.alloc(0);socket.on('data',c=>{b=Buffer.concat([b,c]);if(b.length>14&&b.subarray(-4).equals(Buffer.alloc(4)))socket.write('stream: OK\0')})});
 await new Promise<void>(r=>scanner.listen(0,'127.0.0.1',r)); t.after(()=>scanner.close());
 Object.assign(process.env,{DATABASE_URL:process.env.TEST_DATABASE_URL,MIGRATION_DATABASE_URL:process.env.TEST_DATABASE_URL,NODE_ENV:'production',APP_ORIGIN:'https://test.example',DATA_KEY:Buffer.alloc(32,5).toString('base64'),GATEWAY_SECRET:Buffer.alloc(32,9).toString('base64'),ENABLE_GATEWAY:'true',ENABLE_INTERNAL_TRANSFERS:'true',CLAMD_PORT:String((scanner.address() as net.AddressInfo).port),CLAMD_HOST:'127.0.0.1'});
 const migration=spawnSync(process.execPath,['dist/src/migrate.js'],{env:process.env,encoding:'utf8'});assert.equal(migration.status,0,migration.stderr);
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 await pool.query("CREATE ROLE gnp_runtime LOGIN PASSWORD 'synthetic-runtime-only'");
 await pool.query(await readFile(new URL('../db/permissions.sql',import.meta.url),'utf8'));
 await pool.query("CREATE ROLE gnp_mail LOGIN PASSWORD 'synthetic-mail-only'");
 await pool.query(await readFile(new URL('../db/mail_permissions.sql',import.meta.url),'utf8'));
 const mailUrl=new URL(process.env.TEST_DATABASE_URL!);mailUrl.username='gnp_mail';mailUrl.password='synthetic-mail-only';process.env.MAIL_DATABASE_URL=mailUrl.toString();
 const runtimeUrl=new URL(process.env.TEST_DATABASE_URL!);runtimeUrl.username='gnp_runtime';runtimeUrl.password='synthetic-runtime-only';
 process.env.DATABASE_URL=runtimeUrl.toString();
 const {pool:runtimePool,one,tx}=await import('../src/db.js'),{createApp}=await import('../src/server.js');
 const sec=await import('../src/security.js'),{post,accounts}=await import('../src/services/finance.js'),{decodeMail}=await import('../src/mail.js'),{processOne,closeMailPool}=await import('../src/mail-worker.js');
 const server=createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await runtimePool.end();await closeMailPool();await pool.end()});
 let base='http://127.0.0.1:'+(server.address() as net.AddressInfo).port;const tag=randomUUID().slice(0,8),password='integration-test-password';
 const tick=()=>Math.floor(Date.now()/30000);
 class Client{
  cookie='';csrf='';
  async call<P extends string,M extends string='GET'>(path:P,method:M='GET' as M,body?:unknown,expected=200,origin='https://test.example'):Promise<Result<P,M>>{
   const headers:Record<string,string>={Origin:origin,'X-CSRF-Token':this.csrf,Cookie:this.cookie};
   if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';
   const signal=AbortSignal.timeout(20000);
   const r=await fetch(base+'/api'+path,{method,headers,signal,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)})
    .catch(error=>{if(signal.aborted)throw Error('Timeout in '+method+' '+path.split('?')[0],{cause:error});throw error;});
   const cookie=r.headers.get('set-cookie');if(cookie)this.cookie=cookie.split(';')[0];
   const data:ApiRecord=await r.json();assert.equal(r.status,expected,JSON.stringify(data));if(data.csrf)this.csrf=data.csrf;if(data.user?.csrf)this.csrf=data.user.csrf;return data as Result<P,M>;
  }
  async mfaSetup(email:string,pw=password){
   await this.call('/mfa/setup','POST',{password:pw});const u=await one(pool,'SELECT * FROM users WHERE email=$1',[email]);
   const secret=sec.unseal(u.mfa_pending,'mfa:'+u.id);const result=await this.call('/mfa/enable','POST',{code:sec.totp(secret,tick()-1)});assert.equal(result.recoveryCodes.length,8);return {id:u.id,secret,codes:result.recoveryCodes};
  }
 }
 const member=new Client(),admin=new Client(),approver=new Client(),other=new Client();
 const email=tag+'@example.test',adminEmail='admin-'+tag+'@example.test',otherEmail='other-'+tag+'@example.test';
 const ph=await sec.passwordHash(password);
 const approverEmail='approver-'+tag+'@example.test';
 async function seedStaff(email:string,role:string){const u=await one(pool,"INSERT INTO users(name,email,password_hash,role,status,email_verified_at) VALUES('Staff',$1,$2,'admin','verified',now()) RETURNING id",[email,ph]);await pool.query('INSERT INTO staff_assignments(user_id,role_id) SELECT $1,id FROM staff_roles WHERE code=$2',[u.id,role]);return u.id}
 await seedStaff(adminEmail,'owner');await seedStaff(approverEmail,'owner');
 const tokenFor=async(email:string,kind:string)=>{const row=await one(pool,'SELECT * FROM mail_outbox WHERE recipient=$1 AND kind=$2 ORDER BY created_at DESC LIMIT 1',[email,kind]);assert(row?.payload);const {body}=decodeMail(row);const token=body.match(/#(?:verify-email|reset-password|staff-invite)\/([A-Za-z0-9_-]{43})/)[1];assert(!JSON.stringify(row.payload).includes(token));return token;};

 await member.call('/register','POST',{name:'Member',email,password},202);
 const verifyToken=await tokenFor(email,'verify_email');
 await member.call('/account/verify-email','POST',{token:verifyToken});
 await member.call('/account/verify-email','POST',{token:verifyToken},400);
 await member.call('/login','POST',{email,password});
 await member.call('/admin/tickets','GET',undefined,403);
 await member.call('/profile','PATCH',{name:'CSRF',phone:'',country:'',newsletter:true},403,'https://evil.example');
 await admin.call('/login','POST',{email:adminEmail,password});
 await admin.call('/admin/tickets','GET',undefined,403);
 const adminMfa=await admin.mfaSetup(adminEmail);
 await approver.call('/login','POST',{email:approverEmail,password});
 const approverMfa=await approver.mfaSetup(approverEmail);
 const m=await member.mfaSetup(email);
 await admin.call('/admin/members/'+m.id+'/status','POST',{status:'verified'},409);
 const requirements=await member.call('/documents'),reasons=await admin.call('/admin/reasons');
 const submit=async (r:ApiRecord)=>{const form=new FormData();form.append('file',new Blob(['%PDF-1.4\nsynthetic fixture\n%%EOF'],{type:'application/pdf'}),'fixture.pdf');return member.call('/documents/'+r.id,'POST',form,201)};
 const first=await submit(requirements[0]);await admin.call('/admin/tickets/'+first.ticket+'/review','POST',{decision:'denied',reason_id:reasons[0].id,note:'Resubmit'});
 assert.equal((await member.call('/documents'))[0].status,'denied');
 for(const r of requirements){const a=await submit(r);await admin.call('/admin/tickets/'+a.ticket+'/review','POST',{decision:'approved'});}
 await admin.call('/admin/members/'+m.id+'/status','POST',{status:'verified'},409);
 const comp=await admin.call('/admin/compliance');
 const assessment={risk_id:comp.risks.find((r:ApiRecord)=>!r.requires_escalation).id,recommendation:'approve',note:'Synthetic manual checks',results:comp.checks.map((c:ApiRecord)=>({check_id:c.id,outcome:'pass',evidence_ref:'fixture-'+c.id}))};
 const reviewed=await admin.call('/admin/compliance/'+m.id+'/submit','POST',assessment,201);
 await admin.call('/admin/compliance/cases/'+reviewed.id+'/decide','POST',{decision:'approve',note:'Own request'},403);
 await member.call('/profile','PATCH',{name:'Changed identity',phone:'',country:'',newsletter:false});
 await approver.call('/admin/compliance/cases/'+reviewed.id+'/decide','POST',{decision:'approve',note:'Stale identity'},409);
 await member.call('/profile','PATCH',{name:'Member',phone:'',country:'',newsletter:false});

 await approver.call('/admin/compliance/cases/'+reviewed.id+'/decide','POST',{decision:'approve',note:'Independently reviewed synthetic evidence'});
 assert.equal((await member.call('/compliance/status')).membership,'verified');
 assert.equal((await member.call('/compliance/status')).compliance_ready,true);
 const policy=await one(pool,"INSERT INTO compliance_checks(label,description,required,active) VALUES($1,'Synthetic changed policy',true,true) RETURNING id",['New test policy '+tag]);
 assert.equal((await member.call('/compliance/status')).compliance_ready,false);
 await pool.query('UPDATE compliance_checks SET active=false WHERE id=$1',[policy.id]);
 // Staff invitation is approved by another owner; cannot grant owner or modify an existing member.
 const directory=await admin.call('/admin/staff'),supportRole=directory.roles.find(r=>r.code==='support');
 const supportEmail='support-'+tag+'@example.test';
 const change=await admin.call('/admin/staff/changes','POST',{action:'invite',email:supportEmail,name:'Support fixture',role_id:supportRole!.id,reason:'Synthetic invitation',password,code:sec.totp(adminMfa.secret,tick())},201);
 await admin.call('/admin/staff/changes/'+change.id+'/decide','POST',{decision:'approve',note:'Own request',password,code:sec.totp(adminMfa.secret,tick()+1)},403);
 await approver.call('/admin/staff/changes/'+change.id+'/decide','POST',{decision:'approve',note:'Independent approval',password,code:sec.totp(approverMfa.secret,tick())});
 const invite=await tokenFor(supportEmail,'staff_invite'),support=new Client();
 await support.call('/staff/invite/accept','POST',{token:invite,password});
 await support.call('/staff/invite/accept','POST',{token:invite,password},400);
 await support.call('/login','POST',{email:supportEmail,password});
 const supportMfa=await support.mfaSetup(supportEmail);
 await support.call('/threads');await support.call('/admin/tickets','GET',undefined,403);await support.call('/admin/members','GET',undefined,403);await support.call('/admin/finance','GET',undefined,403);
 const observer=directory.roles.find(r=>r.code==='finance_observer');
 const roleChange=await admin.call('/admin/staff/changes','POST',{action:'role_change',target_id:supportMfa.id,role_id:observer!.id,reason:'Synthetic reassignment',password,code:sec.totp(adminMfa.secret,tick()+1)},201);
 await approver.call('/admin/staff/changes/'+roleChange.id+'/decide','POST',{decision:'approve',note:'Independent reassignment',password,code:sec.totp(approverMfa.secret,tick()+1)});
 await support.call('/admin/finance','GET',undefined,401);
 support.cookie='';support.csrf='';await support.call('/login','POST',{email:supportEmail,password});
 await support.call('/mfa/login','POST',{code:sec.totp(supportMfa.secret,tick())});
 await support.call('/admin/finance');await support.call('/admin/finance/pause','POST',{password,code:sec.totp(supportMfa.secret,tick()+1)},403);
 
 
 const thread=await member.call('/threads','POST',{subject:'Support',body:'Question'},201);
 await admin.call('/threads/'+thread.id+'/messages','POST',{body:'Result'});
 await other.call('/register','POST',{name:'Other',email:otherEmail,password},202);
 const expired=await tokenFor(otherEmail,'verify_email');
 await pool.query("UPDATE account_tokens SET expires_at=now()-interval '1 minute' WHERE token_hash=$1",[sec.hash(expired)]);
 await other.call('/account/verify-email','POST',{token:expired},400);
 await other.call('/login','POST',{email:otherEmail,password});
 await other.call('/threads/'+thread.id,'GET',undefined,404);
 const asset=await one(pool,"INSERT INTO assets(symbol,network,scale,min_confirmations,active) VALUES($1,'testnet-fixture',6,2,true) RETURNING id",['TEST-'+tag]);
 const merchant=await one(pool,"INSERT INTO merchants(name,asset_id,destination,active) VALUES('Synthetic merchant',$1,'fixture-destination',true) RETURNING id",[asset.id]);
 const product=await one(pool,"INSERT INTO products(merchant_id,title,amount,active) VALUES($1,'Synthetic purchase',100,true) RETURNING id",[merchant.id]);
 const gateway=async(event:ApiRecord,expected=200,bad=false)=>{
  const b=JSON.stringify(event),timestamp=String(Math.floor(Date.now()/1000)),sig=sec.gatewaySignature(Buffer.alloc(32,9),timestamp,'POST','/gateway/v1/events',Buffer.from(b));
  const r=await fetch(base+'/gateway/v1/events',{method:'POST',headers:{'Content-Type':'application/json','X-GNP-Timestamp':timestamp,'X-GNP-Signature':bad?'0'.repeat(64):sig},body:b});assert.equal(r.status,expected,await r.text());
 };
 // Synthetic fixture resets counters only between independent test actions, never in application code.
 const fresh=async (who:Authenticator)=>{await pool.query('UPDATE users SET mfa_counter=-1 WHERE id=$1',[who.id]);return {password,code:sec.totp(who.secret,tick())};};
 const policyBody={asset_id:asset.id,enabled:true,transfer_max:'800',transfer_daily:'800',purchase_max:'500',purchase_daily:'600',review_threshold:'150',review_hours:12,activity_count:2,cooling_hours:0,reason:'Synthetic limits'};
 await support.call('/admin/governance/policies','POST',{...policyBody,...await fresh(supportMfa)},403);
 await member.call('/admin/governance','GET',undefined,403);
 const proposed=await admin.call('/admin/governance/policies','POST',{...policyBody,...await fresh(adminMfa)},201);
 await admin.call('/admin/governance/policies/'+proposed.id+'/decide','POST',{decision:'approve',note:'Self',...await fresh(adminMfa)},403);
 assert(!await one(pool,'SELECT id FROM active_finance_policies WHERE asset_id=$1',[asset.id]));
 const addr='fixture-'+tag;
 const assigned={event_id:tag+'-addr',type:'address.assigned',user_id:m.id,asset_id:asset.id,address:addr};
 await gateway(assigned,401,true);await gateway(assigned);
 const deposit={event_id:tag+'-deposit',type:'deposit.confirmed',asset_id:asset.id,address:addr,amount:'1000',transfer_id:tag+'-transfer',confirmations:5};
 await gateway(deposit);await gateway(deposit);await gateway({...deposit,event_id:tag+'-deposit-retry'});
 await gateway({...deposit,event_id:tag+'-different',amount:'1001'},409);
 assert.equal((await member.call('/finance')).assets.find(a=>a.id===asset.id)!.vault,'1000');
 await pool.query("UPDATE settings SET value='false' WHERE key='funds_paused'");
 await member.call('/finance/transfer','POST',{asset:asset.id,amount:'1',direction:'vault_to_payment',...await fresh(m),key:randomUUID()},423);
 await approver.call('/admin/governance/policies/'+proposed.id+'/decide','POST',{decision:'approve',note:'Independent fixture',...await fresh(approverMfa)});
 await assert.rejects(runtimePool.query("UPDATE finance_policy_changes SET status='rejected' WHERE id=$1",[proposed.id]),/immutable financial policy/);
 await assert.rejects(runtimePool.query('UPDATE finance_policy_changes SET purchase_max=9999 WHERE id=$1',[proposed.id]),/permission denied/);

 await member.call('/finance/transfer','POST',{asset:asset.id,amount:'1001',direction:'vault_to_payment',...await fresh(m),key:randomUUID()},409);
 const command={asset:asset.id,amount:'600',direction:'vault_to_payment',password,code:sec.totp(m.secret,tick()),key:randomUUID()};
 await member.call('/finance/transfer','POST',command);
 await member.call('/finance/transfer','POST',command);
 await member.call('/finance/transfer','POST',{...command,amount:'601'},409);
 await member.call('/finance/transfer','POST',{asset:asset.id,amount:'250',direction:'payment_to_vault',...await fresh(m),key:randomUUID()},409);

 await member.call('/orders','POST',{asset:asset.id,product:product.id,amount:'101',password,code:sec.totp(m.secret,tick()+1),key:randomUUID()},409);
 const order=await member.call('/orders','POST',{asset:asset.id,product:product.id,amount:'100',password,code:sec.totp(m.secret,tick()+1),key:randomUUID()},202);
 const settled={event_id:tag+'-settle',type:'order.settled',order_id:order.id,asset_id:asset.id,amount:'100',provider_reference:tag+'-settlement'};
 await gateway(settled);await gateway(settled);
 const f=(await member.call('/finance')).assets.find(a=>a.id===asset.id)!;assert.deepEqual([f.vault,f.payment,f.hold],['400','500','0']);
 // High-value order cannot be dispatched or settled before two different staff approve.
 const highProduct=await one(pool,"INSERT INTO products(merchant_id,title,amount,active) VALUES($1,'High-value fixture',200,true) RETURNING id",[merchant.id]);
 const high=await member.call('/orders','POST',{asset:asset.id,product:highProduct.id,amount:'200',...await fresh(m),key:randomUUID()},202);
 assert.equal(high.review_state,'pending');
 const getGatewayOrders=async()=>{const timestamp=String(Math.floor(Date.now()/1000)),path='/gateway/v1/orders',sig=sec.gatewaySignature(Buffer.alloc(32,9),timestamp,'GET',path,Buffer.alloc(0));const res=await fetch(base+path,{headers:{'X-GNP-Timestamp':timestamp,'X-GNP-Signature':sig}});assert.equal(res.status,200);return res.json();};
 const highFailed={event_id:tag+'-high-fail',type:'order.failed',order_id:high.id,asset_id:asset.id,amount:'200',provider_reference:tag+'-high-fail-ref'};
 assert(!(await getGatewayOrders()).some((o:ApiRecord)=>o.id===high.id));await gateway(highFailed,409);
 const heldAccounts=await tx(c=>accounts(c,m.id,asset.id));
 await assert.rejects(tx(c=>post(c,{asset:asset.id,debit:heldAccounts.hold.id,credit:heldAccounts.settled.id,amount:'200',kind:'purchase_settled',reference:'order:'+high.id+':final'})),/purchase not authorized/);

 await support.call('/admin/governance/orders/'+high.id+'/review','POST',{decision:'approve',note:'Unauthorized',...await fresh(supportMfa)},403);
 assert.equal((await admin.call('/admin/governance/orders/'+high.id+'/review','POST',{decision:'approve',note:'First review',...await fresh(adminMfa)})).state,'first_approved');
 await admin.call('/admin/governance/orders/'+high.id+'/review','POST',{decision:'approve',note:'Self final',...await fresh(adminMfa)},403);
 assert(!(await getGatewayOrders()).some((o:ApiRecord)=>o.id===high.id));
 assert.equal((await approver.call('/admin/governance/orders/'+high.id+'/review','POST',{decision:'approve',note:'Independent review',...await fresh(approverMfa)})).state,'approved');
 assert((await getGatewayOrders()).some((o:ApiRecord)=>o.id===high.id));await gateway(highFailed);await gateway(highFailed);
 const deniedOrder=await member.call('/orders','POST',{asset:asset.id,product:highProduct.id,amount:'200',...await fresh(m),key:randomUUID()},202);
 await admin.call('/admin/governance/orders/'+deniedOrder.id+'/review','POST',{decision:'reject',note:'Release reserved fixture',...await fresh(adminMfa)});
 await admin.call('/admin/governance/orders/'+deniedOrder.id+'/review','POST',{decision:'reject',note:'Replay',...await fresh(adminMfa)},409);
 const afterReview=(await member.call('/finance')).assets.find(a=>a.id===asset.id)!;assert.deepEqual([afterReview.vault,afterReview.payment,afterReview.hold],['400','500','0']);
 const {enforceLimits}=await import('../src/services/governance.js');
 await assert.rejects(tx(c=>enforceLimits(c,m.id,asset.id,'200',true)),/Rolling 24-hour asset limit exceeded/);
 const access=await admin.call('/admin/access-reviews'),target=access.find((x:ApiRecord)=>x.id===supportMfa.id);
 await admin.call('/admin/access-reviews/'+adminMfa.id,'POST',{outcome:'retain',snapshot:access.find((x:ApiRecord)=>x.id===adminMfa.id).snapshot,note:'Self',...await fresh(adminMfa)},403);
 await admin.call('/admin/access-reviews/'+target.id,'POST',{outcome:'retain',snapshot:{...target.snapshot,status:'invalid'},note:'Stale',...await fresh(adminMfa)},409);
 await admin.call('/admin/access-reviews/'+target.id,'POST',{outcome:'retain',snapshot:target.snapshot,note:'Independent access review',...await fresh(adminMfa)},201);
 assert((await admin.call('/admin/access-reviews')).find((x:ApiRecord)=>x.id===target.id).unchanged);
 const snap=await admin.call('/admin/governance/reconciliation','POST',await fresh(adminMfa),201);
 const findings=await admin.call('/admin/governance/reconciliation/'+snap.id);
 assert(findings.findings.some((f:ApiRecord)=>f.code==='activity_threshold'));
 const evidenceCsv=await fetch(base+'/api/admin/governance/reconciliation/'+snap.id+'?format=csv',{headers:{Cookie:admin.cookie}});assert.equal(evidenceCsv.status,200);assert((await evidenceCsv.text()).includes('activity_threshold'));
 const auditCsv=await fetch(base+'/api/admin/audit?format=csv',{headers:{Cookie:admin.cookie}});assert.equal(auditCsv.status,200);assert((await auditCsv.text()).includes('finance.policy_approve'));
 const signal=findings.findings.find((f:ApiRecord)=>f.code==='activity_threshold');
 await admin.call('/admin/governance/findings/'+signal.id+'/acknowledge','POST',{note:'Investigated synthetic activity',...await fresh(adminMfa)});
 await admin.call('/admin/governance/findings/'+signal.id+'/acknowledge','POST',{note:'Duplicate',...await fresh(adminMfa)},409);
 assert((await admin.call('/admin/governance/reconciliation')).current.some((f:ApiRecord)=>f.code==='activity_threshold'));
 await assert.rejects(runtimePool.query('DELETE FROM reconciliation_findings WHERE id=$1',[signal.id]),/permission denied/);
 const {captureReconciliation}=await import('../src/services/governance.js');
 const daily=await Promise.all([tx(c=>captureReconciliation(c)),tx(c=>captureReconciliation(c))]);
 assert.equal(daily.filter(Boolean).length,1);
 const ac=await tx(c=>accounts(c,m.id,asset.id));
 const moves=await Promise.allSettled([tx(c=>post(c,{asset:asset.id,debit:ac.payment.id,credit:ac.vault.id,amount:'400',kind:'payment_to_vault',reference:tag+'-race-a'})),tx(c=>post(c,{asset:asset.id,debit:ac.payment.id,credit:ac.vault.id,amount:'400',kind:'payment_to_vault',reference:tag+'-race-b'}))]);
 assert.equal(moves.filter(x=>x.status==='fulfilled').length,1);
 await (await import('./ledger-load.js')).exerciseLedger({tx,post,asset:asset.id,ac,pool:runtimePool});
 const totals=(await admin.call('/admin/finance')).assets.find(a=>a.id===asset.id)!;assert.equal(totals.net,'0');assert.equal(totals.mismatched_accounts,0);
 await assert.rejects(runtimePool.query('UPDATE accounts SET balance=999 WHERE id=$1',[ac.vault.id]),/permission denied/);
 await assert.rejects(pool.query('DELETE FROM journal WHERE asset_id=$1',[asset.id]),/immutable/);
 // Exercise a separate listener for independent request budgets without changing application limits.
 const services=createApp().listen(0,'127.0.0.1');
 await new Promise(resolve=>services.once('listening',resolve));
 const previousBase=base,peer=new Client();
 base='http://127.0.0.1:'+(services.address() as net.AddressInfo).port;
 try{
  console.info('Starting member services and commerce');
  await (await import('./member-services.js')).memberServices({admin,approver,adminMfa,approverMfa,member,m,payee:peer,password,asset,requirements,assessment,fresh,tokenFor,pool,runtimePool,base});
 }finally{base=previousBase;services.close();}
 const protectionApp=createApp().listen(0,'127.0.0.1');
 await new Promise(resolve=>protectionApp.once('listening',resolve));
 base='http://127.0.0.1:'+(protectionApp.address() as net.AddressInfo).port;
 try{
  await (await import('./protection.js')).protection({member,m,other:peer,admin,adminMfa,approver,approverMfa,fresh,pool,runtimePool,asset,ac});
 }finally{base=previousBase;protectionApp.close();}
 // Password reset revokes every existing session without weakening MFA.
 await assert.rejects(runtimePool.query('SELECT payload FROM mail_outbox LIMIT 1'),/permission denied/);
 const before=(await member.call('/account/sessions'));assert(before.some(x=>x.current));
 await member.call('/account/notifications','PATCH',{preferences:{document:false,message:false,news:true}});
 await other.call('/account/password-reset/request','POST',{email:'missing-'+tag+'@example.test'},202);
 await other.call('/account/password-reset/request','POST',{email},202);
 const reset=await tokenFor(email,'password_reset'),newPassword='replacement-integration-password';
 await other.call('/account/password-reset','POST',{token:reset,password:newPassword});
 assert.equal((await one(pool,'SELECT count(*)::int n FROM push_devices WHERE member_id=$1',[m.id])).n,0);
 assert.equal((await one(pool,"SELECT count(*)::int n FROM transfer_plans WHERE owner_id=$1 AND state='cancelled' AND cadence='daily'",[m.id])).n,1);
 await other.call('/account/password-reset','POST',{token:reset,password:newPassword},400);
 await member.call('/finance','GET',undefined,401);
 member.cookie='';member.csrf='';
 await member.call('/login','POST',{email,password},401);
 await member.call('/login','POST',{email,password:newPassword});
 await member.call('/finance','GET',undefined,403);
 await member.call('/mfa/recovery/start','POST',{code:m.codes[0]});
 await member.call('/finance','GET',undefined,403);
 await member.call('/admin/tickets','GET',undefined,403);
 await member.call('/mfa/recovery/setup','POST',{password:newPassword});
 const pending=await one(pool,'SELECT mfa_pending FROM users WHERE id=$1',[m.id]);
 const newSecret=sec.unseal(pending.mfa_pending,'mfa:'+m.id);
 const regenerated=await member.call('/mfa/recovery/finish','POST',{code:sec.totp(newSecret,tick()-1)});
 assert.equal(regenerated.recoveryCodes.length,8);
 await member.call('/finance');
 await member.call('/logout','POST',{});
 member.cookie='';member.csrf='';
 await member.call('/login','POST',{email,password:newPassword});
 await member.call('/mfa/recovery/start','POST',{code:m.codes[0]},403);
 await member.call('/mfa/login','POST',{code:sec.totp(newSecret,tick())});
 await member.call('/finance');
 // Newsletter delivery respects consent and stores only encrypted token payloads.
 await member.call('/profile','PATCH',{name:'Member',country:'',phone:'',newsletter:true});
 const draft=await admin.call('/admin/news','POST',{title:'Fixture update',body:'Synthetic newsletter'});
 await admin.call('/admin/news/'+draft.id+'/publish','POST',{});
 assert(await one(pool,'SELECT 1 FROM mail_outbox WHERE user_id=$1 AND newsletter_id=$2',[m.id,draft.id]));
 const sent:{subject:string}[]=[];let loops=0;const queued=await one(pool,'SELECT count(*)::int n FROM mail_outbox');
 while(await processOne({sendMail:async mail=>sent.push(mail)},'synthetic@example.test')){assert(++loops<=queued.n,'Mail worker must finish the queued fixture');}
 assert(sent.some(x=>x.subject.includes('Fixture update')));
 assert(!await one(pool,"SELECT id FROM mail_outbox WHERE status IN ('sent','cancelled') AND payload IS NOT NULL"));
 await other.call('/account/sessions/revoke','POST',{id:before[0].id});
 assert((await member.call('/account/sessions')).length>=1);

 // Operational workflows: staff-only notes, assignment / SLA, scheduled publishing and statements.
 const cfg=await admin.call('/admin/support/config');
 await admin.call('/admin/threads/'+thread.id+'/assign','POST',{priority_id:cfg.priorities.find((p:ApiRecord)=>p.label==='Urgent').id,assigned_to:adminMfa.id});
 await admin.call('/admin/threads/'+thread.id+'/notes','POST',{body:'Staff-only fixture'});
 assert((await admin.call('/threads/'+thread.id)).notes.some((n:ApiRecord)=>n.body==='Staff-only fixture'));
 assert.equal((await member.call('/threads/'+thread.id)).notes,undefined);
 await member.call('/admin/threads/'+thread.id+'/notes','POST',{body:'Unauthorized'},403);
 await support.call('/admin/support/config','GET',undefined,403);
 const scheduled=await admin.call('/admin/news','POST',{title:'Scheduled fixture',body:'Scheduled content'});
 await admin.call('/admin/news/'+scheduled.id+'/schedule','POST',{scheduled_at:new Date(Date.now()+3600000).toISOString()});
 assert(!(await member.call('/news')).some(n=>n.id===scheduled.id));
 await admin.call('/admin/news','POST',{id:scheduled.id,title:'Edit scheduled',body:'Should fail'},409);
 await pool.query("UPDATE newsletters SET scheduled_at=now()-interval '1 second' WHERE id=$1",[scheduled.id]);
 const {publishDue}=await import('../src/news-publisher.js');
 assert.equal((await Promise.all([publishDue(),publishDue()])).reduce((a,b)=>a+b,0),1);
 assert((await member.call('/news')).some(n=>n.id===scheduled.id));
 const statement=await member.call('/finance/statement');
 assert(statement.entries.some((j:ApiRecord)=>j.kind==='deposit'));assert(statement.totals.some((j:ApiRecord)=>j.kind==='vault'));
 assert.equal((await other.call('/finance/statement')).entries.length,0);
 await member.call('/finance/statement?from=2025-01-01&to=2026-12-01','GET',undefined,400);
 const reconciliation=await admin.call('/admin/finance/reconciliation');assert(reconciliation.rows.every((r:ApiRecord)=>r.mismatched_accounts===0));
 await member.call('/admin/finance/reconciliation','GET',undefined,403);
 const download=await fetch(base+'/api/finance/statement?format=csv',{headers:{Cookie:member.cookie}});assert.equal(download.status,200);assert((await download.text()).includes('atomic_amount'));

 // Targeted announcements are consent-independent operational in-app alerts, never mail.
 const audiences=await admin.call('/admin/announcements');assert(audiences.audiences.some((a:ApiRecord)=>a.code==='verified'));
 const announcement={title:'Verified fixture alert',body:'Operational alert',audience_code:'verified',key:randomUUID()};
 const published=await admin.call('/admin/announcements','POST',announcement,201);
 assert.equal((await admin.call('/admin/announcements','POST',announcement,201)).id,published.id);
 await admin.call('/admin/announcements','POST',{...announcement,body:'Changed'},409);
 assert.equal((await member.call('/alerts')).filter(a=>a.title===announcement.title).length,1);
 assert(!(await other.call('/alerts')).some(a=>a.title===announcement.title));
 await member.call('/admin/announcements','GET',undefined,403);
 await admin.call('/admin/branding','POST',{display_name:'Fixture Network',member_label:'Fixture services'});
 assert.equal((await member.call('/branding')).display_name,'Fixture Network');
 await support.call('/admin/branding','POST',{display_name:'Unauthorized',member_label:'Unauthorized'},403);
 assert.equal((await admin.call('/admin/operations')).ledger_mismatches,0);
 await pool.query("CREATE ROLE gnp_monitor LOGIN PASSWORD 'synthetic-monitor-only'");
 await pool.query(await readFile(new URL('../db/monitor_permissions.sql',import.meta.url),'utf8'));
 const monitorUrl=new URL(process.env.TEST_DATABASE_URL!);monitorUrl.username='gnp_monitor';monitorUrl.password='synthetic-monitor-only';
 const monitor=new pg.Client({connectionString:monitorUrl.toString()});await monitor.connect();
 try{assert.equal((await monitor.query('SELECT ledger_mismatches FROM operations_health')).rows[0].ledger_mismatches,0);
 await assert.rejects(monitor.query('SELECT email FROM users'),/permission denied/);
 assert.equal((await monitor.query('SELECT integrity_exceptions FROM governance_health')).rows[0].integrity_exceptions,0);
 await assert.rejects(monitor.query('SELECT * FROM finance_order_reviews'),/permission denied/);
 await assert.rejects(monitor.query('SELECT * FROM journal'),/permission denied/);
 await assert.rejects(monitor.query('SELECT * FROM assurance_policy_changes'),/permission denied/);
 const {readHealth}=await import('../src/monitoring.js');
 const {checkRole,checkRuntime}=await import('../src/deployment-check.js');
 const {assertReady}=await import('../src/readiness.js');
 await checkRole(monitor,'gnp_monitor');
 await assert.rejects(checkRole(pool,'gnp_runtime'));
 await assert.rejects(monitor.query('SELECT complete_operations_run()'),/permission denied/);
 await assert.rejects(runtimePool.query('UPDATE monitor_rules SET threshold=2'),/permission denied/);
 assert((await readHealth(monitor)).alerts.some(x=>x.metric==='operations_stale'));
 await runtimePool.query('SELECT complete_operations_run()');
 assert(!(await readHealth(monitor)).alerts.some(x=>x.metric==='operations_stale'));
 const isolated=await pool.connect();
 try{
  await isolated.query('BEGIN');
  await isolated.query("UPDATE schema_migrations SET checksum='bad' WHERE name='008_operations.sql'");
  await assert.rejects(assertReady(isolated),/checksum/);
 }finally{await isolated.query('ROLLBACK');isolated.release();}
 await tx(async db=>{
  await db.query("UPDATE settings SET value='true' WHERE key='funds_paused'");
  assert.equal((await checkRuntime(db,sec.unseal)).key_sample_verified,true);
  await assert.rejects(checkRuntime(db,()=>{throw Error('wrong key')}),/wrong key/);
  await db.query("UPDATE settings SET value='false' WHERE key='funds_paused'");
  await assert.rejects(checkRuntime(db,sec.unseal),/release checks/);
 });}
 finally{await monitor.end();}

 console.info('Starting branding and support');
 // Locale/branding management, sanitized PNG and private support escalation.
 await member.call('/account/locale','POST',{locale:'af-ZA'});
 assert.equal((await member.call('/session')).user!.locale,'af-ZA');
 await member.call('/account/locale','POST',{locale:'not-a-locale'},400);
 const img=new PNG({width:2,height:2});img.data.fill(255);const logo=PNG.sync.write(img);
 const fd=new FormData();fd.append('logo',new Blob([new Uint8Array(logo)],{type:'image/png'}),'fixture.png');
 await admin.call('/admin/branding/logo','POST',fd);
 assert((await member.call('/branding')).has_logo);
 const served=await fetch(base+'/api/branding/logo');assert.equal(served.headers.get('content-type'),'image/png');
 assert.equal(PNG.sync.read(Buffer.from(await served.arrayBuffer())).width,2);
 const invalidLogo=new FormData();invalidLogo.append('logo',new Blob(['<svg onload="alert(1)"/>'],{type:'image/svg+xml'}),'fixture.svg');
 await admin.call('/admin/branding/logo','POST',invalidLogo,400);
 await admin.call('/admin/branding/logo/remove','POST',{});
 assert.equal((await member.call('/branding')).has_logo,false);
 const overdue=await member.call('/threads','POST',{subject:'Escalation fixture',body:'Synthetic help'},201);
 await pool.query("UPDATE threads SET response_due_at=now()-interval '1 hour' WHERE id=$1",[overdue.id]);
 const {escalateDue}=await import('../src/support-escalation.js');
 assert.equal((await Promise.all([escalateDue(),escalateDue()])).reduce((a,b)=>a+b,0),1);
 assert((await admin.call('/alerts')).some(a=>a.kind==='support_escalation'));
 assert(!(await member.call('/alerts')).some(a=>a.kind==='support_escalation'));
 assert.equal((await admin.call('/admin/operations')).support_escalations_pending,0);
 // Real cryptographic ES256 registration/assertion using a synthetic authenticator.
 const pk=authenticator();
 const registration=await member.call('/account/passkeys/register/options','POST',{label:'Fixture key',password:newPassword,code:sec.totp(newSecret,tick()+1)});
 const registrationResponse=pk.registration(registration);
 await member.call('/account/passkeys/register/verify','POST',registrationResponse);
 assert.equal((await member.call('/account/passkeys')).credentials.length,1);
 assert.equal((await member.call('/session')).user!.mfa_method,'passkey');
 await member.call('/account/passkeys/register/verify','POST',registrationResponse,409);
 await member.call('/logout','POST',{});
 member.cookie='';member.csrf='';await member.call('/login','POST',{email,password:newPassword});
 assert.match((await member.call('/mfa/login','POST',{code:sec.totp(newSecret,tick()+1)},403)).error,/passkey/);
 await member.call('/finance','GET',undefined,403);
 const wrong=await member.call('/mfa/passkey/options','POST',{});
 await member.call('/mfa/passkey/verify','POST',pk.authentication(wrong,m.id,1,0x05,'https://evil.example'),403);
 await member.call('/mfa/passkey/verify','POST',pk.authentication(wrong,m.id),409);
 const noUV=await member.call('/mfa/passkey/options','POST',{});
 await member.call('/mfa/passkey/verify','POST',pk.authentication(noUV,m.id,1,0x01),403);
 const correct=await member.call('/mfa/passkey/options','POST',{});
 const assertion=pk.authentication(correct,m.id);
 await member.call('/mfa/passkey/verify','POST',assertion);
 assert.equal((await member.call('/session')).user!.mfa_method,'passkey');await member.call('/finance');
 await member.call('/mfa/passkey/verify','POST',assertion,403);
 // Phase 6 uses a separate synthetic HTTP listener so earlier requests do not exhaust the production global request limiter.
 const assuranceServer=createApp().listen(0,'127.0.0.1');await new Promise(r=>assuranceServer.once('listening',r));t.after(()=>new Promise(r=>assuranceServer.close(r)));base='http://127.0.0.1:'+(assuranceServer.address() as net.AddressInfo).port;
 // All timestamps and ciphertext changes below are synthetic fixture setup.
 const assurance=await admin.call('/admin/assurance/policy');
 const starter=assurance.current;assert.equal(starter.purge_enabled,false);
 await support.call('/admin/assurance/policy','GET',undefined,403);
 const sourceCase=await one(pool,"SELECT id FROM compliance_cases WHERE user_id=$1 AND status='approved' ORDER BY created_at DESC LIMIT 1",[m.id]);
 const pastCase=await one(pool,`INSERT INTO compliance_cases(user_id,status,risk_id,risk_label,recommendation,reviewer_id,review_note,submitted_at,identity_fingerprint,documents_fingerprint)
 SELECT user_id,'submitted',risk_id,risk_label,recommendation,reviewer_id,review_note,now()-interval '3 days',member_identity_fingerprint(user_id),member_documents_fingerprint(user_id)
 FROM compliance_cases WHERE id=$1 RETURNING id`,[sourceCase.id]);
 await pool.query('INSERT INTO compliance_results(case_id,check_id,label_snapshot,required_snapshot,outcome,evidence_ref) SELECT $1,check_id,label_snapshot,required_snapshot,outcome,evidence_ref FROM compliance_results WHERE case_id=$2',[pastCase.id,sourceCase.id]);
 await pool.query("UPDATE compliance_cases SET status='approved',approver_id=$2,decision_note='Historical synthetic approval',decided_at=now()-interval '2 days' WHERE id=$1",[pastCase.id,approverMfa.id]);
 assert.equal((await member.call('/compliance/status')).schedule.stage,'current');
 const assuranceBody={base_id:starter.id,verification_days:1,reminder_days:0,access_review_days:30,privacy_target_days:10,denied_retention_days:1,throttle_retention_days:1,risk_attempt_threshold:3,purge_enabled:true,reason:'Synthetic retention and review settings'};
 const proposal=await admin.call('/admin/assurance/policy','POST',{...assuranceBody,...await fresh(adminMfa)},201);
 await admin.call('/admin/assurance/policy/'+proposal.id+'/decide','POST',{decision:'approve',note:'Own proposal',...await fresh(adminMfa)},403);
 await approver.call('/admin/assurance/policy/'+proposal.id+'/decide','POST',{decision:'approve',note:'Independent synthetic decision',...await fresh(approverMfa)});
 await assert.rejects(runtimePool.query('UPDATE assurance_policy_changes SET verification_days=365 WHERE id=$1',[proposal.id]),/permission denied/);
 // Seed a distinctly old denied payload; never rewrite an already decided ticket.
 const oldUpload=randomUUID(),oldBytes=Buffer.from('%PDF-1.4\nSynthetic old denied record');
 await pool.query("INSERT INTO uploads(id,user_id,requirement_id,filename,mime,byte_size,sha256,encrypted_data,scan_status,created_at) VALUES($1,$2,$3,'old-fixture.pdf','application/pdf',$4,$5,$6,'clean',now()-interval '3 days')",[oldUpload,m.id,requirements[0].id,oldBytes.length,sec.hash(oldBytes),sec.seal(oldBytes,'upload:'+oldUpload)]);
 const oldTicket=await one(pool,"INSERT INTO tickets(upload_id,status,reason_id,reason_snapshot,reviewed_by,reviewed_at,created_at) VALUES($1,'denied',$2,$3,$4,now()-interval '2 days',now()-interval '3 days') RETURNING id,upload_id",[oldUpload,reasons[0].id,reasons[0].label,adminMfa.id]);
 const denied=oldTicket;
 await assert.rejects(runtimePool.query("UPDATE tickets SET status='denied' WHERE id=$1",[first.ticket]),/immutable ticket decision/);
 await assert.rejects(runtimePool.query('UPDATE uploads SET encrypted_data=NULL,payload_purged_at=now() WHERE id=$1',[denied.upload_id]),/permission denied/);
 const request=await member.call('/privacy','POST',{type_code:'erasure',description:'Synthetic privacy request'},201);
 const storedPrivacy=await one(pool,'SELECT description FROM privacy_requests WHERE id=$1',[request.id]);assert(Buffer.isBuffer(storedPrivacy.description));assert(!storedPrivacy.description.includes(Buffer.from('Synthetic privacy request')));
 assert(!(await other.call('/privacy')).requests.some((r:ApiRecord)=>r.id===request.id));
 await support.call('/admin/privacy','GET',undefined,403);
 await admin.call('/admin/privacy/purges','POST',{upload_id:denied.upload_id,reason:'Open request blocks erasure',...await fresh(adminMfa)},409);
 await admin.call('/admin/privacy/'+request.id+'/propose','POST',{outcome:'completed',response:'Synthetic reviewed response',...await fresh(adminMfa)});
 assert.equal((await member.call('/privacy')).requests.find((r:ApiRecord)=>r.id===request.id).response,null);
 const pid=(await admin.call('/admin/privacy')).requests.find((r:ApiRecord)=>r.id===request.id).decision_id;
 await admin.call('/admin/privacy/decisions/'+pid,'POST',{decision:'approve',note:'Self',...await fresh(adminMfa)},403);
 await approver.call('/admin/privacy/decisions/'+pid,'POST',{decision:'approve',note:'Independent',...await fresh(approverMfa)});
 assert.equal((await member.call('/privacy')).requests.find((r:ApiRecord)=>r.id===request.id).response,'Synthetic reviewed response');
 const purge=await admin.call('/admin/privacy/purges','POST',{upload_id:denied.upload_id,reason:'Synthetic denied payload eligible',...await fresh(adminMfa)},201);
 await assert.rejects(runtimePool.query('SELECT purge_denied_payload($1)',[purge.id]),/purge not eligible/);
 const hold=await admin.call('/admin/privacy/holds','POST',{member_id:m.id,reason:'Synthetic preservation',...await fresh(adminMfa)},201);
 await approver.call('/admin/privacy/purges/'+purge.id+'/decide','POST',{decision:'approve',note:'Blocked',...await fresh(approverMfa)},409);
 await admin.call('/admin/privacy/holds/'+hold.id+'/release','POST',{note:'Self release',...await fresh(adminMfa)},403);
 await approver.call('/admin/privacy/holds/'+hold.id+'/release','POST',{note:'Independent release',...await fresh(approverMfa)});
 await admin.call('/admin/privacy/purges/'+purge.id+'/decide','POST',{decision:'approve',note:'Self',...await fresh(adminMfa)},403);
 await approver.call('/admin/privacy/purges/'+purge.id+'/decide','POST',{decision:'approve',note:'Independent eligible purge',...await fresh(approverMfa)});
 const removed=await one(pool,'SELECT encrypted_data,payload_purged_at,sha256 FROM uploads WHERE id=$1',[denied.upload_id]);assert.equal(removed.encrypted_data,null);assert(removed.payload_purged_at&&removed.sha256);
 assert.equal((await fetch(base+'/api/documents/file/'+denied.upload_id,{headers:{Cookie:member.cookie}})).status,410);
 assert.equal((await one(pool,'SELECT status FROM tickets WHERE id=$1',[oldTicket.id])).status,'denied');
 // Policy tightening must not be reversible for a previously dated approval.
 assert.equal((await member.call('/compliance/status')).schedule.stage,'expired');
 assert.equal((await member.call('/finance')).enabled,false);
 await pool.query('UPDATE users SET mfa_counter=-1 WHERE id=$1',[m.id]);
 await member.call('/finance/transfer','POST',{asset:asset.id,amount:'1',direction:'payment_to_vault',key:randomUUID(),password:newPassword,code:sec.totp(newSecret,tick())},403);
 const extension=await admin.call('/admin/assurance/policy','POST',{...assuranceBody,base_id:proposal.id,verification_days:365,reminder_days:30,reason:'Synthetic extension must not revive old approval',...await fresh(adminMfa)},201);
 await approver.call('/admin/assurance/policy/'+extension.id+'/decide','POST',{decision:'approve',note:'Independent extension',...await fresh(approverMfa)});
 assert.equal((await member.call('/compliance/status')).schedule.stage,'expired');
 assert.equal((await member.call('/finance')).enabled,false);
 const {runAssurance}=await import('../src/services/assurance.js');
 await pool.query("INSERT INTO auth_throttle(key,attempts,window_started_at) VALUES('old-synthetic-fixture',100,now()-interval '2 days')");
 const signals=await Promise.all([runAssurance(),runAssurance()]);
 assert.equal(signals.reduce((a,x)=>a+x.members,0),2);
 assert.equal((await one(pool,"SELECT count(*)::int n FROM reverification_notices WHERE stage='due_soon'")).n,1);
 assert.equal((await one(pool,"SELECT count(*)::int n FROM reverification_notices WHERE case_id=$1 AND stage='expired'",[pastCase.id])).n,1);
 assert(!await one(pool,"SELECT key FROM auth_throttle WHERE key='old-synthetic-fixture'"));
 assert.equal((await member.call('/alerts')).filter(a=>a.kind==='assurance'&&a.title==='Membership review expired').length,1);
 const renewDocs=await member.call('/documents');assert(renewDocs.every(x=>x.renewal_allowed));
 const renewed=await submit(renewDocs[0]);assert(renewed.ticket);await admin.call('/admin/tickets/'+renewed.ticket+'/review','POST',{decision:'approved'});
 assert.equal((await member.call('/finance')).enabled,false);
 const incident=await admin.call('/admin/incidents','POST',{title:'Synthetic security case',summary:'Synthetic investigation',severity_code:'high',...await fresh(adminMfa)},201);
 await member.call('/admin/incidents','GET',undefined,403);
 await admin.call('/admin/incidents/'+incident.id+'/events','POST',{action:'resolved',note:'Skip containment',...await fresh(adminMfa)},409);
 await admin.call('/admin/incidents/'+incident.id+'/events','POST',{action:'investigating',note:'Start investigation',...await fresh(adminMfa)});
 await admin.call('/admin/incidents/'+incident.id+'/events','POST',{action:'contained',note:'Synthetic containment',...await fresh(adminMfa)});
 await admin.call('/admin/incidents/'+incident.id+'/events','POST',{action:'resolved',note:'Self closure',...await fresh(adminMfa)},403);
 await approver.call('/admin/incidents/'+incident.id+'/events','POST',{action:'resolved',note:'Independent closure',...await fresh(approverMfa)});
 const finalIncident=await admin.call('/admin/incidents/'+incident.id);assert.equal(finalIncident.incident.state,'resolved');assert.equal(finalIncident.events.length,4);assert.equal(finalIncident.incident.summary,'Synthetic investigation');assert(!((await one(pool,'SELECT summary FROM security_incidents WHERE id=$1',[incident.id])).summary.includes(Buffer.from('Synthetic investigation'))));
 await assert.rejects(runtimePool.query("DELETE FROM incident_events WHERE incident_id=$1",[incident.id]),/permission denied/);
 console.info('Starting sandbox isolation');
 // Production and gateway service never expose sandbox routes.
 await member.call('/sandbox','GET',undefined,404);
 const invalidConfig=spawnSync(process.execPath,['dist/src/config.js'],{env:{...process.env,ENABLE_PURCHASE_SANDBOX:'true'},encoding:'utf8'});
 assert.notEqual(invalidConfig.status,0);
 // Start a separate non-production instance pointed at the disposable fixture DB.
 const child=spawn(process.execPath,['dist/test/sandbox-server.js'],{env:{...process.env,NODE_ENV:'test',ENABLE_GATEWAY:'false',ENABLE_INTERNAL_TRANSFERS:'false',ENABLE_PURCHASE_SANDBOX:'true'},stdio:['ignore','pipe','pipe']});
 let output='',stderr='';child.stderr.on('data',c=>stderr+=c);
 const port=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Sandbox startup timeout '+stderr)),10000);child.on('exit',code=>{clearTimeout(timeout);reject(Error('Sandbox exit '+code+' '+stderr))});child.stdout.on('data',c=>{output+=c;const match=output.match(/SANDBOX_PORT=(\d+)/);if(match){clearTimeout(timeout);resolve(match[1]);}})});
 t.after(()=>child.kill());base='http://127.0.0.1:'+port;
 for(const c of [admin,member,other,support])c.cookie=c.cookie.replace('__Host-gnp=','gnp=');
 const liveBefore=(await pool.query('SELECT count(*)::int AS n FROM journal')).rows[0].n;
 await member.call('/sandbox/start','POST',{});await member.call('/sandbox/start','POST',{});
 assert.equal((await member.call('/sandbox')).balances.vault,'10000');
 const transfer={amount:'500',direction:'vault_to_payment',key:randomUUID()};
 await member.call('/sandbox/transfer','POST',transfer);await member.call('/sandbox/transfer','POST',transfer);
 await member.call('/sandbox/transfer','POST',{...transfer,amount:'501'},409);
 assert.equal((await member.call('/sandbox')).balances.payment,'500');
 const sm=await admin.call('/admin/sandbox/merchants','POST',{name:'Practice merchant',active:true});
 const sp=await admin.call('/admin/sandbox/products','POST',{merchant_id:sm.id,title:'Practice product',description:'Synthetic only',price:'200',active:true});
 await member.call('/sandbox/orders','POST',{product:sp.id,price:'199',key:randomUUID()},409);
 const buy={product:sp.id,price:'200',key:randomUUID()};
 const so=await member.call('/sandbox/orders','POST',buy,201);
 assert.equal((await member.call('/sandbox/orders','POST',buy,201)).id,so.id);
 await other.call('/sandbox/orders/'+so.id+'/cancel','POST',{},404);
 await support.call('/admin/sandbox','GET',undefined,403);
 await admin.call('/admin/sandbox/orders/'+so.id+'/transition','POST',{status:'settled'});
 await member.call('/sandbox/orders/'+so.id+'/cancel','POST',{},409);
 const dispute=await member.call('/sandbox/orders/'+so.id+'/dispute','POST',{reason:'Synthetic refund'},201);
 await admin.call('/admin/sandbox/disputes/'+dispute.id+'/decide','POST',{decision:'approved',note:'Fixture approved'});
 await admin.call('/admin/sandbox/disputes/'+dispute.id+'/decide','POST',{decision:'approved',note:'Duplicate'},409);
 const so2=await member.call('/sandbox/orders','POST',{...buy,key:randomUUID()},201);
 await member.call('/sandbox/orders/'+so2.id+'/cancel','POST',{});
 assert.deepEqual((await member.call('/sandbox')).balances,{vault:'9500',payment:'500',hold:'0',spent:'0'});
 // Two concurrent transfers cannot spend the same balance.
 const race=await Promise.allSettled([member.call('/sandbox/transfer','POST',{amount:'400',direction:'payment_to_vault',key:randomUUID()}),member.call('/sandbox/transfer','POST',{amount:'400',direction:'payment_to_vault',key:randomUUID()})]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await member.call('/sandbox')).balances.payment,'100');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM journal')).rows[0].n,liveBefore);
 await assert.rejects(runtimePool.query('UPDATE sandbox_journal SET amount=1'),/permission denied/);
 await assert.rejects(pool.query('DELETE FROM sandbox_journal'),/immutable/);

 // Recovery cannot preserve the old passkey or grant an ordinary session.
 await member.call('/logout','POST',{});member.cookie='';member.csrf='';
 await member.call('/login','POST',{email,password:newPassword});
 await member.call('/mfa/recovery/start','POST',{code:regenerated.recoveryCodes[0]});
 assert.equal((await pool.query('SELECT count(*)::int n FROM passkeys WHERE user_id=$1',[m.id])).rows[0].n,0);
 await member.call('/finance','GET',undefined,403);

});
