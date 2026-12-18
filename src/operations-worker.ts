import {deliverPush} from './services/experience.js';
import {notifyRenewals} from './services/management.js';
import {runPlans} from "./services/plans.js";
import {pool,tx} from './db.js';
import {publishDue} from './news-publisher.js';
import {captureReconciliation} from './services/governance.js';
import {runAssurance} from './services/assurance.js';
import {escalateDue} from './support-escalation.js';
try{
 const renewals=await notifyRenewals(),plans=await runPlans(),newsletters=await publishDue(),support=await escalateDue(),reconciliation=await tx(db=>captureReconciliation(db)),assurance=await runAssurance();
 // Clean expired sessions; challenge rows cascade and cannot accumulate after expiry.
 const expired=await pool.query("DELETE FROM sessions WHERE expires_at<=now() OR last_seen_at<=now()-interval '30 minutes'");
 const pushed=await deliverPush();
 await pool.query('SELECT complete_operations_run()');
 console.log(JSON.stringify({pushed,renewals,plans,newsletters,support,reconciliation,assurance,expired_sessions:expired.rowCount}));
}finally{await pool.end();}
