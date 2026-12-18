// Bounded smoke/load probe. Use ONLY a disposable staging instance or explicit local staging tunnel.
import {performance} from 'node:perf_hooks';
if(process.env.LOAD_TEST_CONFIRM!=='YES')throw Error('Set LOAD_TEST_CONFIRM=YES for disposable staging only');
const host=new URL(process.env.LOAD_TEST_URL||'http://127.0.0.1:3000');
if(!['localhost','127.0.0.1','[::1]'].includes(host.hostname)||!['http:','https:'].includes(host.protocol)||host.username||host.password)throw Error('Only a loopback staging URL is allowed');
const count=Number(process.env.LOAD_TEST_REQUESTS||100),workers=Number(process.env.LOAD_TEST_CONCURRENCY||8);
if(!Number.isInteger(count)||count<1||count>180||!Number.isInteger(workers)||workers<1||workers>16)throw Error('Bounded to 180 requests and 16 concurrent workers');
const paths=['/healthz','/readyz','/api/branding','/api/session','/'];
let next=0,failed=0;const durations:number[]=[];
await Promise.all(Array.from({length:workers},async()=>{
 while(true){const i=next++;if(i>=count)return;const start=performance.now();
  try{const r=await fetch(new URL(paths[i%paths.length],host),{signal:AbortSignal.timeout(10000),redirect:'error'});await r.arrayBuffer();if(!r.ok)failed++;}catch{failed++;}
  durations.push(performance.now()-start);
 }
}));
durations.sort((a,b)=>a-b);const p95=durations[Math.ceil(durations.length*.95)-1];
console.log(JSON.stringify({requests:count,concurrency:workers,failed,p95_ms:Math.round(p95),max_ms:Math.round(durations.at(-1)!)}));
if(failed||p95>2000)process.exitCode=1;
