// Bind the restored application only on loopback and issue read-only requests.
import assert from 'node:assert/strict';
import {once} from 'node:events';

const target=new URL(process.env.DATABASE_URL??'');
if(!['localhost','127.0.0.1'].includes(target.hostname)||target.username!=='gnp_runtime'||
   [...target.searchParams].some(([k,v])=>k!=='host'||!/^\/tmp\/gnp-drill\.[a-zA-Z0-9]+$/.test(v)))
 throw Error('Isolated runtime target required');
Object.assign(process.env,{NODE_ENV:'production',APP_ORIGIN:'https://recovery.invalid',

 ENABLE_INTERNAL_TRANSFERS:'false',ENABLE_GATEWAY:'false',GATEWAY_SECRET:'',ENABLE_PURCHASE_SANDBOX:'false',ALLOW_UNSCANNED_DEMO:'false'});
const {createApp}=await import('../src/server.js');
const {pool}=await import('../src/db.js');
const server=createApp().listen(0,'127.0.0.1');
try{
 await once(server,'listening');
 const {unseal}=await import('../src/security.js');
 const {rows:[sample]}=await pool.query("SELECT id,mfa_secret FROM users WHERE mfa_secret IS NOT NULL LIMIT 1");
 assert(sample,'Expected synthetic MFA record');
 const secret=unseal(sample.mfa_secret,'mfa:'+sample.id);
 try{assert.equal(secret.length,20);}finally{secret.fill(0);}
 const get=(path:string)=>fetch('http://127.0.0.1:'+(server.address() as import('node:net').AddressInfo).port+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
 assert.deepEqual(await (await get('/readyz')).json(),{ready:true});
 assert.equal((await get('/api/branding')).status,200);
 assert.equal((await get('/api/admin/operations')).status,401);
 assert.equal((await get('/gateway/v1/orders')).status,503);
 console.log('Recovered service ready, public branding available, anonymous administration blocked and gateway disabled');
}finally{server.close();await pool.end();}
