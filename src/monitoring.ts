import type {Database} from './contracts.js';
import {createHmac,randomUUID} from 'node:crypto';

// Keep the external data contract narrow, even if more columns are added to views.
const metrics=new Set([
 'ledger_mismatches','integrity_exceptions','incidents_overdue','operations_stale',
 'reconciliation_stale','mail_overdue','newsletters_overdue','support_escalations_pending',
 'support_escalations_unrouted','overdue_or_legacy_orders','privacy_overdue',
 'authentication_activity_signals','activity_signals','open_incidents','expired_member_reviews',
 'staff_reviews_due','assets_without_enabled_policy','support_overdue','mail_pending'
]);
interface MonitorRule {metric:string;severity:string;threshold:number}
export interface WebhookOptions {method:'POST';redirect:'error';signal:AbortSignal;headers:Record<string,string>;body:string}
export function evaluate(snapshot:Record<string,unknown>,rules:MonitorRule[]){
 const seen=new Set(),alerts=[];
 for(const {metric,severity,threshold} of rules){
  const value=snapshot[metric];
  const count=typeof value==='boolean'?Number(value):value;
  if(!metrics.has(metric)||seen.has(metric)||typeof count!=='number'||!Number.isSafeInteger(count)||count<0||
     !['critical','warning'].includes(severity)||!Number.isSafeInteger(threshold)||threshold<1||
     (typeof value==='boolean'&&threshold!==1))throw Error('Invalid monitoring rule or sample');
  seen.add(metric);
  if(count>=threshold)alerts.push({metric,severity,count,threshold});
 }
 for(const key of ['ledger_mismatches','integrity_exceptions','operations_stale','reconciliation_stale']){
  if(!rules.some(r=>r.metric===key&&r.severity==='critical'&&r.threshold===1))
   throw Error('Critical monitoring rule unavailable');
 }
 return alerts;
}
export async function readHealth(db:Database){
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  const {rows:[snapshot]}=await db.query('SELECT * FROM operations_health CROSS JOIN governance_health CROSS JOIN monitor_assurance() CROSS JOIN worker_health');
  const {rows:rules}=await db.query<MonitorRule>('SELECT metric,severity,threshold FROM monitor_rules ORDER BY metric');
  const alerts=evaluate(snapshot,rules);
  await db.query('COMMIT');
  return {snapshot,alerts};
 }catch(error){await db.query('ROLLBACK');throw error;}
}
export function receiver(env:NodeJS.ProcessEnv){
 const {ALERT_WEBHOOK_URL:url,ALERT_SIGNING_KEY:key,ALERT_SOURCE:source}=env;
 if(!url&&!key&&!source)return null;
 const endpoint=new URL(url??'');
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash||
    !/^[A-Za-z0-9_-]{1,64}$/.test(source||'')||!key||Buffer.from(key,'base64').length!==32||
    Buffer.from(key,'base64').toString('base64')!==key)throw Error('Invalid alert configuration');
 return {endpoint,source,key:Buffer.from(key,'base64')};
}
export async function deliver(target:NonNullable<ReturnType<typeof receiver>>,alerts:ReturnType<typeof evaluate>,send:(url:URL,options:WebhookOptions)=>Promise<Response>=fetch){
 // The receiver reconciles the FULL active set per source, including clean heartbeats.
 const timestamp=String(Math.floor(Date.now()/1000));
 const body=JSON.stringify({version:1,source:target.source,id:randomUUID(),timestamp,alerts});
 const signature=createHmac('sha256',target.key).update(timestamp+'.'+body).digest('hex');
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await send(target.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json','X-GNP-Timestamp':timestamp,'X-GNP-Signature':signature},body});
   await r.body?.cancel();
   if(r.ok)return;
   if(r.status<500&&r.status!==429)break;
  }catch{/* Do not log URLs, headers or response data. */}
  if(attempt<2)await new Promise(resolve=>setTimeout(resolve,250*2**attempt));
 }
 throw Error('Alert delivery failed');
}
