import {authenticatorLabels,type AuthenticatorFlow} from './authenticator.js';
import type {DashboardData} from './screens.js';
import {protection} from './protection.js';
import {plus} from './plus.js';
import {business} from './business.js';
import {planning} from './planning.js';
import {services} from './services.js';
import type {ApiRecord, Fields, NavItem, Result, Viewer} from './contracts.js';
import {performRegistration,performAuthentication} from './webauthn.js';
import {translate} from './locales.js';
import {memberNav,adminNav} from './sections.js';
import type {Brand,Enrolment,Screen} from './screens.js';

// One controller per mounted workspace. No session or credentials are kept at module scope.
export function mountPortal(app:HTMLElement,section:string,show:(screen:Screen)=>void,showSetup:(flow:AuthenticatorFlow|null)=>void){
const lifetime=new AbortController(),signal=lifetime.signal;
let enrolment:Enrolment|undefined;
const dialog=document.querySelector<HTMLDialogElement>('#dialog')!,dialogContent=document.querySelector<HTMLElement>('#dialog-content')!;
let user:Viewer|null=null,csrf='',authMode=section==='forgot-password'?'forgot':section==='register'?'register':'login',view='dashboard',requestId=0,openedThread:string|null=null,timer:ReturnType<typeof setTimeout>,authToken:string|null=null,complianceMember:string|null=null;
const e=(x:unknown)=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const locale=()=>user?.locale||brandConfig.default_locale||'en-ZA';
const t=(x:string)=>translate(locale(),x);
const date=(x:string|Date|null|undefined)=>x?new Date(x).toLocaleString(locale(),{dateStyle:'medium',timeStyle:'short'}):'—';
const title=(x:unknown)=>String(x||'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const chip=(x:string)=>'<span class="chip '+(['verified','approved','clean','completed','settled','published','active'].includes(x)?'good':['critical','denied','failed','suspended','quarantined'].includes(x)?'bad':['warning','pending','queued','demo','draft'].includes(x)?'warn':'info')+'">'+e(title(x))+'</span>';
const empty=(heading:string,body='')=>'<div class="empty"><strong>'+e(t(heading))+'</strong>'+e(body)+'</div>';
const card=(heading:string,body:string,sub='')=>'<section class="card"><div class="card-head"><div><h2>'+e(t(heading))+'</h2>'+(sub?'<p>'+e(t(sub))+'</p>':'')+'</div></div>'+body+'</section>';
const header=(heading:string,desc:string,action='')=>'<div class="pagehead"><div><h1>'+e(t(heading))+'</h1><p>'+e(t(desc))+'</p></div>'+action+'</div>';
const btn=(text:string,cls='primary')=>'<button class="'+cls+'" type="submit">'+e(t(text))+'</button>';
const input=(label:string,name:string,type='text',value:unknown='',extra='required')=>'<label>'+e(t(label))+'<input name="'+name+'" type="'+type+'" value="'+e(value)+'" '+extra+'></label>';
const textArea=(label:string,name:string,value='',max=4000)=>'<label>'+e(t(label))+'<textarea name="'+name+'" maxlength="'+max+'" required>'+e(value)+'</textarea></label>';
const checkbox=(label:string,name:string,checked=false)=>'<label class="check"><input type="checkbox" name="'+name+'" '+(checked?'checked':'')+'> '+e(t(label))+'</label>';
const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+name+'" value="'+e(value)+'">';
const form=(action:string,content:string)=>'<form class="form" data-action="'+action+'">'+content+'</form>';
const option=(value:unknown,label:unknown,selected=false)=>'<option value="'+e(value)+'" '+(selected?'selected':'')+'>'+e(label)+'</option>';
const select=(label:string,name:string,options:string)=>'<label>'+e(t(label))+'<select name="'+name+'" required>'+options+'</select></label>';
let brandConfig:Brand={display_name:'Global Network',member_label:'Member services'};
const can=(permission:string)=>!!user?.permissions?.includes(permission);
function money(units:string,scale:number){const s=String(units).padStart(scale+1,'0');if(!scale)return s;const integer=s.slice(0,-scale),decimal=s.slice(-scale).replace(/0+$/,'');return integer+(decimal?'.'+decimal:'');}
function units(amount:string,scale:number){if(!/^\d+(\.\d+)?$/.test(amount))throw Error('Enter a valid decimal amount');const [whole,fraction='']=amount.split('.');if(fraction.length>scale)throw Error('Too many decimal places for this asset');const result=BigInt(whole+fraction.padEnd(scale,'0')).toString();if(result==='0'||result.length>38)throw Error('Enter a positive amount');return result;}
function toast(msg:string,fail=false){const t=document.querySelector<HTMLElement>('#toast')!;t.textContent=msg;t.className='show'+(fail?' fail':'');clearTimeout(timer);timer=setTimeout(()=>t.className='',5000);}
async function api<P extends string,M extends string='GET'>(path:P,method:M='GET' as M,body?:unknown):Promise<Result<P,M>>{
 const headers:Record<string,string>={};if(method!=='GET'){headers['x-csrf-token']=csrf;if(!(body instanceof FormData))headers['Content-Type']='application/json';}
 const r=await fetch('/api'+path,{signal,method,headers,credentials:'same-origin',body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
}
async function refreshSession(){const d=await api('/session');user=d.user;csrf=user?.csrf||'';}
function captureAuthLink(){
 const m=location.hash.match(/^#(verify-email|reset-password|staff-invite)\/([A-Za-z0-9_-]{43})$/);
 if(m){authMode=m[1];authToken=m[2];history.replaceState(history.state,'',location.pathname+location.search);}
}
function showCodes(codes:string[]){
 dialogContent.innerHTML='<h2>'+e(t('Save your recovery codes'))+'</h2><p class="codes-help">'+e(t('Your authenticator is ready. Write these codes down and keep them somewhere safe, separate from your phone. Each code works once if you lose your phone. You will only see this list now.'))+'</p><div class="stack">'+codes.map(c=>'<div class="secret">'+e(c)+'</div>').join('')+'</div>';
 dialog.querySelector('form[method=dialog] button')!.textContent=t('Done — codes saved');dialog.showModal();
}
dialog.addEventListener('close',()=>{dialogContent.replaceChildren();dialog.querySelector('form[method=dialog] button')!.textContent='Cancel'},{signal});
function authScreen(){
 document.documentElement.lang=locale();
 show({kind:'auth',brand:brandConfig,user,mode:authMode,token:authToken,enrolment,t});
}
function shell(content:string|DashboardData,nav:NavItem[]){
 document.documentElement.lang=locale();
 show({kind:'workspace',brand:brandConfig,user:user!,view,nav,content,t});
}
function metric(label:string,value:unknown,detail:string,icon:string){return '<section class="card"><div class="statline"><p>'+e(t(label))+'</p><span class="metric-icon" aria-hidden="true">'+icon+'</span></div><div class="metric">'+e(value)+'</div><small>'+e(detail)+'</small></section>'}
function row(heading:unknown,desc:unknown,right=''){return '<div class="list-row"><div class="text-body"><h3>'+e(heading)+'</h3><p>'+e(desc)+'</p></div>'+right+'</div>'}
const securityFields=()=>'<div class="form-row">'+input('Confirm password','password','password','','required autocomplete="current-password"')+input('Authenticator code','code','text','','required inputmode="numeric" maxlength="6" autocomplete="one-time-code"')+'</div>';
async function dashboard():Promise<DashboardData>{
 if(user!.role==='admin'){
  const [counts,tickets]=await Promise.all([api('/admin/overview'),can('tickets.review')?api('/admin/tickets'):[]]);
  return {role:'admin',counts,tickets};
 }
 const [layout,finance,documents,alerts,news,compliance]=await Promise.all([api('/layout'),api('/finance'),api('/documents'),api('/alerts'),api('/news'),api('/compliance/status')]);
 const first=finance.assets[0];
 return {role:'member',widgets:layout.widgets.filter(w=>w.active).map(w=>w.code),agreementsCurrent:finance.agreementsCurrent,
  asset:first&&{network:first.network,vault:money(first.vault,first.scale)+' '+first.symbol,payment:money(first.payment,first.scale)+' '+first.symbol},
  pending:documents.filter(d=>d.required&&d.status!=='approved').length,unread:alerts.filter(a=>!a.read_at).length,
  documents:documents.slice(0,6),news:news.slice(0,4),compliance};
}
async function documentsPage(){
 const [docs,hist,compliance]=await Promise.all([api('/documents'),api('/documents/history'),api('/compliance/status')]);
 return header('Documents','Submit the required files and track each review ticket.')+(compliance.schedule?.deadline?'<div class="alertbox">Periodic review: '+e(title(compliance.schedule.stage))+' · '+e(date(compliance.schedule.deadline))+'. New evidence may require an independent reassessment.</div>':'')+card('Document checklist',docs.length?docs.map(d=>'<article class="doc"><div class="row-title"><h3>'+e(d.title)+' '+(d.required?'':'<small>Optional</small>')+'</h3>'+chip(d.status||'not submitted')+'</div><p>'+e(d.description)+'</p>'+(d.expires_at?'<p class="notice">Valid until '+e(date(d.expires_at))+'</p>':'')+(d.ticket_id?'<p class="notice">Ticket '+e(d.ticket_id.slice(0,8))+' · '+e(date(d.submitted_at))+' · '+e(title(d.scan_status))+'</p>':'')+(d.reason_snapshot?'<div class="alertbox error">'+e(d.reason_snapshot)+(d.note?' — '+e(d.note):'')+'</div>':'')+(!d.status||d.status==='denied'||(d.status==='approved'&&d.renewal_allowed)?form('upload',hidden('requirement',d.id)+'<label class="file">Upload file<input type="file" name="file" accept="'+e(d.allowed_mimes.join(','))+'" required><small>Maximum '+e((d.max_bytes/1048576).toFixed(1))+' MB</small></label>'+btn('Submit for review')):d.payload_purged_at?'<small>Payload removed under the approved retention process.</small>':d.scan_status!=='quarantined'?'<a href="/api/documents/file/'+e(d.upload_id)+'" download>Download submitted file</a>':'<small>File security screening is pending.</small>')+'</article>').join(''):empty('No requirements configured'))+'<div class="stack">'+card('Submission history',hist.length?hist.map(h=>row(h.title,date(h.created_at)+' · Ticket '+h.ticket_id.slice(0,8),chip(h.payload_purged_at?'payload removed':h.status))).join(''):empty('No history yet'))+'</div>';
}
async function fundsPage(){
 const [f,history]=await Promise.all([api('/finance'),api('/finance/history')]);
 const warning=f.enabled?'':'<div class="alertbox">Financial operations are locked. '+(!f.gatewayConfigured?'The settlement gateway has not been enabled.':f.paused?'Financial operations are currently paused.':'Complete your verification and two-factor authentication.')+'</div>';
 return header('My funds','Move funds to your main payment account before checkout.','<a class="button secondary" href="#payments">Payment accounts →</a>')+'<div class="stack">'+warning+(f.assets.length?f.assets.map(a=>'<section class="card"><div class="card-head"><div><h2>'+e(a.symbol)+' · '+e(a.network)+'</h2><p>Balances are recorded in exact asset units.</p></div>'+chip(a.active?'active':'inactive')+'</div><div class="grid three">'+metric('Vault',money(a.vault,a.scale)+' '+a.symbol,'Protected balance','◈')+metric('Payment account',money(a.payment,a.scale)+' '+a.symbol,'Available to spend','▣')+metric('Reserved',money(a.hold,a.scale)+' '+a.symbol,'Pending settlement','◷')+'</div>'+(!a.policy_enabled?'<p class="notice">Asset policy is not enabled.</p>':'')+(f.enabled&&a.active&&a.policy_enabled?'<div class="grid">'+card('Move funds',form('transfer',hidden('asset',a.id)+hidden('scale',a.scale)+hidden('symbol',a.symbol)+select('Direction','direction',option('vault_to_payment','Vault → payment account')+option('payment_to_vault','Payment account → vault'))+input(t('Amount')+' ('+a.symbol+')','amount','text','','required inputmode="decimal"')+securityFields()+btn('Confirm transfer')))+card('Deposit address',a.address?'<p class="notice">Only send '+e(a.symbol)+' on '+e(a.network)+'. Sending an unsupported asset or network may result in loss.</p><div class="secret">'+e(a.address)+'</div>':empty('Awaiting address assignment','The settlement gateway must provision an address.'))+'</div>':'')+'</section>').join(''):empty('No assets configured','A reviewed settlement asset must be configured by operations.'))+card('Transaction history',history.length?'<div class="table-wrap"><table><thead><tr><th>Activity</th><th>Amount</th><th>From</th><th>To</th><th>Date</th></tr></thead><tbody>'+history.map(j=>'<tr><td>'+e(title(j.kind))+'</td><td>'+e(money(j.amount,j.scale)+' '+j.symbol)+'</td><td>'+e(title(j.source))+'</td><td>'+e(title(j.destination))+'</td><td>'+e(date(j.created_at))+'</td></tr>').join('')+'</tbody></table></div>':empty('No transactions yet'))+'</div>';
}
async function purchasesPage(){
 const [products,orders,f]=await Promise.all([api('/products'),api('/orders'),api('/finance')]);
 return header('Purchases','Pay approved merchants using funds in your payment account.')+'<div class="stack">'+(!f.enabled?'<div class="alertbox">Purchases are unavailable until financial access is enabled.</div>':'')+'<div class="grid">'+(products.length?products.map(p=>card(p.title,'<p>'+e(p.description)+'</p><div class="metric">'+e(money(p.amount,p.scale)+' '+p.symbol)+'</div><p>'+e(p.merchant+' · '+p.network)+'</p>'+ (f.enabled&&p.policy_enabled?form('purchase-check',hidden('product',p.id)+hidden('asset',p.asset)+hidden('amount',p.amount)+hidden('label',p.title)+hidden('display',money(p.amount,p.scale)+' '+p.symbol+' on '+p.network)+btn('Review purchase')):'<button class="primary" disabled>Unavailable</button>'))).join(''):empty('No products available','Approved merchants will appear here.'))+'</div>'+card('Purchase history',orders.length?orders.map(o=>row(o.product_title,money(o.amount,o.scale)+' '+o.symbol+' · '+date(o.created_at),chip(o.status==='queued'&&o.review_state&&!['automatic','approved'].includes(o.review_state)?o.review_state:o.status))).join(''):empty('No purchases yet'))+'</div>';
}
async function messagesPage(){
 const isAdmin=user!.role==='admin',[threads,cfg]=await Promise.all([api('/threads'),isAdmin?api('/admin/support/config'):null]);let conversation='';
 const overdue=(t:ApiRecord)=>t.status==='open'&&!t.first_response_at&&t.response_due_at&&Date.parse(t.response_due_at)<Date.now();
 if(openedThread){const d=await api('/threads/'+openedThread);const t=d.thread;
 const controls=isAdmin?card('Support workflow',form('support-assign',hidden('id',t.id)+select('Priority','priority_id',cfg!.priorities.filter((p:ApiRecord)=>p.active).map((p:ApiRecord)=>option(p.id,p.label+' · '+p.response_hours+'h',p.id===t.priority_id)).join(''))+select('Assigned staff','assigned_to',option('','Unassigned',!t.assigned_to)+cfg!.staff.map((a:ApiRecord)=>option(a.id,a.name,a.id===t.assigned_to)).join('')).replace('name="assigned_to" required','name="assigned_to"')+btn('Save assignment'))+'<p>First response due: '+e(date(t.response_due_at))+' · '+(overdue(t)?'Overdue':t.first_response_at?'Responded':'Waiting')+'</p>'+form('thread-status',hidden('id',t.id)+hidden('status',t.status==='open'?'closed':'open')+btn(t.status==='open'?'Close conversation':'Reopen conversation','secondary'))+'<h3>Internal notes</h3>'+d.notes.map((n:ApiRecord)=>row(n.name,date(n.created_at)+' · '+n.body)).join('')+form('support-note',hidden('id',t.id)+textArea('Staff-only note','body')+btn('Add note','secondary'))):'';
 conversation=card(t.subject,'<div class="thread">'+d.messages.map((m:ApiRecord)=>'<article class="message '+(m.role===user!.role?'mine':'')+'"><small>'+e(m.name+' · '+date(m.created_at))+'</small><div class="text-block">'+e(m.body)+'</div></article>').join('')+'</div>'+(t.status==='open'?form('reply',hidden('id',t.id)+textArea('Reply','body')+btn('Send reply')):'<p>Conversation closed.</p>'))+controls;}
 const priority=(p:ApiRecord)=>form('support-priority',(p.id?hidden('id',p.id):'')+input('Label','label','text',p.label||'')+input('First response hours','response_hours','number',p.response_hours||48,'required min="1" max="720"')+input('Sort order','sort_order','number',p.sort_order??10,'required min="0" max="10000"')+checkbox('Active','active',p.active??true)+btn('Save priority','secondary'));
 return header('Messages','Communicate directly with the support team.')+'<div class="grid review-grid">'+card('Conversations',threads.length?threads.map(t=>row(t.subject,(isAdmin?t.member_name+' · '+t.priority+' · '+(t.escalated_at?'ESCALATED · ':overdue(t)?'OVERDUE · ':''):'')+date(t.last_message),'<button class="link-button" data-click="thread" data-id="'+e(t.id)+'">'+e(title(t.status))+' →</button>')).join(''):empty('No conversations yet'))+'<div class="stack">'+(conversation||(isAdmin?empty('Select a conversation'):card('Start a conversation',form('thread',input('Subject','subject','text','','required maxlength="160"')+textArea('Message','body')+btn('Send message')))))+'</div></div>'+(isAdmin&&can('support.configure')?'<div class="stack">'+card('Manage priorities',priority({})+cfg!.priorities.map((p:ApiRecord)=>'<details class="doc"><summary>'+e(p.label)+'</summary>'+priority(p)+'</details>').join(''))+'</div>':'');
}
async function newsPage(){
 const isAdmin=user!.role==='admin',news=await api(isAdmin?'/admin/news':'/news');
 return header('Newsletter',isAdmin?'Create drafts, schedule or publish updates.':'Read the latest Global Network updates.')+'<div class="stack">'+(isAdmin?card('New newsletter',form('news-save',input('Title','title','text','','required maxlength="160"')+textArea('Content','body','',20000)+btn('Save draft'))):'')+(news.length?news.map(n=>card(n.title,n.published_at?'<small>'+e(date(n.published_at))+'</small><div class="text-block">'+e(n.body)+'</div>':n.scheduled_at?'<p>Scheduled for '+e(date(n.scheduled_at))+'</p><div class="text-block">'+e(n.body)+'</div>'+form('news-unschedule',hidden('id',n.id)+btn('Cancel schedule','secondary')):form('news-save',hidden('id',n.id)+input('Title','title','text',n.title)+textArea('Content','body',n.body,20000)+btn('Save draft','secondary'))+(!n.published_at&&isAdmin?(!n.scheduled_at?form('news-schedule',hidden('id',n.id)+input('Publish at (local time)','scheduled','datetime-local')+btn('Schedule','secondary')):'')+form('news-publish',hidden('id',n.id)+btn('Publish now')):''))).join(''):empty('No newsletters yet'))+'</div>';
}
async function alertsPage(){
 const alerts=await api('/alerts');
 return header('Alerts','Your verification, fund and communication updates.',form('read-all',btn('Mark all as read','secondary')))+card('Recent alerts',alerts.length?alerts.map(a=>row(a.title,a.body+' · '+date(a.created_at),a.read_at?chip('read'):form('read-one',hidden('id',a.id)+btn('Mark read','secondary')))).join(''):empty('No alerts yet'));
}
async function profilePage(){
 const [sessions,prefs,keys]=await Promise.all([api('/account/sessions'),api('/account/notifications'),api('/account/passkeys')]);
 const extra=user!.role==='member'?await svc.extras():'';
 const emailCard=user!.email_verified?'<div class="alertbox good">Email ownership verified.</div>':'<div class="alertbox">Verify your email address to complete membership checks and enable password recovery.</div>'+form('verify-request',btn('Send verification email','secondary'));
 return header('Profile & security','Manage your identity, account protection and notifications.')+'<div class="grid settings-grid">'+card('Personal information',emailCard+form('profile','<label>'+e(t('Email address'))+'<input disabled value="'+e(user!.email)+'"></label>'+input('Full name','name','text',user!.name,user!.status==='verified'?'readonly':'required')+input('Phone number','phone','tel',user!.phone,'maxlength="30"')+input('Country','country','text',user!.country,'maxlength="100" '+(user!.status==='verified'?'readonly':''))+checkbox('Subscribe to network newsletters','newsletter',user!.newsletter)+btn('Save profile')))+extra+card('Two-factor authentication',user!.mfa_enabled?'<div class="alertbox good">Two-factor authentication is enabled.</div><p class="notice">Generate new recovery codes only if needed; previous codes will stop working.</p>'+form('recovery-codes',securityFields()+btn('Replace recovery codes','secondary')):'<p>'+e(t('An authenticator app gives you a code on your phone each time you sign in.'))+'</p><button type="button" class="primary setup-start" data-click="authenticator">'+e(t('Set up authenticator'))+'</button>')+card('Passkeys',keys.credentials.map((k:ApiRecord)=>'<details class="doc"><summary>'+e(k.label)+' · '+e(k.device_type==='multiDevice'?'Synced-capable':'Device-bound')+'</summary><p>Added '+e(date(k.created_at))+' · Last used '+e(date(k.last_used_at))+'</p>'+form('passkey-remove',hidden('id',k.id)+securityFields()+btn('Remove passkey','danger'))+'</details>').join('')+(keys.available&&user!.mfa_enabled&&user!.email_verified?'<p class="notice">After adding a passkey it is required for sign-in. Keep your authenticator and recovery codes safe; recovery resets all passkeys.</p>'+form('passkey-register',input('Passkey label','label','text','','required maxlength="80"')+securityFields()+btn('Add passkey')):'<p>Verify email and enroll an authenticator on a secure origin to add passkeys.</p>'))+card('Locale preferences',form('locale',select('Regional format','locale',(brandConfig.locales||[]).map(l=>option(l.code,l.label,l.code===locale())).join(''))+btn('Save locale')),'Regional settings apply to dates and interface labels. Some text remains in English.')+card('Change password',form('change-password',input('Current password','password','password','','required autocomplete="current-password"')+(user!.mfa_enabled?input('Authenticator code','code','text','','required inputmode="numeric" maxlength="6" autocomplete="one-time-code"'):'')+input('New password','new_password','password','','required minlength="12" maxlength="128" autocomplete="new-password"')+btn('Change password and sign out')))+card('Email preferences',form('notifications',prefs.map(p=>'<div class="doc">'+checkbox(p.label,'preference:'+p.code,p.email_enabled)+'<p class="notice">'+e(p.description)+'</p></div>').join('')+btn('Save email preferences')),'Security notices cannot be disabled.')+card('Active sessions',sessions.length?sessions.map(s=>row(t(s.current?'Current session':'Other session'),s.user_agent+' · Last active '+date(s.last_seen_at),s.current?chip('active'):form('revoke-session',hidden('id',s.id)+btn('Revoke','secondary')))).join('')+form('revoke-session',btn('Revoke all other sessions','secondary')):empty('No other sessions'))+'</div>';
}
let directory={q:'',offset:0},inspected:string|null=null;
function searchBar(rows:{length:number}){
 const go=(n:number,label:string)=>form('directory-page',hidden('offset',n)+btn(label,'secondary'));
 return '<div class="directory">'+form('directory-search','<input type="search" name="q" aria-label="Search records" placeholder="Name, email, number or status" maxlength="100" value="'+e(directory.q)+'">'+btn('Search'))+
  (directory.offset?go(directory.offset-100,'Previous'):'')+(rows.length===100?go(directory.offset+100,'Next'):'')+'</div>';
}
async function ticketsPage(){
 const [tickets,reasons]=await Promise.all([api(`/admin/tickets?${new URLSearchParams({...directory,offset:String(directory.offset)})}`),api('/admin/reasons')]);
 return header('Review tickets','Approve or deny submitted documents using managed rejection reasons.')+searchBar(tickets)+card('Document review queue',tickets.length?tickets.map(t=>'<article class="doc"><div class="row-title"><div><h3>'+e(t.title)+'</h3><p>'+e(t.name+' · '+t.email+' · '+date(t.created_at))+'</p></div>'+chip(t.status)+'</div><div class="toolbar">'+chip(t.scan_status)+'<small>Ticket '+e(t.id.slice(0,8))+' · '+e(Math.ceil(t.byte_size/1024))+' KB</small>'+(t.payload_purged_at?'<small>Payload removed</small>':t.scan_status!=='quarantined'?'<a href="/api/documents/file/'+e(t.upload_id)+'" download>Download for review</a>':t.status==='pending'?form('rescan',hidden('id',t.id)+btn('Re-scan','secondary')):'')+'</div>'+(t.status==='pending'?'<div class="grid">'+form('ticket-review',hidden('id',t.id)+hidden('decision','approved')+input('Review note (optional)','note','text','','maxlength="2000"')+'<button type="submit" class="primary" '+(t.scan_status==='quarantined'?'disabled':'')+'>Approve</button>')+form('ticket-review',hidden('id',t.id)+hidden('decision','denied')+select('Rejection reason','reason_id',option('','Select reason')+reasons.filter(r=>r.active).map(r=>option(r.id,r.label)).join(''))+input('Review note (optional)','note','text','','maxlength="2000"')+btn('Deny','danger'))+'</div>':t.reason_snapshot?'<p>'+e(t.reason_snapshot+' '+(t.note||''))+'</p>':'')+'</article>').join(''):empty('No review tickets'));
}
async function membersPage(){
 const members=await api(`/admin/members?${new URLSearchParams({...directory,offset:String(directory.offset)})}`);
 const d=inspected?await api('/admin/member-details/'+encodeURIComponent(inspected)):null;
 const info=d?card(d.name+' · '+d.member_no,d.answers.map((a:ApiRecord)=>row(a.label,a.value)).join('')+d.receipts.map((a:ApiRecord)=>row(a.title+' · v'+a.version,'Accepted '+date(a.accepted_at))).join('')+form('member-details',btn('Close','secondary'))):'';
 return header('Members','View member status. Membership approval requires an independent compliance decision.')+searchBar(members)+info+card('Member directory',members.length?members.map(m=>'<article class="doc"><div class="row-title"><div><h3>'+e(m.name)+'</h3><p>'+e(m.member_no+' · '+m.email+' · '+(m.country||'Country not set')+' · '+(m.mfa_enabled?'MFA enabled':'MFA not enrolled'))+'</p></div>'+chip(m.status)+'</div>'+(can('membership.private')?form('member-details',hidden('number',m.member_no)+btn('Member details','secondary')):'')+(can('members.suspend')?form('member-status',hidden('id',m.id)+select('Account status','status',['pending','suspended'].map(s=>option(s,title(s),m.status===s)).join(''))+btn('Update status','secondary')):'')+'</article>').join(''):empty('No members registered'));
}
function requirementForm(r:ApiRecord={}){
 const mimes=r.allowed_mimes||['application/pdf','image/jpeg','image/png'];
 return '<form class="form" data-action="requirement">'+(r.id?hidden('id',r.id):'')+input('Title','title','text',r.title||'')+textArea('Instructions','description',r.description||'')+input('Validity after approval (days)','valid_days','number',r.valid_days||'','min="1" max="3650" placeholder="No expiry"')+'<label>Allowed file types</label>'+['application/pdf','image/jpeg','image/png'].map(m=>checkbox(m,'mime:'+m,mimes.includes(m))).join('')+'<div class="form-row">'+input('Maximum size (bytes)','max_bytes','number',r.max_bytes||5242880,'required min="1" max="10485760"')+input('Sort order','sort_order','number',r.sort_order??0,'required')+'</div>'+checkbox('Required','required',r.required??true)+checkbox('Active','active',r.active??true)+btn(r.id?'Save requirement':'Create requirement')+'</form>';
}
function reasonForm(r:ApiRecord={}){return form('reason',(r.id?hidden('id',r.id):'')+input('Reason label','label','text',r.label||'')+checkbox('Active','active',r.active??true)+btn(r.id?'Save reason':'Create reason','secondary'));}
function checkConfig(c:ApiRecord={}){
 return form('compliance-check',(c.id?hidden('id',c.id):'')+input('Check label','label','text',c.label||'',c.id?'readonly':'required')+input('Instructions','description','text',c.description||'',c.id?'readonly':'required')+input('Sort order','sort_order','number',c.sort_order??0)+checkbox('Required','required',c.required??true)+checkbox('Active','active',c.active??true)+btn(c.id?'Save check':'Create check','secondary'));
}
function riskConfig(r:ApiRecord={}){
 return form('compliance-risk',(r.id?hidden('id',r.id):'')+input('Risk label','label','text',r.label||'',r.id?'readonly':'required')+input('Description','description','text',r.description||'',r.id?'readonly':'')+(r.id?hidden('requires_escalation',String(r.requires_escalation))+'<p>Escalation: '+e(r.requires_escalation?'Required':'Not required')+'</p>':checkbox('Requires escalation','requires_escalation',false))+checkbox('Active','active',r.active??true)+btn(r.id?'Save risk level':'Create risk level','secondary'));
}
async function configurationPage(){
 const [rules,reasons,c]=await Promise.all([api('/admin/requirements'),api('/admin/reasons'),api('/admin/compliance-config')]);
 return header('Requirements, reasons & compliance','Maintain database-driven requirements and review criteria.')+'<div class="grid">'+card('Document requirements',requirementForm()+rules.map((r:ApiRecord)=>'<details class="doc"><summary>'+e(r.title)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+requirementForm(r)+'</details>').join(''))+card('Rejection reasons',reasonForm()+reasons.map(r=>'<details class="doc"><summary>'+e(r.label)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+reasonForm(r)+'</details>').join(''))+card('Compliance checks',checkConfig()+c.checks.map((r:ApiRecord)=>'<details class="doc"><summary>'+e(r.label)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+checkConfig(r)+'</details>').join(''))+card('Risk classification',riskConfig()+c.risks.map((r:ApiRecord)=>'<details class="doc"><summary>'+e(r.label)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+riskConfig(r)+'</details>').join(''))+'</div>';
}
async function compliancePage(){
 const c=await api('/admin/compliance?'+new URLSearchParams({...directory,offset:String(directory.offset)}));
 let detail=empty('Select a member to review','Access the review history and eligibility checks.');
 if(complianceMember){
  const d=await api('/admin/compliance/'+complianceMember),latest=d.cases[0];
  const history=d.cases.length?d.cases.map((item:ApiRecord)=>'<details class="doc" '+(item.id===latest.id?'open':'')+'><summary>'+e(date(item.created_at))+' · '+e(item.risk_label||'Unclassified')+' '+chip(item.status)+'</summary><p>Recommendation: '+e(item.recommendation||'—')+'</p><p>'+e(item.review_note||'')+'</p>'+d.results.filter((r:ApiRecord)=>r.case_id===item.id).map((r:ApiRecord)=>row(r.label_snapshot,r.evidence_ref,chip(r.outcome))).join('')+(item.decision_note?'<p>Decision note: '+e(item.decision_note)+'</p>':'')+'</details>').join(''):empty('No review history');
  let actions='';
  if(latest?.status==='submitted'){
   actions=can('compliance.approve')&&latest.reviewer_id!==user!.id?form('compliance-decide',hidden('id',latest.id)+select('Independent decision','decision',option('','Select decision')+option('approve','Approve')+option('decline','Decline')+option('return','Return for further information'))+textArea('Decision rationale','note','',2000)+btn('Record decision')):'<div class="alertbox">An independent approver must decide this case.</div>';
  }else if(can('compliance.review')&&d.member.status!=='suspended'){
   actions=form('compliance-submit',hidden('id',d.member.id)+select('Risk classification','risk_id',option('','Select risk')+c.risks.map((r:ApiRecord)=>option(r.id,r.label+(r.requires_escalation?' · Escalation required':''))).join(''))+c.checks.map((k:ApiRecord)=>'<div class="doc"><h3>'+e(k.label)+(k.required?' · Required':' · Optional')+'</h3><p>'+e(k.description)+'</p>'+select('Result','outcome:'+k.id,option('','Select result')+option('pass','Pass')+option('fail','Fail')+option('attention','Needs attention'))+input('Evidence reference (no sensitive data)','evidence:'+k.id,'text','','required maxlength="500"')+'</div>').join('')+select('Recommendation','recommendation',option('','Select recommendation')+option('approve','Approve')+option('decline','Decline')+option('return','Return for information'))+textArea('Review rationale','note','',2000)+btn('Submit to independent approver'));
  }
  detail=card(d.member.name,row('Email ownership',d.member.email,chip(d.member.email_verified?'verified':'pending'))+row('Required documents','Malware-scanned approved documents',chip(d.documents_ready?'approved':'pending'))+row('Account status','Membership decision',chip(d.member.status))+row('Periodic review',d.schedule?.deadline?date(d.schedule.deadline):'No approved review',chip(d.schedule?.stage||'assessment required'))+actions+'<h3>Review history</h3>'+history);
 }
 return header('Compliance review','Manual due-diligence assessments require separate reviewer and decision maker.')+searchBar(c.members)+'<div class="grid review-grid">'+card('Member assessment queue',c.members.length?c.members.map((m:ApiRecord)=>row(m.name,m.email+' · '+title(m.review_stage||m.case_status||'Not reviewed')+(m.deadline?' · '+date(m.deadline):''),'<button class="secondary" data-click="compliance-member" data-id="'+e(m.id)+'">Review</button>')).join(''):empty('No members'))+detail+'</div>';
}
async function staffPage(){
 const d=await api('/admin/staff'),roles=d.roles.filter(r=>r.active&&r.assignable),roleOptions=option('','Select role')+roles.map(r=>option(r.id,r.label)).join('');
 const invitation=form('staff-change',hidden('action','invite')+input('Staff name','name')+input('Email address','email','email')+select('Assigned role','role_id',roleOptions)+textArea('Access justification','reason','',1000)+securityFields()+btn('Request staff invitation'));
 const people=d.staff.map(m=>'<details class="doc"><summary>'+e(m.name)+' · '+e(m.role)+' '+chip(m.active?'active':'suspended')+'</summary><p>'+e(m.email)+'</p>'+(m.assignable&&m.id!==user!.id?form('staff-change',hidden('target_id',m.id)+hidden('action','role_change')+select('New role','role_id',roleOptions)+textArea('Reason','reason','',1000)+securityFields()+btn('Request role change','secondary'))+form('staff-change',hidden('target_id',m.id)+hidden('action',m.active?'suspend':'reactivate')+textArea('Reason','reason','',1000)+securityFields()+btn(m.active?'Request suspension':'Request reactivation','secondary')):'<p class="notice">Owner access and your own access cannot be changed here.</p>')+'</details>').join('');
 const changes=d.changes.map(c=>'<article class="doc"><div class="row-title"><h3>'+e(title(c.action)+' · '+(c.email||c.target_name||''))+'</h3>'+chip(c.status)+'</div><p>'+e((c.role_label||'')+' · '+c.requester_name)+' </p><p>'+e(c.reason)+'</p>'+(c.status==='pending'&&c.requested_by!==user!.id?form('staff-decide',hidden('id',c.id)+select('Decision','decision',option('','Choose decision')+option('approve','Approve')+option('reject','Reject'))+textArea('Decision note','note','',1000)+securityFields()+btn('Record independent decision')):c.status==='pending'?'<p class="notice">Awaiting another authorized owner.</p>':'<p>'+e(c.decider_name||'')+' · '+e(c.decision_note||'')+'</p>')+'</article>').join('');
 return header('Staff access','Manage non-owner staff access with two-person approval and fresh MFA.')+'<div class="grid settings-grid">'+card('Request staff invitation',invitation)+card('Staff directory',people||empty('No staff'))+card('Access change requests',changes||empty('No requests'))+card('Role permission catalogue',d.roles.map(r=>'<details class="doc"><summary>'+e(r.label)+'</summary><ul>'+r.permissions.map((p:ApiRecord)=>'<li>'+e(p)+'</li>').join('')+'</ul></details>').join(''))+'</div>';
}
async function deliveryPage(){
 const d=await api('/admin/delivery');
 return header('Email delivery','Monitor the durable delivery queue without exposing recipients or recovery links.')+'<div class="stack"><div class="alertbox">'+e(d.workerConfigured?'Email sending configured. Worker health must be monitored independently.':'SMTP worker disabled; notifications remain queued.')+'</div><div class="grid three">'+d.counts.map((c:ApiRecord)=>metric(title(c.status),c.count,'Delivery records','✉')).join('')+'</div>'+card('Recent delivery attempts',d.rows.length?d.rows.map((r:ApiRecord)=>row(title(r.kind),date(r.created_at)+' · '+r.attempts+' attempts'+(r.last_error?' · '+r.last_error:''),chip(r.status))).join(''):empty('No queued email'))+'</div>';
}
async function financeAdmin(){
 const f=await api('/admin/finance');
 return header('Financial oversight','Read-only ledger totals, settlement queue and emergency freeze.')+'<div class="stack"><div class="alertbox">'+e(f.gatewayConfigured?'Gateway configured':'Gateway disabled')+' · '+e(f.paused?'Operations paused':'Operations unpaused')+'</div>'+card('Asset reconciliation',f.assets.length?f.assets.map(a=>row(a.symbol+' · '+a.network,'Member balances '+money(a.liabilities,a.scale)+' · Net ledger '+a.net+' · Mismatched accounts '+a.mismatched_accounts,chip(a.net==='0'&&a.mismatched_accounts===0?'balanced':'review required'))).join(''):empty('No assets configured'))+card('Settlement orders',f.orders.length?f.orders.map(o=>row(o.product_title,o.amount+' atomic units · '+date(o.created_at),chip(o.status))).join(''):empty('No orders'))+(can('finance.pause')?card('Emergency controls','<p>Pause financial commands and new provider dispatches. Confirmed deposits and in-flight settlement callbacks can still be recorded. Resumption requires offline operations.</p>'+form('pause',securityFields()+btn('Pause financial operations','danger'))):'')+'</div>';
}
const policyFields=[['transfer_fee','Flat beneficiary fee'],['transfer_max','Transfer maximum'],['transfer_daily','24-hour transfer maximum'],['purchase_max','Purchase maximum'],['purchase_daily','24-hour purchase maximum'],['review_threshold','Two-person review threshold']];
async function governancePage(){
 const d=await api('/admin/governance');
 const assetLabel=(id:string)=>{const a=d.assets.find((x:ApiRecord)=>x.id===id);return a?a.symbol+' · '+a.network:id;};
 const describe=(p:ApiRecord)=>'<dl class="governance-limits">'+policyFields.map(([k,label])=>'<div><dt>'+e(label)+'</dt><dd>'+e(p[k])+'</dd></div>').join('')+'<div><dt>Review / settlement target</dt><dd>'+e(p.review_hours)+' h</dd></div><div><dt>24-hour activity signal</dt><dd>'+e(p.activity_count)+' commands</dd></div><div><dt>Beneficiary wait</dt><dd>'+e(p.cooling_hours)+' h</dd></div></dl>';
 const policyForms=d.assets.map((a:ApiRecord)=>{const current=d.policies.find((p:ApiRecord)=>p.asset_id===a.id&&p.status==='approved'),pending=d.policies.find((p:ApiRecord)=>p.asset_id===a.id&&p.status==='pending');
  return '<article class="doc">'+row(assetLabel(a.id),current?'Revision '+current.revision+' · '+(current.enabled?'Enabled':'Disabled'):'No approved policy',chip(current?.enabled?'active':'inactive'))+(current?describe(current):'')+(can('finance.policy')&&!pending?'<details><summary>Propose policy change</summary>'+form('finance-policy',hidden('asset_id',a.id)+hidden('base_id',current?.id||'')+'<p class="notice">All monetary limits are exact smallest units (asset scale '+e(a.scale)+'). Threshold is inclusive. Changes require a separate administrator.</p>'+checkbox('Enable asset financial commands','enabled',current?.enabled??false)+policyFields.map(([k,label])=>input(label+' (atomic units)',k,'text',current?.[k]||(k==='transfer_fee'?'0':''),'required inputmode="numeric"')).join('')+input('Review / settlement target (hours)','review_hours','number',current?.review_hours||'','required min="1" max="720"')+input('Beneficiary waiting period (hours)','cooling_hours','number',current?.cooling_hours??24,'required min="0" max="720"')+input('Activity signal (commands / 24 hours)','activity_count','number',current?.activity_count||'','required min="1" max="100000"')+textArea('Reason','reason','',1000)+securityFields()+btn('Submit policy proposal'))+'</details>':'')+'</article>';}).join('');
 const proposals=d.policies.filter((p:ApiRecord)=>p.status==='pending').map((p:ApiRecord)=>'<article class="doc">'+row(assetLabel(p.asset_id),'Proposed by '+p.requester,chip('pending'))+'<p>'+e(p.enabled?'Enable asset':'Disable asset')+' · '+e(p.reason)+'</p>'+describe(p)+(can('finance.policy')&&p.requested_by!==user!.id?form('finance-policy-decide',hidden('id',p.id)+select('Decision','decision',option('approve','Approve policy')+option('reject','Reject policy'))+textArea('Decision rationale','note','',1000)+securityFields()+btn('Record independent decision')):'<p class="notice">Independent reviewer required.</p>')+'</article>').join('');
 const orders=d.orders.map((o:ApiRecord)=>'<article class="doc">'+row(o.product_title,money(o.amount,o.scale)+' '+o.symbol+' · '+o.network+' · '+date(o.created_at),chip(o.state))+'<p>'+e(o.status==='queued'?'Reserved / pending settlement':title(o.status))+(o.due_at?' · Review target '+e(date(o.due_at)):'')+'</p>'+'<p class="notice">Order '+e(o.id)+' · Member '+e(o.user_id)+'</p><p class="notice">Provider destination: '+e(o.destination)+'</p>'+(o.first_note?'<p>First review: '+e(o.first_note)+'</p>':'')+(o.final_note?'<p>Final review: '+e(o.final_note)+'</p>':'')+(!o.policy_id?'<p class="notice">Legacy order: offline provider reconciliation required.</p>':can('finance.review')&&o.status==='queued'&&['pending','first_approved'].includes(o.state)?form('finance-order-review',hidden('id',o.id)+select('Decision','decision',(o.first_reviewer!==user!.id&&d.gatewayConfigured?option('approve',o.state==='pending'?'First approval':'Final independent approval'):'')+option('reject','Reject and release reserved funds'))+textArea('Review rationale','note','',1000)+securityFields()+btn('Record decision')):'')+'</article>').join('');
 return header('Financial governance','Asset-specific limits and independent controls for sensitive purchases.')+'<div class="stack"><div class="alertbox">'+e(d.gatewayConfigured?'Gateway configured; approval does not equal settlement.':'Gateway disabled. Policies can be prepared without moving real funds.')+'</div><div class="grid three">'+metric('Awaiting policy decisions',d.health.policy_requests,'Independent review','◷')+metric('Order review queue',d.health.order_reviews,'Reserved purchases','◈')+metric('Activity signals',d.health.activity_signals,'Operational review, not a fraud finding','▥')+'</div>'+card('Asset policies',policyForms||empty('No assets configured'))+card('Pending policy proposals',proposals||empty('No policy proposals'))+card('Purchase review history',orders||empty('No purchase reviews'))+'</div>';
}
let reconciliationRun:string|null=null,reconciliationOffset=0;
async function exceptionsPage(){
 const d=await api('/admin/governance/reconciliation');const selected=reconciliationRun||d.runs[0]?.id;
 const detail=selected?await api('/admin/governance/reconciliation/'+selected+'?offset='+reconciliationOffset):null;
 const findings=detail?.findings.map((f:ApiRecord)=>'<article class="doc">'+row(title(f.code),f.symbol+' · '+f.network,chip(f.acknowledged_at?'acknowledged':'open'))+'<p class="notice">Reference: '+e(f.entity_key)+'</p><p>Expected: '+e(f.expected)+' · Observed: '+e(f.observed)+'</p>'+(f.acknowledged_at?'<p>'+e(f.note)+' · '+e(date(f.acknowledged_at))+'</p>':can('finance.reconcile')?form('finance-finding',hidden('id',f.id)+textArea('Investigation note','note','',2000)+securityFields()+btn('Acknowledge evidence')):'')+'</article>').join('');
 return header('Financial exceptions','Internal ledger checks and review signals. Acknowledgement records investigation, not resolution.')+'<div class="stack">'+card('Live exception counts',d.current.length?d.current.map((c:ApiRecord)=>row(title(c.code),c.count+' current signals')).join(''):empty('No current exceptions'))+(can('finance.reconcile')?card('Capture evidence',form('finance-reconcile',securityFields()+btn('Capture reconciliation snapshot'))):'')+card('Reconciliation history',d.runs.length?form('finance-run',select('Snapshot','id',d.runs.map((r:ApiRecord)=>option(r.id,date(r.captured_at)+' · '+r.findings+' findings · '+r.acknowledged+' acknowledged',r.id===selected)).join(''))+btn('View snapshot','secondary')):empty('No snapshots'))+card('Snapshot findings',(detail?'<div class="row-title"><a class="button secondary" href="/api/admin/governance/reconciliation/'+e(selected)+'?format=csv&amp;offset='+reconciliationOffset+'" download>Export this page CSV</a>'+form('finance-page',hidden('offset',Math.max(0,reconciliationOffset-100))+'<button class="secondary" '+(reconciliationOffset===0?'disabled':'')+'>Previous</button>')+form('finance-page',hidden('offset',reconciliationOffset+100)+'<button class="secondary" '+(!detail.hasMore?'disabled':'')+'>Next</button>')+'</div>':'')+(findings||empty('No findings in this snapshot')))+'</div>';
}
async function accessReviewsPage(){
 const d=await api('/admin/access-reviews');
 return header('Staff access reviews','Independently attest another staff member’s current permissions. Request remediation through the existing staff-change workflow.')+card('Effective access',d.map((m:ApiRecord)=>'<article class="doc">'+row(m.name,m.email+' · '+m.snapshot.role,chip(m.review_state||'review required'))+'<p>'+e(m.snapshot.status)+' · '+e(m.snapshot.assignment_active&&m.snapshot.role_active?'Active assignment':'Inactive assignment')+' · MFA '+e(m.snapshot.mfa_enabled?'enabled':'not enabled')+' · Passkey '+e(m.snapshot.passkey_enrolled?'enrolled':'not enrolled')+'</p><p class="notice">'+e(m.snapshot.permissions.join(' · '))+'</p>'+(m.reviewed_at?'<p>Previous review '+e(date(m.reviewed_at))+' · Next review '+e(date(m.review_due_at))+' · '+e(m.note)+'</p>':'')+(m.id!==user!.id?form('access-review',hidden('id',m.id)+hidden('snapshot',JSON.stringify(m.snapshot))+select('Outcome','outcome',option('retain','Retain access')+option('remediate','Remediation required'))+textArea('Review rationale','note','',2000)+securityFields()+btn('Record access review')):'<p>Another administrator must review your access.</p>')+'</article>').join('')||empty('No staff'));
}
const assuranceFields:[string,string,number,number][]=[['verification_days','Membership review interval (days)',1,3650],['reminder_days','Advance reminder (days)',0,3649],['access_review_days','Staff review interval (days)',1,3650],['privacy_target_days','Privacy request target (days)',1,365],['denied_retention_days','Denied document minimum retention (days)',1,3650],['throttle_retention_days','Expired authentication throttle retention (days)',1,365],['risk_attempt_threshold','Authentication attempt signal threshold',1,10000]];
async function assurancePage(){
 const d=await api('/admin/assurance/policy'),p=d.current,pending=d.history.find((x:ApiRecord)=>x.status==='pending');
 const values=(q:ApiRecord)=>'<dl class="governance-limits">'+assuranceFields.map(([k,l])=>'<div><dt>'+e(t(l))+'</dt><dd>'+e(q[k])+'</dd></div>').join('')+'<div><dt>Denied payload removal</dt><dd>'+e(q.purge_enabled?'Enabled (individual approval required)':'Disabled')+'</dd></div></dl>';
 const proposal=form('assurance-policy',hidden('base_id',p.id)+assuranceFields.map(([k,l,min,max])=>input(l,k,'number',p[k],'required min="'+min+'" max="'+max+'"')).join('')+checkbox('Allow eligible individual denied-payload purges','purge_enabled',p.purge_enabled)+textArea('Change justification','reason','',2000)+securityFields()+btn('Propose policy'));
 return header('Assurance policy','Manage recurring assurance intervals, privacy targets and narrowly scoped retention controls.')+'<div class="stack"><div class="alertbox">Starter intervals are operational defaults, not statutory retention rules. Policy changes need independent approval. Approved verification deadlines cannot be extended by later policy changes.</div><div class="grid three">'+metric('Expired member reviews',d.health.expired_member_reviews,'Financial commands locked','◷')+metric('Staff reviews due',d.health.staff_reviews_due,'Independent review required','♙')+metric('Privacy requests overdue',d.health.privacy_overdue,'Operational deadline','▤')+'</div>'+card(t('Current policy')+' · '+t('Revision')+' '+p.revision,values(p))+card('Propose a revised policy',pending?empty('A proposal is awaiting review'):proposal)+card('Policy history',d.history.map((q:ApiRecord)=>'<article class="doc">'+row('Revision '+q.revision,date(q.created_at),chip(q.status))+'<p>'+e(q.reason)+'</p>'+values(q)+(q.status==='pending'&&q.requested_by!==user!.id?form('assurance-decide',hidden('id',q.id)+select('Decision','decision',option('approve','Approve policy')+option('reject','Reject proposal'))+textArea('Independent rationale','note','',2000)+securityFields()+btn('Record decision')):'')+'</article>').join(''))+'</div>';
}
async function privacyPage(){
 const d=await api('/privacy');
 return header('Privacy requests','Request access, correction, deletion, restriction or review of personal information.')+'<div class="stack"><div class="alertbox">Do not include passwords, authenticator codes, identity document numbers or financial keys. Requests are reviewed independently. A request does not automatically delete financial or compliance records.</div>'+card('Submit a privacy request',form('privacy-request',select('Request type','type_code',option('','Choose request type')+d.types.map((x:ApiRecord)=>option(x.code,x.label)).join(''))+textArea('Request details','description','',3000)+btn('Submit request')))+card('My privacy requests',(!d.responseAccess?'<p class="notice">Verify your email and enable two-factor authentication to view final response details.</p>':'')+(d.requests.map((r:ApiRecord)=>'<article class="doc">'+row(r.label,date(r.created_at)+' · Target '+date(r.due_at),chip(r.status))+'<p>'+e(r.description)+'</p>'+(r.response?'<p><strong>Response:</strong> '+e(r.response)+'</p>':'')+'</article>').join('')||empty('No privacy requests')))+'</div>';
}
async function privacyAdminPage(){
 const d=await api('/admin/privacy');
 const requests=d.requests.map((r:ApiRecord)=>'<article class="doc">'+row(r.label,r.member_name+' · '+r.member_id+' · Target '+date(r.due_at),chip(r.status))+'<p>'+e(r.description)+'</p>'+(r.status==='open'?form('privacy-propose',hidden('id',r.id)+select('Proposed outcome','outcome',option('completed','Completed after reviewed action')+option('declined','Decline with explanation'))+textArea('Member-visible response (no secrets)','response','',3000)+securityFields()+btn('Propose response')):r.status==='proposed'&&r.decision_state==='pending'?'<p><strong>Proposed response:</strong> '+e(r.response)+'</p>'+(r.proposed_by!==user!.id?form('privacy-decide',hidden('id',r.decision_id)+select('Decision','decision',option('approve','Approve response')+option('return','Return for changes'))+textArea('Internal decision rationale','note','',2000)+securityFields()+btn('Independent decision')):'<p>Independent reviewer required.</p>'):(r.response?'<p>Final response: '+e(r.response)+'</p>':''))+'</article>').join('');
 const holds=d.holds.map((h:ApiRecord)=>'<article class="doc">'+row(h.member_name,h.member_id+' · '+date(h.placed_at),chip(h.released_at?'released':'active'))+'<p>'+e(h.reason)+'</p>'+(h.released_at?'<p>Released: '+e(h.release_note)+'</p>':h.placed_by!==user!.id?form('privacy-hold-release',hidden('id',h.id)+textArea('Release rationale','note','',2000)+securityFields()+btn('Release preservation hold')):'<p>Independent release required.</p>')+'</article>').join('');
 const candidates=d.candidates.map((c:ApiRecord)=>'<article class="doc">'+row(c.title,c.upload_id+' · Member '+c.member_id+' · Eligible '+date(c.eligible_at),chip(c.purge_enabled&&c.unblocked&&Date.parse(c.eligible_at)<=Date.now()?'eligible':'blocked'))+(c.purge_enabled&&c.unblocked&&Date.parse(c.eligible_at)<=Date.now()&&!d.purges.some((p:ApiRecord)=>p.upload_id===c.upload_id&&p.status==='pending')?form('purge-propose',hidden('upload_id',c.upload_id)+textArea('Retention and authority justification','reason','',2000)+securityFields()+btn('Propose payload removal','danger')):'')+'</article>').join('');
 const purges=d.purges.map((p:ApiRecord)=>'<article class="doc">'+row('Denied document payload',p.upload_id+' · '+date(p.created_at),chip(p.status))+'<p>'+e(p.reason)+'</p>'+(p.note?'<p>'+e(p.note)+'</p>':'')+(p.status==='pending'&&p.requested_by!==user!.id?form('purge-decide',hidden('id',p.id)+select('Decision','decision',option('reject','Reject removal')+option('approve','Approve permanent payload removal'))+textArea('Independent rationale','note','',2000)+securityFields()+btn('Record retention decision','danger')):'')+'</article>').join('');
 return header('Privacy management','Review requests, preserve evidence and manage eligible rejected document payloads.')+'<div class="stack"><div class="alertbox">No automatic erasure of accounts, approved documents or ledgers. A preservation hold or open privacy request blocks denied-payload removal. Verify authority and retention obligations outside the platform before approving removal.</div>'+card('Privacy request queue',requests||empty('No requests'))+card('Preservation holds',form('privacy-hold',input('Member ID','member_id','text','','required maxlength="36"')+textArea('Preservation reason','reason','',2000)+securityFields()+btn('Place hold'))+holds)+card('Denied document retention candidates',candidates||empty('No denied payloads'))+card('Payload removal decisions',purges||empty('No removal requests'))+'</div>';
}
let incidentId:string|null=null;
async function incidentsPage(){
 const d=await api('/admin/incidents'),detail=incidentId?await api('/admin/incidents/'+incidentId):null;
 let timeline='';
 if(detail){const i=detail.incident,actions={open:[['investigating','Start investigation']],investigating:[['contained','Record containment']],contained:[['investigating','Resume investigation'],['resolved','Resolve incident']]}[i.state as 'open'|'investigating'|'contained']||[];
 timeline=card(i.title,row(title(i.state),'Target '+date(i.due_at),chip(i.state))+'<p>'+e(i.summary)+'</p>'+(i.state!=='resolved'?form('incident-event',hidden('id',i.id)+select('Action','action',option('note','Add investigation note')+actions.map(a=>option(a[0],a[1])).join(''))+textArea('Evidence or action summary (no secrets)','note','',3000)+securityFields()+btn('Record incident event')):'')+'<h3>Incident timeline</h3>'+detail.events.map((x:ApiRecord)=>row(title(x.action),x.actor+' · '+date(x.created_at)+' · '+x.note)).join(''));}
 return header('Security incidents','Track security investigations and independent closure. Use existing emergency financial pause controls separately.')+'<div class="stack"><div class="grid three">'+metric('Open incidents',d.health.open_incidents,'Investigation queue','◈')+metric('Overdue incidents',d.health.incidents_overdue,'Response target missed','◷')+metric('Authentication activity signals',d.health.authentication_activity_signals,'Aggregate triage only','▥')+'</div>'+card('Open incident',form('incident-open',input('Title','title','text','','required maxlength="160"')+select('Severity','severity_code',d.severities.map((s:ApiRecord)=>option(s.code,s.label+' · '+s.target_hours+'h')).join(''))+textArea('Summary (no credentials or private keys)','summary','',3000)+securityFields()+btn('Create incident')))+card('Incident queue',d.incidents.map((i:ApiRecord)=>row(i.title,i.severity+' · '+date(i.due_at),'<button class="secondary" data-click="incident-detail" data-id="'+e(i.id)+'">'+e(title(i.state))+'</button>')).join('')||empty('No incidents'))+timeline+'</div>';
}
async function auditPage(){const list=await api('/admin/audit');return header('Audit activity','Append-only records of security and operational actions.','<a class="button secondary" href="/api/admin/audit?format=csv" download>Export recent CSV</a>')+card('Recent events',list.length?'<div class="table-wrap"><table><thead><tr><th>Action</th><th>Actor</th><th>Target</th><th>Date</th></tr></thead><tbody>'+list.map(a=>'<tr><td>'+e(a.action)+'</td><td>'+e(a.name||'System')+'</td><td>'+e(a.target_id||'—')+'</td><td>'+e(date(a.created_at))+'</td></tr>').join('')+'</tbody></table></div>':empty('No events'));}
const practiceWarning='<div class="alertbox"><strong>Practice only — no monetary value.</strong> Synthetic credits cannot be deposited, withdrawn, redeemed or transferred to your real funds.</div>';
async function sandboxPage(){
 const d=await api('/sandbox');
 const tools=d.started?'<div class="grid three">'+metric('Practice vault',d.balances.vault,'Synthetic credits','◈')+metric('Practice payment',d.balances.payment,'Synthetic credits','▣')+metric('Reserved',d.balances.hold,'Synthetic credits','◷')+'</div>'+card('Move synthetic credits',form('sandbox-transfer',select('Direction','direction',option('vault_to_payment','Vault → payment')+option('payment_to_vault','Payment → vault'))+input('Credits','amount','text','','required inputmode="numeric"')+btn('Move practice credits'))):card('Start practice wallet',form('sandbox-start',btn('Create synthetic wallet')));
 return header('Practice purchases','Test a complete purchase lifecycle without real funds.')+'<div class="stack">'+practiceWarning+tools+card('Practice catalogue',d.products.length?'<div class="grid">'+d.products.map((p:ApiRecord)=>card(p.title,'<p>'+e(p.merchant)+'</p><p>'+e(p.description)+'</p><div class="metric">'+e(p.price)+' credits</div>'+(d.started?form('sandbox-order',hidden('product',p.id)+hidden('price',p.price)+btn('Reserve practice payment')):''))).join('')+'</div>':empty('No practice products'))+card('Practice orders',d.orders.length?d.orders.map((o:ApiRecord)=>'<article class="doc">'+row(o.product_title,o.merchant_name+' · '+o.amount+' credits · '+date(o.created_at),chip(o.status))+(o.status==='held'?form('sandbox-cancel',hidden('id',o.id)+btn('Cancel and release','secondary')):o.status==='settled'&&!o.dispute_status?form('sandbox-dispute',hidden('id',o.id)+textArea('Dispute reason','reason','',2000)+btn('Open dispute','secondary')):o.dispute_status?'<p>Dispute: '+e(o.dispute_status)+(o.decision_note?' · '+e(o.decision_note):'')+'</p>':'')+'</article>').join(''):empty('No practice orders'))+card('Practice journal',d.history.length?d.history.map((j:ApiRecord)=>row(title(j.source)+' → '+title(j.destination),date(j.created_at),'<strong>'+e(j.amount)+' credits</strong>')).join(''):empty('No movements'))+'</div>';
}
async function sandboxAdmin(){
 const d=await api('/admin/sandbox');
 const merchant=(m:ApiRecord)=>form('sandbox-merchant',(m.id?hidden('id',m.id):'')+input('Merchant name','name','text',m.name||'')+checkbox('Active','active',m.active??false)+btn('Save practice merchant'));
 const product=(p:ApiRecord)=>form('sandbox-product',(p.id?hidden('id',p.id):select('Merchant','merchant_id',option('','Select merchant')+d.merchants.map((m:ApiRecord)=>option(m.id,m.name)).join('')))+input('Product title','title','text',p.title||'')+textArea('Description','description',p.description||'',2000)+input('Synthetic credits','price','text',p.price||'','required inputmode="numeric"')+checkbox('Active','active',p.active??false)+btn('Save practice product'));
 return header('Practice commerce','Manage the synthetic catalogue, order holds, settlement and disputes.')+'<div class="stack">'+practiceWarning+'<div class="grid four">'+['vault','payment','hold','spent'].map(k=>metric(title(k),d.totals.find((t:ApiRecord)=>t.k===k)?.balance||'0','Synthetic credits','◇')).join('')+'</div><div class="grid">'+card('Merchants',merchant({})+d.merchants.map((m:ApiRecord)=>'<details class="doc"><summary>'+e(m.name)+' '+chip(m.active?'active':'inactive')+'</summary>'+merchant(m)+'</details>').join(''))+card('Products',product({})+d.products.map((p:ApiRecord)=>'<details class="doc"><summary>'+e(p.title)+' · '+e(p.price)+' credits</summary>'+product(p)+'</details>').join(''))+'</div>'+card('Orders and disputes',d.orders.length?d.orders.map((o:ApiRecord)=>'<article class="doc">'+row(o.product_title,o.merchant_name+' · '+o.amount+' credits · '+date(o.created_at),chip(o.status))+(o.status==='held'?form('sandbox-transition',hidden('id',o.id)+select('Decision','status',option('settled','Simulate settlement')+option('cancelled','Release hold'))+btn('Apply practice decision')):'')+(o.dispute_status?'<p>'+e(o.reason)+' · '+e(o.dispute_status)+'</p>':'')+(o.dispute_status==='open'?form('sandbox-decide',hidden('id',o.dispute_id)+select('Decision','decision',option('approved','Full synthetic refund')+option('denied','Deny dispute'))+textArea('Decision rationale','note','',2000)+btn('Record decision')):'')+'</article>').join(''):empty('No practice orders'))+'</div>';
}
let statementRange={from:'',to:''};
async function statementPage(admin:boolean){
 const path=admin?'/admin/finance/reconciliation':'/finance/statement',q=new URLSearchParams(statementRange.from&&statementRange.to?statementRange:{}),d=await api(path+'?'+q);
 const dl='/api'+path+'?'+new URLSearchParams({from:d.from,to:d.to,format:'csv'});
 const totals=admin?d.rows:d.totals;
 return header(admin?'Ledger reports':'Statements',admin?'Internal journal-to-balance reconciliation. Not external custody proof.':'View exact ledger movements and balances for a UTC date range.')+'<div class="stack">'+card('Reporting period',form('statement-range',input('From (UTC)','from','date',d.from)+input('Through (UTC)','to','date',d.to)+btn('Apply dates'))+'<a class="button secondary" href="'+e(dl)+'" download>Export CSV</a>'+(admin?'':'<a class="button secondary" href="'+e(dl.replace('format=csv','format=pdf'))+'" download>Download PDF</a>'))+card('Balances by account',totals.length?'<div class="table-wrap"><table><thead><tr><th>Asset / account</th><th>Opening</th><th>'+(admin?'Movement':'Credits / debits')+'</th><th>Closing</th>'+(admin?'<th>Mismatches</th>':'')+'</tr></thead><tbody>'+totals.map((r:ApiRecord)=>'<tr><td>'+e(r.symbol+' · '+r.network+' · '+r.kind)+'</td><td>'+e(r.opening)+'</td><td>'+e(admin?r.movement:r.credits+' / '+r.debits)+'</td><td>'+e(r.closing)+'</td>'+(admin?'<td>'+e(r.mismatched_accounts)+'</td>':'')+'</tr>').join('')+'</tbody></table></div><p class="notice">Amounts shown in smallest asset units.</p>':empty('No ledger activity'))+(!admin?card('Period movements',d.entries.length?d.entries.map((j:ApiRecord)=>row(title(j.kind),date(j.created_at)+' · '+j.source+' → '+j.destination,'<strong>'+e(money(j.amount,j.scale)+' '+j.symbol)+'</strong>')).join(''):empty('No movements')):'')+'</div>';
}
async function announcementsPage(){
 const d=await api('/admin/announcements');
 return header('Targeted announcements','Send operational in-app alerts to a selected membership group. Newsletter consent is handled separately.')+'<div class="grid">'+card('Publish announcement',form('announcement',input('Title','title','text','','required maxlength="160"')+textArea('Message','body','',2000)+select('Audience','audience_code',option('','Select audience')+d.audiences.map((a:ApiRecord)=>option(a.code,a.label+' · '+a.recipients+' current members')).join(''))+btn('Send in-app announcement')))+card('Publication history',d.history.length?d.history.map((a:ApiRecord)=>row(a.title,a.audience_code+' · '+a.recipient_count+' recipients · '+date(a.created_at))).join(''):empty('No announcements'))+'</div>';
}
async function operationsPage(){
 const {active_alerts:alerts,...metrics}=await api('/admin/operations');
 const issues=alerts.map((a:ApiRecord)=>row(t(title(a.metric)),t('Threshold')+' '+a.threshold+' · '+t('Observed')+' '+a.count,chip(a.severity))).join('');
 const stats=Object.entries(metrics).map(([k,v])=>metric(t(title(k)),typeof v==='boolean'?t(v?'Yes':'No'):v,
  alerts.some((a:ApiRecord)=>a.metric===k)?t('Needs attention'):t('Latest reading'),'◷')).join('');
 return header('Operations',t('Internal checks exclude external custody.'))+'<div class="stack">'+
  (issues?card('Active alerts',issues):'<div class="alertbox good">'+e(t('No active alerts'))+'</div>')+
  '<div class="grid three">'+stats+'</div></div>';
}
async function brandingPage(){
 const d=await api('/branding');
 return header('Branding','Edit the display name and workspace label. Financial and security notices remain unchanged.')+card('Platform identity',form('branding',input('Display name','display_name','text',d.display_name,'required maxlength="60"')+input('Workspace label','member_label','text',d.member_label,'required maxlength="60"')+select('Default regional format','default_locale',d.locales.map(l=>option(l.code,l.label,l.code===d.default_locale)).join(''))+btn('Save branding')))+card('Brand logo',(d.has_logo?'<img src="/api/branding/logo" class="logo-preview" alt="Current platform logo">'+form('logo-remove',btn('Remove logo','secondary')):'<p>No logo configured.</p>')+form('logo-upload','<label>PNG image (max 512 × 512, 256 KB)<input name="logo" type="file" accept="image/png" required></label>'+btn('Upload logo')));
}
async function loadBrand(){const d=await api('/branding');if(d?.display_name){brandConfig=d;document.documentElement.dataset.theme=d.theme||'ocean';document.title=d.display_name;}}
const svc=services({api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,can,money,units,date,me:()=>user!});
const planner=planning({api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date});
const biz=business({api,e,card,metric,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date,can,loadBrand});
const extra=plus(signal,{api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date,checkbox});
const safety=protection({api,e,t,header,card,row,form,hidden,btn,securityFields,checkbox,date,me:()=>user!,refreshSession});
const pages:Record<string,()=>Promise<string|DashboardData>>={...safety.pages,...extra.pages,...biz.pages,...planner.pages,...svc.pages,assurance:assurancePage,privacy:privacyPage,'privacy-admin':privacyAdminPage,incidents:incidentsPage,governance:governancePage,exceptions:exceptionsPage,'access-reviews':accessReviewsPage,announcements:announcementsPage,operations:operationsPage,branding:brandingPage,sandbox:sandboxPage,'sandbox-admin':sandboxAdmin,statement:()=>statementPage(false),reconciliation:()=>statementPage(true),dashboard,documents:documentsPage,funds:fundsPage,purchases:purchasesPage,messages:messagesPage,news:newsPage,alerts:alertsPage,profile:profilePage,tickets:ticketsPage,members:membersPage,configuration:configurationPage,'finance-admin':financeAdmin,audit:auditPage,compliance:compliancePage,staff:staffPage,delivery:deliveryPage};
function openAuthenticator(){
 if(!user || (user.mfa_enabled && !user.recovery_only))return;
 const recovery=user.recovery_only;
 showSetup({
  ...authenticatorLabels(brandConfig.display_name,user.email), recovery, t,
  async begin(password){
   const result=await api(recovery?'/mfa/recovery/setup':'/mfa/setup','POST',{password});
   return result.secret;
  },
  async finish(code){
   const result=await api(recovery?'/mfa/recovery/finish':'/mfa/enable','POST',{code});
   if(signal.aborted)return;
   showSetup(null);
   // Display the one-time codes even if the subsequent session refresh fails.
   showCodes(result.recoveryCodes);
   await start();
  }
 });
}
async function render(){
 showSetup(null);
 const id=++requestId;if(authToken||!user||user!.recovery_only||(user!.mfa_enabled&&(!user!.mfa_verified||(user!.passkey_enrolled&&user!.mfa_method!=='passkey')))){if(authMode==='register'&&!enrolment)authMode='login';authScreen();return;}
 const nav=(user!.role==='admin'?adminNav.filter(n=>!n[3]||n[3].split('|').some(can)):memberNav).filter(n=>!n[0].startsWith('sandbox')||user!.sandbox_enabled);
 view=planner.selectedInvoice()?'invoices':location.hash.slice(1)||section||'dashboard';if(!nav.some(n=>n[0]===view))view='dashboard';
 if(user!.role==='admin'&&!user!.mfa_enabled)view='profile';
 shell('<div class="card">Loading…</div>',nav);
 try{const content=await pages[view]();if(id===requestId)shell(content,nav);}
 catch(err){if(id===requestId)shell(header('Unable to load',(err instanceof Error?err.message:String(err)))+'<button class="secondary" data-click="refresh">Try again</button>',nav);}
}
window.addEventListener('hashchange',async()=>{safety.reset();extra.reset();biz.reset();planner.reset();captureAuthLink();directory={q:'',offset:0};inspected=null;openedThread=null;complianceMember=null;incidentId=null;await render();requestAnimationFrame(()=>{if(!signal.aborted)document.querySelector<HTMLElement>('#content')?.focus({preventScroll:true});});},{signal});
app.addEventListener('click',async event=>{
 const b=(event.target as Element).closest<HTMLElement>('[data-click]');if(!b)return;
 try{switch(b.dataset.click){
 case 'authenticator':openAuthenticator();break;
 case 'auth-login':authMode='login';authToken=null;render();break;
 case 'forgot':authMode='forgot';render();break;
 case 'skip-content':event.preventDefault();document.querySelector<HTMLElement>('#content')?.focus();break;
 case 'incident-detail':incidentId=b.dataset.id??null;await render();break;
 case 'compliance-member':complianceMember=b.dataset.id??null;await render();break;
 case 'auth-mode':if(authMode!=='register')enrolment=await api('/enrolment');authMode=authMode==='login'?'register':'login';render();break;
 case 'thread':openedThread=b.dataset.id??null;await render();break;
 case 'logout':directory={q:'',offset:0};inspected=null;authMode='login';await api('/logout','POST',{});await refreshSession();await render();break;
 case 'refresh':await start();break;
 }}catch(err){toast((err instanceof Error?err.message:String(err)),true);}
},{signal});
document.addEventListener('submit',async event=>{
 const f=(event.target as Element).closest<HTMLFormElement>('form[data-action]');if(!f||(!app.contains(f)&&!dialog.contains(f)))return;event.preventDefault();
 const submit=f.querySelector<HTMLButtonElement>('button[type=submit]');if(submit?.disabled)return;if(submit)submit.disabled=true;
 const data=Object.fromEntries(new FormData(f)) as Fields,action=f.dataset.action!;
 try{
 let reload=true;
 switch(action){
 case 'directory-search':directory={q:data.q,offset:0};inspected=null;complianceMember=null;break;
 case 'directory-page':directory.offset=Number(data.offset);inspected=null;complianceMember=null;break;
 case 'member-details':inspected=data.number||null;break;
 case 'register':await api('/register','POST',svc.registrationData(data));authMode='login';toast('Registration received. Sign in to continue.');break;
 case 'login':await api('/login','POST',data);await refreshSession();if(!planner.selectedInvoice()&&!section)location.hash='dashboard';break;
 case 'mfa-login':await api('/mfa/login','POST',{code:data.code.replace(/\s/g,'')});await refreshSession();break;
 case 'logout':directory={q:'',offset:0};inspected=null;authMode='login';await api('/logout','POST',{});await refreshSession();break;
 case 'profile':await api('/profile','PATCH',{...data,newsletter:!!data.newsletter});await refreshSession();break;
 case 'verify-request':await api('/account/verify-email/request','POST',{});toast('Verification email queued.');reload=false;break;
 case 'verify-email':await api('/account/verify-email','POST',data);authToken=null;authMode='login';await refreshSession();break;
 case 'forgot-password':await api('/account/password-reset/request','POST',data);toast('If eligible, reset instructions will be sent.');authMode='login';break;
 case 'reset-password':await api('/account/password-reset','POST',data);authToken=null;authMode='login';await refreshSession();break;
 case 'staff-accept':await api('/staff/invite/accept','POST',data);authToken=null;authMode='login';await refreshSession();break;
 case 'change-password':await api('/account/password','POST',data);await refreshSession();authMode='login';break;
 case 'recovery-start':await api('/mfa/recovery/start','POST',data);await refreshSession();break;
 case 'recovery-codes':{const d=await api('/mfa/recovery-codes','POST',data);f.reset();showCodes(d.recoveryCodes);reload=false;break;}
 case 'revoke-session':await api('/account/sessions/revoke','POST',data);break;
 case 'notifications':{const prefs:Record<string,boolean>={};for(const el of f.querySelectorAll<HTMLInputElement>('input[name^="preference:"]'))prefs[el.name.slice(11)]=el.checked;await api('/account/notifications','PATCH',{preferences:prefs});break;}
 case 'compliance-submit':{const results=Object.keys(data).filter(k=>k.startsWith('outcome:')).map(k=>({check_id:k.slice(8),outcome:data[k],evidence_ref:data['evidence:'+k.slice(8)]}));await api('/admin/compliance/'+data.id+'/submit','POST',{risk_id:data.risk_id,recommendation:data.recommendation,note:data.note,results});break;}
 case 'compliance-decide':await api('/admin/compliance/cases/'+data.id+'/decide','POST',data);break;
 case 'compliance-check':await api('/admin/compliance-config/checks','POST',{...data,active:!!data.active,required:!!data.required,sort_order:Number(data.sort_order)});break;
 case 'compliance-risk':await api('/admin/compliance-config/risks','POST',{...data,active:!!data.active,requires_escalation:data.requires_escalation==='true'||data.requires_escalation==='on'});break;
 case 'staff-change':await api('/admin/staff/changes','POST',data);break;
 case 'staff-decide':await api('/admin/staff/changes/'+data.id+'/decide','POST',data);break;
 case 'upload':{const fd=new FormData();fd.append('file',new FormData(f).get('file')!);await api('/documents/'+data.requirement,'POST',fd);break;}
 case 'transfer':{const amount=units(data.amount,Number(data.scale));if(!confirm('Confirm '+data.amount+' '+data.symbol+' from '+(data.direction==='vault_to_payment'?'vault to payment account':'payment account to vault')+'?')){reload=false;break;}f.dataset.key ||= crypto.randomUUID();await api('/finance/transfer','POST',{asset:data.asset,amount,direction:data.direction,password:data.password,code:data.code,key:f.dataset.key});break;}
 case 'purchase-check':dialogContent.innerHTML='<h2>Confirm purchase</h2><p>'+e(data.label)+' · '+e(data.display)+'</p>'+form('purchase',hidden('product',data.product)+hidden('asset',data.asset)+hidden('amount',data.amount)+hidden('key',crypto.randomUUID())+securityFields()+btn('Reserve payment and purchase'));dialog.showModal();reload=false;break;
 case 'purchase':await api('/orders','POST',data);dialog.close();break;
 case 'passkey-register':{const opts=await api('/account/passkeys/register/options','POST',data);const credential=await performRegistration(opts);await api('/account/passkeys/register/verify','POST',credential);await refreshSession();break;}
 case 'passkey-login':{const opts=await api('/mfa/passkey/options','POST',{});await api('/mfa/passkey/verify','POST',await performAuthentication(opts));await refreshSession();break;}
 case 'passkey-remove':if(!confirm('Remove this passkey? All previous sessions will be revoked.')){reload=false;break;}await api('/account/passkeys/'+data.id+'/remove','POST',data);await refreshSession();break;
 case 'locale':await api('/account/locale','POST',data);await refreshSession();break;
 case 'logo-upload':{const fd=new FormData();fd.append('logo',new FormData(f).get('logo')!);await api('/admin/branding/logo','POST',fd);await loadBrand();break;}
 case 'logo-remove':await api('/admin/branding/logo/remove','POST',{});await loadBrand();break;
 case 'branding':await api('/admin/branding','POST',data);await loadBrand();break;
 case 'announcement':if(!confirm('Send this operational alert to matching members?')){reload=false;break;}f.dataset.key ||= crypto.randomUUID();await api('/admin/announcements','POST',{...data,key:f.dataset.key});break;
 case 'sandbox-start':await api('/sandbox/start','POST',{});break;
 case 'sandbox-transfer':f.dataset.key ||= crypto.randomUUID();await api('/sandbox/transfer','POST',{...data,key:f.dataset.key});break;
 case 'sandbox-order':if(!confirm('Reserve '+data.price+' synthetic credits?')){reload=false;break;}f.dataset.key ||= crypto.randomUUID();await api('/sandbox/orders','POST',{...data,key:f.dataset.key});break;
 case 'sandbox-cancel':await api('/sandbox/orders/'+data.id+'/cancel','POST',{});break;
 case 'sandbox-dispute':await api('/sandbox/orders/'+data.id+'/dispute','POST',data);break;
 case 'sandbox-merchant':await api('/admin/sandbox/merchants','POST',{...data,active:!!data.active});break;
 case 'sandbox-product':await api('/admin/sandbox/products','POST',{...data,active:!!data.active});break;
 case 'sandbox-transition':await api('/admin/sandbox/orders/'+data.id+'/transition','POST',data);break;
 case 'sandbox-decide':await api('/admin/sandbox/disputes/'+data.id+'/decide','POST',data);break;
 case 'statement-range':statementRange={from:data.from,to:data.to};break;
 case 'support-assign':await api('/admin/threads/'+data.id+'/assign','POST',data);break;
 case 'support-note':await api('/admin/threads/'+data.id+'/notes','POST',data);break;
 case 'support-priority':await api('/admin/support/priorities','POST',{...data,active:!!data.active,response_hours:Number(data.response_hours),sort_order:Number(data.sort_order)});break;
 case 'news-schedule':await api('/admin/news/'+data.id+'/schedule','POST',{scheduled_at:new Date(data.scheduled).toISOString()});break;
 case 'news-unschedule':await api('/admin/news/'+data.id+'/schedule','POST',{scheduled_at:null});break;
 case 'thread':{const t=await api('/threads','POST',data);openedThread=t.id;break;}
 case 'reply':await api('/threads/'+data.id+'/messages','POST',{body:data.body});break;
 case 'thread-status':await api('/admin/threads/'+data.id+'/status','POST',{status:data.status});break;
 case 'news-save':await api('/admin/news','POST',data);break;
 case 'news-publish':if(!confirm('Publish this newsletter and notify subscribed members?')){reload=false;break;}await api('/admin/news/'+data.id+'/publish','POST',{});break;
 case 'read-all':await api('/alerts/read','POST',{});break;
 case 'read-one':await api('/alerts/read','POST',data);break;
 case 'rescan':await api('/admin/tickets/'+data.id+'/rescan','POST',{});break;
 case 'ticket-review':if(!confirm('Confirm '+data.decision+' decision?')){reload=false;break;}await api('/admin/tickets/'+data.id+'/review','POST',data);break;
 case 'member-status':await api('/admin/members/'+data.id+'/status','POST',{status:data.status});break;
 case 'requirement':await api('/admin/requirements','POST',{...data,valid_days:data.valid_days?Number(data.valid_days):null,max_bytes:Number(data.max_bytes),sort_order:Number(data.sort_order),required:!!data.required,active:!!data.active,allowed_mimes:Object.keys(data).filter(k=>k.startsWith('mime:')).map(k=>k.slice(5))});break;
 case 'reason':await api('/admin/reasons','POST',{...data,active:!!data.active});break;
 case 'assurance-policy':{const payload:Record<string,string|boolean|number>={...data,purge_enabled:!!data.purge_enabled};for(const [k] of assuranceFields)payload[k]=Number(data[k]);await api('/admin/assurance/policy','POST',payload);break;}
 case 'assurance-decide':if(!confirm('Record independent assurance policy decision?')){reload=false;break;}await api('/admin/assurance/policy/'+data.id+'/decide','POST',data);break;
 case 'privacy-request':await api('/privacy','POST',data);break;
 case 'privacy-propose':await api('/admin/privacy/'+data.id+'/propose','POST',data);break;
 case 'privacy-decide':await api('/admin/privacy/decisions/'+data.id,'POST',data);break;
 case 'privacy-hold':await api('/admin/privacy/holds','POST',data);break;
 case 'privacy-hold-release':if(!confirm('Release preservation hold?')){reload=false;break;}await api('/admin/privacy/holds/'+data.id+'/release','POST',data);break;
 case 'purge-propose':await api('/admin/privacy/purges','POST',data);break;
 case 'purge-decide':if(data.decision==='approve'&&!confirm('Permanently remove eligible denied document ciphertext from the active database?')){reload=false;break;}await api('/admin/privacy/purges/'+data.id+'/decide','POST',data);break;
 case 'incident-open':{const r=await api('/admin/incidents','POST',data);incidentId=r.id;break;}
 case 'incident-event':await api('/admin/incidents/'+data.id+'/events','POST',data);incidentId=data.id;break;
 case 'finance-policy':await api('/admin/governance/policies','POST',{...data,enabled:!!data.enabled,review_hours:Number(data.review_hours),activity_count:Number(data.activity_count),cooling_hours:Number(data.cooling_hours)});break;
 case 'finance-policy-decide':if(!confirm('Record this financial policy decision?')){reload=false;break;}await api('/admin/governance/policies/'+data.id+'/decide','POST',data);break;
 case 'finance-order-review':if(!confirm('Confirm '+data.decision+' for this reserved purchase?')){reload=false;break;}await api('/admin/governance/orders/'+data.id+'/review','POST',data);break;
 case 'finance-reconcile':{const r=await api('/admin/governance/reconciliation','POST',data);reconciliationRun=r.id;reconciliationOffset=0;break;}
 case 'finance-run':reconciliationRun=data.id;reconciliationOffset=0;break;
 case 'finance-page':reconciliationOffset=Number(data.offset);break;
 case 'finance-finding':await api('/admin/governance/findings/'+data.id+'/acknowledge','POST',data);break;
 case 'access-review':await api('/admin/access-reviews/'+data.id,'POST',{...data,snapshot:JSON.parse(data.snapshot)});break;
 case 'pause':if(!confirm('Pause financial operations? Resumption requires offline operations.')){reload=false;break;}await api('/admin/finance/pause','POST',data);break;
 default:if(action.startsWith('protect-')){reload=(await safety.submit(action,data))!==false;break;}if(action.startsWith('extra-')){reload=(await extra.submit(action,data,f))!==false;break;}if(action.startsWith('biz-')){reload=(await biz.submit(action,data,f))!==false;break;}if(action.startsWith('plan-')){reload=(await planner.submit(action,data,f))!==false;break;}if(action.startsWith('svc-')){reload=(await svc.submit(action,data,f))!==false;break;}throw Error('Unknown form');
 }
 if(reload){toast('Updated successfully.');await render();}
 }catch(err){toast((err instanceof Error?err.message:String(err)),true);}finally{if(submit)submit.disabled=false;}
} ,{signal});
async function start(){
 try{
  captureAuthLink();
  await loadBrand();
  await refreshSession();
  if(!user && authMode==='register') enrolment=await api('/enrolment');
  await render();
 }catch(err){
  if(!signal.aborted)show({kind:'error',message:err instanceof Error?err.message:'Connection unavailable'});
 }
}
void start();
return ()=>{lifetime.abort();clearTimeout(timer);requestId++;user=null;csrf='';authToken=null;};
}
