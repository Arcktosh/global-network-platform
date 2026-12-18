import pg from 'pg';
if(!process.env.MONITOR_DATABASE_URL)throw Error('Set MONITOR_DATABASE_URL to restricted gnp_monitor credentials');
const db=new pg.Client({connectionString:process.env.MONITOR_DATABASE_URL,statement_timeout:15000});
await db.connect();
try{
 const {rows:[status]}=await db.query('SELECT * FROM operations_health');
 const {rows:[governance]}=await db.query('SELECT * FROM governance_health');
 const {rows:[assurance]}=await db.query('SELECT * FROM assurance_health');
 console.log(JSON.stringify({...status,...governance,...assurance}));
 // Historical failed mail and support SLA are informational; alert on backlog, overdue publications and ledger inconsistencies.
 if(assurance.privacy_overdue||assurance.incidents_overdue||governance.integrity_exceptions||governance.overdue_or_legacy_orders||governance.reconciliation_stale||status.ledger_mismatches||status.mail_overdue||status.newsletters_overdue||status.support_escalations_pending||status.support_escalations_unrouted)process.exitCode=1;
}finally{await db.end();}
