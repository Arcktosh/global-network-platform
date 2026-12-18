// Bind the restored application only on loopback and issue read-only requests.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
const target=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(target.hostname)||target.username!=='gnp_runtime'||
   [...target.searchParams].some(([k,v])=>k!=='host'||!/^\/tmp\/gnp-drill\.[a-zA-Z0-9]+$/.test(v)))
 throw Error('Isolated runtime target required');
Object.assign(process.env,{NODE_ENV:'production',APP_ORIGIN:'https://recovery.invalid',
 DATA_KEY:process.env.DATA_KEY||randomBytes(32).toString('base64'),
 ENABLE_GATEWAY:'false',GATEWAY_SECRET:'',ENABLE_PURCHASE_SANDBOX:'false',ALLOW_UNSCANNED_DEMO:'false'});
const {createApp}=await import('../src/server.js');
const {pool}=await import('../src/db.js');
const server=createApp().listen(0,'127.0.0.1');
try{
 await once(server,'listening');
 const get=path=>fetch('http://127.0.0.1:'+server.address().port+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
 assert.deepEqual(await (await get('/readyz')).json(),{ready:true});
 assert.equal((await get('/api/branding')).status,200);
 assert.equal((await get('/api/admin/operations')).status,401);
 assert.equal((await get('/gateway/v1/orders')).status,503);
 console.log('Recovered service ready, public branding available, anonymous administration blocked and gateway disabled');
}finally{server.close();await pool.end();}
