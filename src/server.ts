import {orderRoutes} from './api/orders.js';
import {sharingRoutes} from './api/sharing.js';
import {experienceRoutes} from './api/experience.js';
import {managementRoutes} from './api/management.js';
import {commerceRoutes} from './api/commerce.js';
import {billingRoutes} from "./api/billing.js";
import {planRoutes} from "./api/plans.js";
import {internalRoutes} from './api/internal.js';
import {membershipRoutes} from './api/membership.js';
import express from 'express';
import {loadSession,csrf} from './guards.js';
import {healthRoutes} from './api/health.js';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import {fileURLToPath} from 'node:url';
import {config} from './config.js';
import {pool} from './db.js';
import {assertReady} from './readiness.js';
import {authRoutes} from './api/auth.js';
import {documentRoutes} from './api/documents.js';
import {communicationRoutes} from './api/communication.js';
import {protectionRoutes} from './api/protection.js';
import {financeRoutes,gatewayRoutes} from './api/finance.js';
import {governanceRoutes} from './api/governance.js';
import {operationsRoutes} from './api/operations.js';
import {statementRoutes} from './api/statements.js';
import {sandboxRoutes} from './api/sandbox.js';
import {passkeyRoutes} from './api/passkeys.js';
import {staffRoutes} from './api/staff.js';
import {assuranceRoutes} from './api/assurance.js';
import {complianceRoutes} from './api/compliance.js';
import {staticPortal,staticChunks} from './web.js';
export function createApp(devPortal?:express.RequestHandler){
 if(devPortal && config.prod)throw Error('Development middleware is disabled in production');
 const app=express();
 app.disable('x-powered-by');
 if(config.trustProxy)app.set('trust proxy',1);
 app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],imgSrc:["'self'","data:"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],upgradeInsecureRequests:config.prod?[]:null}},strictTransportSecurity:config.prod?undefined:false}));
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');next()});
 const limit=(windowMs:number,limit:number)=>rateLimit({windowMs,limit,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many requests. Please try again later.'}});
 // Next's content-addressed chunks must not consume the API request budget.
 if(!devPortal)app.use('/_next/static',staticChunks());
 app.use(limit(60000,240));
 gatewayRoutes(app,express.raw({type:'application/json',limit:'64kb'}),limit(60000,120));
 app.use('/api',express.json({limit:'64kb'}),loadSession,csrf);
 protectionRoutes(app,limit(60000,20));
 authRoutes(app,limit(900000,40));
 passkeyRoutes(app,limit(900000,40));
 staffRoutes(app,limit(900000,20));
 complianceRoutes(app);
 assuranceRoutes(app,limit(60000,40));
 membershipRoutes(app,limit(60000,30));
 documentRoutes(app,limit(60000,8));
 communicationRoutes(app);
 financeRoutes(app,limit(60000,10));
 orderRoutes(app,limit(60000,48));
 sharingRoutes(app,limit(60000,30));
 experienceRoutes(app,limit(60000,18));
 managementRoutes(app,limit(60000,24));
 commerceRoutes(app,limit(60000,18));
 billingRoutes(app,limit(60000,36));
 planRoutes(app,limit(60000,24));
 internalRoutes(app,limit(60000,10),limit(60000,15));
 governanceRoutes(app,limit(60000,24));
 sandboxRoutes(app,limit(60000,30));
 statementRoutes(app);
 operationsRoutes(app);
 healthRoutes(app);
 const portal=devPortal??staticPortal();
 app.use((req,res,next)=>{
  if(!['GET','HEAD'].includes(req.method)||/^\/(api|gateway)(\/|$)/i.test(req.path))return next();
  return portal(req,res,next);
 });
 app.use((req,res)=>res.status(404).json({error:'Not found'}));
 app.use((err:Error & {status?:number;code?:string},req:import('express').Request,res:import('express').Response,next:import('express').NextFunction)=>{
  if(res.headersSent)return next(err);
  if(err.code==='P0001'&&['spending restricted','invalid release transition','incompatible roles','joint approval required'].includes(err.message))return res.status(409).json({error:err.message});
  if(err.code==='P0001'&&['account spending limit','beneficiary waiting period'].includes(err.message))
   return res.status(409).json({error:err.message==='account spending limit'?'Account spending limit exceeded':'Beneficiary waiting period has not ended'});
  const status=err.status|| (err.code==='LIMIT_FILE_SIZE'?413:err.code==='23505'?409:err.code==='P0001'&&err.message==='insufficient funds'?409:500);
  if(status>=500)console.error('Request failed',{code:err.code||'internal',route:req.route?.path||'unmatched'});
  const message=status===500?'Something went wrong. Please try again.':err.code==='23505'?'A matching record already exists.':err.code==='LIMIT_FILE_SIZE'?'File exceeds size limit.':err.message;
  res.status(status>=400&&status<=599?status:500).json({error:message});
 });
 return app;
}
// Hosted Express imports a handler. The standalone process owns its listener.
const hosted = process.env.VERCEL === '1';
if (hosted) await assertReady(pool);
export default hosted ? createApp() : undefined;
if(!hosted && process.argv[1]===fileURLToPath(import.meta.url)){
 await assertReady(pool);
 const server=createApp().listen(config.port,()=>console.log('Global Network Platform listening on '+config.port));
 server.requestTimeout=30000;
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await pool.end();process.exit(0)}));
}
