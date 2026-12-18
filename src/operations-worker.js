import {pool} from './db.js';
import {publishDue} from './news-publisher.js';
import {escalateDue} from './support-escalation.js';
try{
 const newsletters=await publishDue(),support=await escalateDue();
 // Clean expired sessions; challenge rows cascade and cannot accumulate after expiry.
 const expired=await pool.query("DELETE FROM sessions WHERE expires_at<=now() OR last_seen_at<=now()-interval '30 minutes'");
 console.log(JSON.stringify({newsletters,support,expired_sessions:expired.rowCount}));
}finally{await pool.end();}
