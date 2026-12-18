// Start after integration tests on the same disposable cluster. Never reuse a database.
import pg from 'pg';
import {once} from 'node:events';
import {randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../../',import.meta.url)));
const owner=new URL(process.env.TEST_DATABASE_URL!);
if(!['localhost','127.0.0.1'].includes(owner.hostname)||owner.search||owner.username!=='test'||process.env.CONFIRM_DISPOSABLE_BROWSER!=='YES')
 throw Error('Confirm disposable loopback browser cluster with test user');
const name='gnp_ui_'+randomUUID().replaceAll('-','');
const admin=new pg.Client({connectionString:owner.href});
await admin.connect();
try{await admin.query('CREATE DATABASE '+name);}finally{await admin.end();}
owner.pathname='/'+name;
const runtime=new URL(owner);
runtime.username='gnp_runtime';
runtime.password='synthetic-runtime-only';
const key=randomBytes(32).toString('base64');
const env={PATH:process.env.PATH,NODE_ENV:'production',APP_ORIGIN:'https://test.invalid',TRUST_PROXY:'true',
 DATA_KEY:key,DATABASE_URL:runtime.href,ENABLE_GATEWAY:'false',ENABLE_PURCHASE_SANDBOX:'false',ALLOW_UNSCANNED_DEMO:'false',GATEWAY_SECRET:''};
const run=(script:string,extra:NodeJS.ProcessEnv={})=>execFileSync(process.execPath,[script],{stdio:'inherit',env:{...env,...extra}});
run('src/release-db.js',{MIGRATION_DATABASE_URL:owner.href});
run('src/release-db.js',{MIGRATION_DATABASE_URL:owner.href});
Object.assign(process.env,env,{NODE_ENV:'development',APP_ORIGIN:'http://127.0.0.1:3100',TRUST_PROXY:'false'});
const {seal,passwordHash}=await import('../../src/security.js');
const db=new pg.Client({connectionString:owner.href});
await db.connect();
try{
 const hash=await passwordHash('synthetic-ui-password');
 for(const [name,byte] of [['member',9],['shop',10],['admin',7],['approver',8]] as const){
  const id=randomUUID(),role=['member','shop'].includes(name)?'member':'admin';
  await db.query("INSERT INTO users(id,email,password_hash,name,role,status,mfa_secret,email_verified_at) VALUES($1,$2,$3,$4,$5,'verified',$6,now())",
   [id,'fixture-'+name+'@example.test',hash,'Test '+name,role,seal(Buffer.alloc(20,byte),'mfa:'+id)]);
  if(role==='admin')await db.query("INSERT INTO staff_assignments(user_id,role_id) SELECT $1,id FROM staff_roles WHERE code='owner'",[id]);
 }
 await db.query("INSERT INTO member_fields(label,scope,kind,choices,required,sort_order) VALUES('Region','both','select',ARRAY['North','South'],true,1)");
 await db.query("INSERT INTO member_agreements(title,version,body,digest,author) SELECT 'Test terms',1,'Test agreement',encode(sha256(convert_to('Test agreement','UTF8')),'hex'),id FROM users WHERE email='fixture-admin@example.test'");
 const ids=(await db.query("SELECT email,id FROM users")).rows;
 const byName=(name:string)=>ids.find(x=>x.email==='fixture-'+name+'@example.test')!.id;
 const shop=byName('shop'),payer=byName('member'),vendor=randomUUID(),asset=randomUUID(),link=randomUUID();
 await db.query("INSERT INTO assets(id,symbol,network,scale,min_confirmations) VALUES($1,'DEMO','local',2,1)",[asset]);
 await db.query("INSERT INTO vendor_profiles(id,user_id,business_name,description,registration,state,reviewer,note,reviewed_at) VALUES($1,$2,'Demo shop','Test only',$3,'approved',$4,'Fixture',now())",[vendor,shop,seal(Buffer.from('Test'),'vendor:'+vendor),byName('admin')]);
 await db.query("INSERT INTO beneficiaries(id,sender,recipient,vendor_id,label,state,changed_at) VALUES($1,$2,$3,$4,'Demo','confirmed',now())",[link,payer,shop,vendor]);
 process.env.FIXTURE_INVOICE=randomUUID();
 await db.query("INSERT INTO vendor_invoices(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at) VALUES($1,$2,$3,$4,$5,1234,'Sample invoice',now()+interval '1 day')",[process.env.FIXTURE_INVOICE,vendor,payer,link,asset]);
}finally{await db.end();}
run('src/deployment-check.js');
run('src/operations-worker.js');
const monitor=new URL(owner);monitor.username='gnp_monitor';monitor.password='synthetic-monitor-only';
execFileSync(process.execPath,['src/deployment-check.js','monitor'],{stdio:'inherit',env:{PATH:env.PATH,MONITOR_DATABASE_URL:monitor.href}});
run('src/monitor.js',{MONITOR_DATABASE_URL:monitor.href});
run('scripts/recovery-smoke.js');
// Exercise the compiled hosted entry point. Compose separately tests the standalone listener.
process.env.VERCEL='1';
const {default:handler,createApp}=await import('../../src/server.js');
if (!handler) throw new Error('Missing hosted Express handler');
const {pool}=await import('../../src/db.js');
// Give each suite a fresh request budget, using the same limits as the live application.
async function runSuite(app: ReturnType<typeof createApp>, exercise: () => Promise<unknown>) {
 const server=app.listen(3100,'127.0.0.1');
 try {
  await once(server,'listening');
  await exercise();
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
}
try{
 await runSuite(handler,()=>import('./flows.js'));
 // Use the disposable member created during registration in flows.
 await runSuite(createApp(),()=>import('./authenticator.js'));
}finally{await pool.end();}
