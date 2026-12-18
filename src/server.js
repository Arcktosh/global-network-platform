import express from 'express';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import {fileURLToPath} from 'node:url';
import {config} from './config.js';
import {pool} from './db.js';
import {assertReady} from './readiness.js';
import {authRoutes,loadSession,csrf} from './auth.js';
import {documentRoutes} from './documents.js';
import {communicationRoutes} from './communication.js';
import {financeRoutes,gatewayRoutes} from './finance.js';
import {governanceRoutes} from './governance.js';
import {operationsRoutes} from './operations.js';
import {statementRoutes} from './statements.js';
import {sandboxRoutes} from './sandbox.js';
import {passkeyRoutes} from './passkeys.js';
import {staffRoutes} from './staff.js';
import {complianceRoutes} from './compliance.js';
export function createApp(){
 const app=express();
 app.disable('x-powered-by');
 if(config.trustProxy)app.set('trust proxy',1);
 app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],imgSrc:["'self'","data:"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],upgradeInsecureRequests:config.prod?[]:null}},strictTransportSecurity:config.prod?undefined:false}));
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');next()});
 const limit=(windowMs,limit)=>rateLimit({windowMs,limit,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many requests. Please try again later.'}});
 app.use(limit(60000,240));
 gatewayRoutes(app,express.raw({type:'application/json',limit:'64kb'}),limit(60000,120));
 app.use('/api',express.json({limit:'64kb'}),loadSession,csrf);
 authRoutes(app,limit(900000,40));
 passkeyRoutes(app,limit(900000,40));
 staffRoutes(app,limit(900000,20));
 complianceRoutes(app);
 documentRoutes(app,limit(60000,8));
 communicationRoutes(app);
 financeRoutes(app,limit(60000,10));
 governanceRoutes(app,limit(60000,24));
 sandboxRoutes(app,limit(60000,30));
 statementRoutes(app);
 operationsRoutes(app);
 app.get('/healthz',async(req,res)=>{await pool.query('SELECT 1');res.json({ok:true})});
 app.get('/readyz',async(req,res)=>{try{await assertReady(pool);res.json({ready:true});}catch{res.status(503).json({ready:false});}});
 app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url)),{index:'index.html',maxAge:0}));
 app.use((req,res)=>res.status(404).json({error:'Not found'}));
 app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  const status=err.status|| (err.code==='LIMIT_FILE_SIZE'?413:err.code==='23505'?409:err.code==='P0001'&&err.message==='insufficient funds'?409:500);
  if(status>=500)console.error('Request failed',{code:err.code||'internal',route:req.route?.path||'unmatched'});
  const message=status===500?'Something went wrong. Please try again.':err.code==='23505'?'A matching record already exists.':err.code==='LIMIT_FILE_SIZE'?'File exceeds size limit.':err.message;
  res.status(status>=400&&status<=599?status:500).json({error:message});
 });
 return app;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 await assertReady(pool);
 const server=createApp().listen(config.port,()=>console.log('Global Network Platform listening on '+config.port));
 server.requestTimeout=30000;
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await pool.end();process.exit(0)}));
}
