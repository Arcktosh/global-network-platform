import pg from 'pg';
import {readHealth,receiver,deliver} from './monitoring.js';

let snapshot,alerts;
try{
 if(!process.env.MONITOR_DATABASE_URL)throw Error();
 const db=new pg.Client({connectionString:process.env.MONITOR_DATABASE_URL,statement_timeout:15000,connectionTimeoutMillis:5000});
 try{
  await db.connect();
  ({snapshot,alerts}=await readHealth(db));
 }finally{await db.end();}
}catch{
 // Never report a clean sample when PostgreSQL or a required rule is unavailable.
 alerts=[{metric:'monitor_unavailable',severity:'critical',count:1,threshold:1}];
}
console.log(JSON.stringify({...snapshot,alerts}));
if(alerts.length)process.exitCode=1;
try{
 const target=receiver(process.env);
 if(target)await deliver(target,alerts);
}catch{
 console.error('Monitor delivery or configuration failure');
 process.exitCode=2;
}
