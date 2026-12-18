import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {deliver,receiver,evaluate} from '../src/monitoring.js';

const rules=['ledger_mismatches','integrity_exceptions','operations_stale','reconciliation_stale']
 .map(metric=>({metric,severity:'critical',threshold:1}));
const healthy={ledger_mismatches:0,integrity_exceptions:0,operations_stale:false,reconciliation_stale:false};
const options={ALERT_SOURCE:'ci',ALERT_WEBHOOK_URL:'https://example.invalid/events',ALERT_SIGNING_KEY:Buffer.alloc(32,3).toString('base64')};
test('invalid monitoring data fails closed and only permitted active metrics leave the monitor',()=>{
 assert.deepEqual(evaluate(healthy,rules),[]);
 assert.throws(()=>evaluate(healthy,rules.slice(1)));
 assert.throws(()=>evaluate({...healthy,ledger_mismatches:null},rules));
 assert.throws(()=>evaluate({...healthy,private:42},[...rules,{metric:'private',severity:'warning',threshold:1}]));
 const alerts=evaluate({...healthy,operations_stale:true,mail_pending:4,secret:'sensitive'},[...rules,{metric:'mail_pending',severity:'warning',threshold:5}]);
 assert.deepEqual(alerts,[{metric:'operations_stale',severity:'critical',threshold:1,count:1}]);
});
test('signed HTTPS delivery retries with stable identity and sends a clean heartbeat',async()=>{
 assert.equal(receiver({}),null);
 for(const patch of [{ALERT_SOURCE:''},{ALERT_WEBHOOK_URL:'http://localhost'},{ALERT_SIGNING_KEY:'invalid'}])
  assert.throws(()=>receiver({...options,...patch}));
 const target=receiver(options)!,calls:import('../src/monitoring.js').WebhookOptions[]=[];
 await deliver(target,[],async(url,init)=>{
  calls.push(init);
  return new Response(null,{status:calls.length===1?503:204});
 });
 assert.equal(calls.length,2);
 const [a,b]=calls;
 assert.equal(a.body,b.body);
 assert.deepEqual(JSON.parse(a.body).alerts,[]);
 assert.equal(a.redirect,'error');
 assert.equal(a.headers['X-GNP-Signature'],createHmac('sha256',target.key).update(a.headers['X-GNP-Timestamp']+'.'+a.body).digest('hex'));
 await assert.rejects(deliver(target,[],async()=>new Response(null,{status:403})),/delivery failed/);
});
