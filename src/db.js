import pg from 'pg';
import {notificationEmail} from './mail.js';
import { config } from './config.js';
export const pool = new pg.Pool({connectionString:config.database, max:12, connectionTimeoutMillis:5000, statement_timeout:15000, idle_in_transaction_session_timeout:15000});
// pg removes disconnected idle clients. Active transactions still surface their
// failure to the caller. Never implicitly replay a financial operation.
pool.on('error',()=>console.error('Idle database connection lost'));
export const query = (sql, args=[]) => pool.query(sql,args);
export const one = async (db,sql,args=[]) => (await db.query(sql,args)).rows[0];
export async function tx(fn) {
 const c = await pool.connect();
 try { await c.query('BEGIN'); const result=await fn(c); await c.query('COMMIT'); return result; }
 catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
export async function audit(db, actor, action,target, details={}) {
 await db.query('INSERT INTO audit_log(actor_id,action,target_id,details) VALUES($1,$2,$3,$4)',[actor,action,target,JSON.stringify(details)]);
}
export async function alert(db,user,title,body,kind='update') {
 await db.query('INSERT INTO alerts(user_id,title,body,kind) VALUES($1,$2,$3,$4)',[user,title,body,kind]);
 await notificationEmail(db,user,kind);
}
