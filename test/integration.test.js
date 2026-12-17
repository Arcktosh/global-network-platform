import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
test('member onboarding, authorization, gateway idempotency, ledger and purchase settlement', {skip:!process.env.TEST_DATABASE_URL,timeout:90000},async t=>{
 // Run only against a disposable database. Synthetic scanner and provider; no real funds.
 const scanner=net.createServer(socket=>{let b=Buffer.alloc(0);socket.on('data',c=>{b=Buffer.concat([b,c]);if(b.length>14&&b.subarray(-4).equals(Buffer.alloc(4)))socket.write('stream: OK\0')})});
 await new Promise(r=>scanner.listen(0,'127.0.0.1',r)); t.after(()=>scanner.close());
 Object.assign(process.env,{DATABASE_URL:process.env.TEST_DATABASE_URL,NODE_ENV:'production',APP_ORIGIN:'https://test.example',DATA_KEY:Buffer.alloc(32,5).toString('base64'),GATEWAY_SECRET:Buffer.alloc(32,9).toString('base64'),ENABLE_GATEWAY:'true',CLAMD_PORT:String(scanner.address().port),CLAMD_HOST:'127.0.0.1'});
 const migration=spawnSync(process.execPath,['src/migrate.js'],{env:process.env,encoding:'utf8'});assert.equal(migration.status,0,migration.stderr);
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 await pool.query("CREATE ROLE gnp_runtime LOGIN PASSWORD 'synthetic-runtime-only'");
 await pool.query(await readFile(new URL('../db/permissions.sql',import.meta.url),'utf8'));
 const runtimeUrl=new URL(process.env.TEST_DATABASE_URL);runtimeUrl.username='gnp_runtime';runtimeUrl.password='synthetic-runtime-only';
 process.env.DATABASE_URL=runtimeUrl.toString();
 const {pool:runtimePool,one,tx}=await import('../src/db.js'),{createApp}=await import('../src/server.js');
 const sec=await import('../src/security.js'),{post,accounts}=await import('../src/finance.js');
 const server=createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await runtimePool.end();await pool.end()});
 const base='http://127.0.0.1:'+server.address().port,tag=randomUUID().slice(0,8),password='integration-test-password';
 const tick=()=>Math.floor(Date.now()/30000);
 class Client{
  cookie='';csrf='';
  async call(path,method='GET',body,expected=200,origin='https://test.example'){
   const headers={Origin:origin,'X-CSRF-Token':this.csrf,Cookie:this.cookie};
   if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';
   const r=await fetch(base+'/api'+path,{method,headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
   const cookie=r.headers.get('set-cookie');if(cookie)this.cookie=cookie.split(';')[0];
   const data=await r.json();assert.equal(r.status,expected,JSON.stringify(data));if(data.csrf)this.csrf=data.csrf;if(data.user?.csrf)this.csrf=data.user.csrf;return data;
  }
  async mfaSetup(email){
   await this.call('/mfa/setup','POST',{password});const u=await one(pool,'SELECT * FROM users WHERE email=$1',[email]);
   const secret=sec.unseal(u.mfa_pending,'mfa:'+u.id);await this.call('/mfa/enable','POST',{code:sec.totp(secret,tick()-1)});return {id:u.id,secret};
  }
 }
 const member=new Client(),admin=new Client(),other=new Client();
 const email=tag+'@example.test',adminEmail='admin-'+tag+'@example.test',otherEmail='other-'+tag+'@example.test';
 const ph=await sec.passwordHash(password);
 await pool.query("INSERT INTO users(name,email,password_hash,role,status) VALUES('Admin',$1,$2,'admin','verified')",[adminEmail,ph]);
 await member.call('/register','POST',{name:'Member',email,password},202);
 await member.call('/login','POST',{email,password});
 await member.call('/admin/tickets','GET',undefined,403);
 await member.call('/profile','PATCH',{name:'CSRF',phone:'',country:'',newsletter:true},403,'https://evil.example');
 await admin.call('/login','POST',{email:adminEmail,password});
 await admin.call('/admin/tickets','GET',undefined,403);
 await admin.mfaSetup(adminEmail);
 const m=await member.mfaSetup(email);
 await admin.call('/admin/members/'+m.id+'/status','POST',{status:'verified'},409);
 const requirements=await member.call('/documents'),reasons=await admin.call('/admin/reasons');
 const submit=async r=>{const form=new FormData();form.append('file',new Blob(['%PDF-1.4\nsynthetic fixture\n%%EOF'],{type:'application/pdf'}),'fixture.pdf');return member.call('/documents/'+r.id,'POST',form,201)};
 const first=await submit(requirements[0]);await admin.call('/admin/tickets/'+first.ticket+'/review','POST',{decision:'denied',reason_id:reasons[0].id,note:'Resubmit'});
 assert.equal((await member.call('/documents'))[0].status,'denied');
 for(const r of requirements){const a=await submit(r);await admin.call('/admin/tickets/'+a.ticket+'/review','POST',{decision:'approved'});}
 await admin.call('/admin/members/'+m.id+'/status','POST',{status:'verified'});
 const thread=await member.call('/threads','POST',{subject:'Support',body:'Question'},201);
 await admin.call('/threads/'+thread.id+'/messages','POST',{body:'Reply'});
 await other.call('/register','POST',{name:'Other',email:otherEmail,password},202);await other.call('/login','POST',{email:otherEmail,password});
 await other.call('/threads/'+thread.id,'GET',undefined,404);
 const asset=await one(pool,"INSERT INTO assets(symbol,network,scale,min_confirmations,active) VALUES($1,'testnet-fixture',6,2,true) RETURNING id",['TEST-'+tag]);
 const merchant=await one(pool,"INSERT INTO merchants(name,asset_id,destination,active) VALUES('Synthetic merchant',$1,'fixture-destination',true) RETURNING id",[asset.id]);
 const product=await one(pool,"INSERT INTO products(merchant_id,title,amount,active) VALUES($1,'Synthetic purchase',100,true) RETURNING id",[merchant.id]);
 const gateway=async(event,expected=200,bad=false)=>{
  const b=JSON.stringify(event),timestamp=String(Math.floor(Date.now()/1000)),sig=sec.gatewaySignature(Buffer.alloc(32,9),timestamp,'POST','/gateway/v1/events',Buffer.from(b));
  const r=await fetch(base+'/gateway/v1/events',{method:'POST',headers:{'Content-Type':'application/json','X-GNP-Timestamp':timestamp,'X-GNP-Signature':bad?'0'.repeat(64):sig},body:b});assert.equal(r.status,expected,await r.text());
 };
 const addr='fixture-'+tag;
 const assigned={event_id:tag+'-addr',type:'address.assigned',user_id:m.id,asset_id:asset.id,address:addr};
 await gateway(assigned,401,true);await gateway(assigned);
 const deposit={event_id:tag+'-deposit',type:'deposit.confirmed',asset_id:asset.id,address:addr,amount:'1000',transfer_id:tag+'-transfer',confirmations:5};
 await gateway(deposit);await gateway(deposit);await gateway({...deposit,event_id:tag+'-deposit-retry'});
 await gateway({...deposit,event_id:tag+'-different',amount:'1001'},409);
 assert.equal((await member.call('/finance')).assets.find(a=>a.id===asset.id).vault,'1000');
 await pool.query("UPDATE settings SET value='false' WHERE key='funds_paused'");
 const command={asset:asset.id,amount:'600',direction:'vault_to_payment',password,code:sec.totp(m.secret,tick()),key:randomUUID()};
 await member.call('/finance/transfer','POST',command);
 await member.call('/finance/transfer','POST',command);
 await member.call('/finance/transfer','POST',{...command,amount:'601'},409);
 await member.call('/orders','POST',{asset:asset.id,product:product.id,amount:'101',password,code:sec.totp(m.secret,tick()+1),key:randomUUID()},409);
 const order=await member.call('/orders','POST',{asset:asset.id,product:product.id,amount:'100',password,code:sec.totp(m.secret,tick()+1),key:randomUUID()},202);
 const settled={event_id:tag+'-settle',type:'order.settled',order_id:order.id,asset_id:asset.id,amount:'100',provider_reference:tag+'-settlement'};
 await gateway(settled);await gateway(settled);
 const f=(await member.call('/finance')).assets.find(a=>a.id===asset.id);assert.deepEqual([f.vault,f.payment,f.hold],['400','500','0']);
 const ac=await tx(c=>accounts(c,m.id,asset.id));
 const moves=await Promise.allSettled([tx(c=>post(c,{asset:asset.id,debit:ac.payment.id,credit:ac.vault.id,amount:'400',kind:'payment_to_vault',reference:tag+'-race-a'})),tx(c=>post(c,{asset:asset.id,debit:ac.payment.id,credit:ac.vault.id,amount:'400',kind:'payment_to_vault',reference:tag+'-race-b'}))]);
 assert.equal(moves.filter(x=>x.status==='fulfilled').length,1);
 const totals=(await admin.call('/admin/finance')).assets.find(a=>a.id===asset.id);assert.equal(totals.net,'0');assert.equal(totals.mismatched_accounts,0);
 await assert.rejects(runtimePool.query('UPDATE accounts SET balance=999 WHERE id=$1',[ac.vault.id]),/permission denied/);
 await assert.rejects(pool.query('DELETE FROM journal WHERE asset_id=$1',[asset.id]),/immutable/);
});
