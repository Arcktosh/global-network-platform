import {pool,tx} from './db.js';
import {publishDue} from './news-publisher.js';
import {captureReconciliation} from './governance.js';
import {escalateDue} from './support-escalation.js';
try{
 const newsletters=await publishDue(),support=await escalateDue(),reconciliation=await tx(db=>captureReconciliation(db));
 // Clean expired sessions; challenge rows cascade and cannot accumulate after expiry.
 const expired=await pool.query("DELETE FROM sessions WHERE expires_at<=now() OR last_seen_at<=now()-interval '30 minutes'");
 console.log(JSON.stringify({newsletters,support,reconciliation,expired_sessions:expired.rowCount}));
}finally{await pool.end();}
