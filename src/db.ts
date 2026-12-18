import type {Database,Row,Transaction} from './contracts.js';
import pg from 'pg';
import {notificationEmail} from './mail.js';
import { config } from './config.js';
export const pool = new pg.Pool({connectionString:config.database, max:12, connectionTimeoutMillis:5000, statement_timeout:15000, idle_in_transaction_session_timeout:15000});
// pg removes disconnected idle clients. Active transactions still surface their
// failure to the caller. Never implicitly replay a financial operation.
pool.on('error',()=>console.error('Idle database connection lost'));
export const query = (sql:string, args:unknown[]=[]) => pool.query(sql,args);
export const one = async <T extends Row=Row>(db:Database,sql:string,args:unknown[]=[]) => (await db.query<T>(sql,args)).rows[0];
export async function tx<T>(fn:Transaction<T>) {
 const c = await pool.connect();
 try { await c.query('BEGIN'); const result=await fn(c); await c.query('COMMIT'); return result; }
 catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
export async function audit(db:Database, actor:string|null, action:string,target:string|null, details:object={}) {
 await db.query('INSERT INTO audit_log(actor_id,action,target_id,details) VALUES($1,$2,$3,$4)',[actor,action,target,JSON.stringify(details)]);
}
export async function alert(db:Database,user:string,title:string,body:string,kind='update') {
 const template=await one(db,'SELECT t.in_app,p.display_name FROM notice_templates t CROSS JOIN platform_brand p WHERE t.kind=$1',[kind]);
 if(template)body=template.in_app.replaceAll('{brand}',()=>template.display_name).replaceAll('{kind}',()=>kind)+'\n'+body;
 await db.query('INSERT INTO alerts(user_id,title,body,kind) VALUES($1,$2,$3,$4)',[user,title,body,kind]);
 await notificationEmail(db,user,kind);
}
