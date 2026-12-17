const app=document.querySelector('#app'),dialog=document.querySelector('#dialog'),dialogContent=document.querySelector('#dialog-content');
let user=null,csrf='',authMode='login',view='dashboard',requestId=0,openedThread=null,timer;
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=x=>x?new Date(x).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'—';
const title=x=>String(x||'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const chip=x=>'<span class="chip '+(['verified','approved','clean','completed','settled','published','active'].includes(x)?'good':['denied','failed','suspended','quarantined'].includes(x)?'bad':['pending','queued','demo','draft'].includes(x)?'warn':'info')+'">'+e(title(x))+'</span>';
const empty=(heading,body='')=>'<div class="empty"><strong>'+e(heading)+'</strong>'+e(body)+'</div>';
const card=(heading,body,sub='')=>'<section class="card"><div class="card-head"><div><h2>'+e(heading)+'</h2>'+(sub?'<p>'+e(sub)+'</p>':'')+'</div></div>'+body+'</section>';
const header=(heading,desc,action='')=>'<div class="pagehead"><div><h1>'+e(heading)+'</h1><p>'+e(desc)+'</p></div>'+action+'</div>';
const btn=(text,cls='primary')=>'<button class="'+cls+'" type="submit">'+e(text)+'</button>';
const input=(label,name,type='text',value='',extra='required')=>'<label>'+e(label)+'<input name="'+name+'" type="'+type+'" value="'+e(value)+'" '+extra+'></label>';
const textArea=(label,name,value='',max=4000)=>'<label>'+e(label)+'<textarea name="'+name+'" maxlength="'+max+'" required>'+e(value)+'</textarea></label>';
const checkbox=(label,name,checked)=>'<label class="check"><input type="checkbox" name="'+name+'" '+(checked?'checked':'')+'> '+e(label)+'</label>';
const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+e(value)+'">';
const form=(action,content)=>'<form class="form" data-action="'+action+'">'+content+'</form>';
const option=(value,label,selected=false)=>'<option value="'+e(value)+'" '+(selected?'selected':'')+'>'+e(label)+'</option>';
const select=(label,name,options)=>'<label>'+e(label)+'<select name="'+name+'" required>'+options+'</select></label>';
const brand='<div class="brand"><span class="brand-mark" aria-hidden="true">G</span><span>Global Network<small>Member services</small></span></div>';
const memberNav=[['dashboard','⌂','Overview'],['funds','◈','My funds'],['documents','▤','Documents'],['purchases','▣','Purchases'],['messages','✉','Messages'],['news','▧','Newsletter'],['alerts','◉','Alerts'],['profile','⚙','Profile & security']];
const adminNav=[['dashboard','⌂','Overview'],['tickets','▤','Review tickets'],['members','♙','Members'],['configuration','⚙','Requirements & reasons'],['messages','✉','Messages'],['news','▧','Newsletter'],['finance-admin','◈','Financial oversight'],['audit','▥','Audit activity'],['profile','◉','Profile & security']];
function money(units,scale){const s=String(units).padStart(scale+1,'0');if(!scale)return s;const integer=s.slice(0,-scale),decimal=s.slice(-scale).replace(/0+$/,'');return integer+(decimal?'.'+decimal:'');}
function units(amount,scale){if(!/^\d+(\.\d+)?$/.test(amount))throw Error('Enter a valid decimal amount');const [whole,fraction='']=amount.split('.');if(fraction.length>scale)throw Error('Too many decimal places for this asset');const result=BigInt(whole+fraction.padEnd(scale,'0')).toString();if(result==='0'||result.length>38)throw Error('Enter a positive amount');return result;}
function toast(msg,fail=false){const t=document.querySelector('#toast');t.textContent=msg;t.className='show'+(fail?' fail':'');clearTimeout(timer);timer=setTimeout(()=>t.className='',5000);}
async function api(path,method='GET',body){
 const headers={};if(method!=='GET'){headers['x-csrf-token']=csrf;if(!(body instanceof FormData))headers['Content-Type']='application/json';}
 const r=await fetch('/api'+path,{method,headers,credentials:'same-origin',body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
}
async function refreshSession(){const d=await api('/session');user=d.user;csrf=user?.csrf||'';}
function authScreen(){
 const isMfa=!!user?.mfa_enabled&&!user?.mfa_verified;
 const register=!isMfa&&authMode==='register';
 app.innerHTML='<div class="auth-layout"><section class="auth-art">'+brand+'<div class="intro"><h1>Your network.<br>Your financial future.</h1><p>Manage your membership, verification, secure fund accounts and communications in one place.</p><div class="checklist"><span>Member verification and document review</span><span>Protected vault and payment accounts</span><span>Direct support and network updates</span></div></div><footer>Global Network Platform</footer></section><section class="auth-main"><div class="auth-form"><h1>'+(isMfa?'Verify sign-in':register?'Create your account':'Welcome back')+'</h1><p>'+(isMfa?'Enter the current code from your authenticator app.':register?'Register and submit documents for manual approval.':'Sign in to manage your Global Network account.')+'</p>'+
 (isMfa?form('mfa-login',input('Authenticator code','code','text','','required inputmode="numeric" maxlength="6" autocomplete="one-time-code"')+btn('Verify sign-in'))+form('logout',btn('Sign out','secondary')):form(register?'register':'login',(register?input('Full name','name','text','','required maxlength="120" autocomplete="name"'):'')+input('Email address','email','email','','required autocomplete="email" maxlength="254"')+input('Password','password','password','','required maxlength="128" '+(register?'minlength="12" autocomplete="new-password"':'autocomplete="current-password"'))+(register?'<small>Use at least 12 characters.</small>':'')+btn(register?'Create account':'Sign in'))+'<p class="auth-switch">'+(register?'Already a member?':'New here?')+' <button class="link-button" data-click="auth-mode">'+(register?'Sign in':'Create account')+'</button></p>')+'</div></section></div>';
}
function shell(content,nav){
 const navHtml=nav.map(([id,icon,label])=>'<a class="nav-item '+(view===id?'active':'')+'" href="#'+id+'" '+(view===id?'aria-current="page"':'')+'><span class="nav-icon" aria-hidden="true">'+icon+'</span>'+label+'</a>').join('');
 app.innerHTML='<div class="shell"><aside class="sidebar">'+brand+'<nav aria-label="Main navigation"><div class="nav-label">'+(user.role==='admin'?'Back office':'Workspace')+'</div>'+navHtml+'</nav><div class="side-bottom"><div class="chip good">Secure session</div><p>Manage your access in profile settings.</p></div></aside><div class="main"><header class="topbar"><div class="toolbar"><button class="menu-toggle" data-click="menu" aria-label="Open navigation" aria-expanded="false">☰</button><span class="crumb">'+e(nav.find(n=>n[0]===view)?.[2]||'Workspace')+'</span></div><div class="top-right">'+(user.role==='member'?'<a href="#alerts" aria-label="Alerts">◉ Alerts</a>':'<span class="chip info">Administrator</span>')+'<a class="avatar" href="#profile"><span class="avatar-circle">'+e(user.name.slice(0,2).toUpperCase())+'</span><span class="top-user">'+e(user.name)+'<small>'+e(user.role==='admin'?'Administrator':'Member')+'</small></span></a><button class="link-button" data-click="logout">Sign out</button></div></header><main class="container" id="content">'+content+'</main></div></div>';
}
function metric(label,value,detail,icon){return '<section class="card"><div class="statline"><p>'+e(label)+'</p><span class="metric-icon" aria-hidden="true">'+icon+'</span></div><div class="metric">'+e(value)+'</div><small>'+e(detail)+'</small></section>'}
function row(heading,desc,right=''){return '<div class="list-row"><div class="text-body"><h3>'+e(heading)+'</h3><p>'+e(desc)+'</p></div>'+right+'</div>'}
const securityFields=()=>'<div class="form-row">'+input('Confirm password','password','password','','required autocomplete="current-password"')+input('Authenticator code','code','text','','required inputmode="numeric" maxlength="6" autocomplete="one-time-code"')+'</div>';
async function dashboard(){
 if(user.role==='admin'){
  const [tickets,members,threads]=await Promise.all([api('/admin/tickets'),api('/admin/members'),api('/threads')]);
  return header('Back office overview','Review member onboarding and monitor service activity.')+'<div class="stack"><div class="hero card"><span class="eyebrow">Operations</span><h2>Good to see you, '+e(user.name.split(' ')[0])+'.</h2><p>Review pending document submissions and keep members informed.</p><a class="button" href="#tickets">Review tickets →</a></div><div class="grid three">'+metric('Pending tickets',tickets.filter(t=>t.status==='pending').length,'Documents awaiting a decision','▤')+metric('Pending members',members.filter(m=>m.status==='pending').length,'Awaiting verification','♙')+metric('Open conversations',threads.filter(t=>t.status==='open').length,'Member support','✉')+'</div>'+card('Recent review tickets',tickets.length?tickets.slice(0,6).map(t=>row(t.title,t.name+' · '+date(t.created_at),chip(t.status))).join(''):empty('No submissions yet'))+'</div>';
 }
 const [finance,documents,alerts,news]=await Promise.all([api('/finance'),api('/documents'),api('/alerts'),api('/news')]);
 const first=finance.assets[0],pending=documents.filter(d=>d.required&&d.status!=='approved').length,unread=alerts.filter(a=>!a.read_at).length;
 return header('Overview','Welcome back, '+user.name.split(' ')[0]+'. '+new Date().toLocaleDateString(undefined,{dateStyle:'long'}))+'<div class="stack"><section class="hero card"><span class="eyebrow">Membership '+e(user.status)+'</span><h2>'+ (user.status==='verified'?'Your account is verified.':'Complete your membership verification.')+'</h2><p>'+(user.status==='verified'?'Manage your documents, funds and account preferences securely.':'Submit your required documents for review before financial services can be unlocked.')+'</p><a class="button" href="#'+(user.status==='verified'?'funds':'documents')+'">'+(user.status==='verified'?'View my funds':'Continue verification')+' →</a></section><div class="grid three">'+metric('Vault balance',first?money(first.vault,first.scale)+' '+first.symbol:'—',first?first.network:'No asset configured','◈')+metric('Payment balance',first?money(first.payment,first.scale)+' '+first.symbol:'—',first?'Available for purchases':'No asset configured','▣')+metric('Required documents',pending+' remaining',unread+' unread alerts','▤')+'</div><div class="grid">'+card('Verification checklist',documents.length?documents.slice(0,6).map(d=>row(d.title,d.required?'Required':'Optional',chip(d.status||'not submitted'))).join(''):empty('No active requirements'))+card('Recent updates',news.length?news.slice(0,4).map(n=>row(n.title,date(n.published_at),'<a href="#news">Read</a>')).join(''):empty('You’re up to date','New newsletters will appear here.'))+'</div></div>';
}
async function documentsPage(){
 const [docs,hist]=await Promise.all([api('/documents'),api('/documents/history')]);
 return header('Documents','Submit the required files and track each review ticket.')+card('Document checklist',docs.length?docs.map(d=>'<article class="doc"><div class="row-title"><h3>'+e(d.title)+' '+(d.required?'':'<small>Optional</small>')+'</h3>'+chip(d.status||'not submitted')+'</div><p>'+e(d.description)+'</p>'+(d.ticket_id?'<p class="notice">Ticket '+e(d.ticket_id.slice(0,8))+' · '+e(date(d.submitted_at))+' · '+e(title(d.scan_status))+'</p>':'')+(d.reason_snapshot?'<div class="alertbox error">'+e(d.reason_snapshot)+(d.note?' — '+e(d.note):'')+'</div>':'')+(!d.status||d.status==='denied'?form('upload',hidden('requirement',d.id)+'<label class="file">Upload file<input type="file" name="file" accept="'+e(d.allowed_mimes.join(','))+'" required><small>Maximum '+e((d.max_bytes/1048576).toFixed(1))+' MB</small></label>'+btn('Submit for review')):d.scan_status!=='quarantined'?'<a href="/api/documents/file/'+e(d.upload_id)+'" download>Download submitted file</a>':'<small>File security screening is pending.</small>')+'</article>').join(''):empty('No requirements configured'))+'<div class="stack">'+card('Submission history',hist.length?hist.map(h=>row(h.title,date(h.created_at)+' · Ticket '+h.ticket_id.slice(0,8),chip(h.status))).join(''):empty('No history yet'))+'</div>';
}
async function fundsPage(){
 const [f,history]=await Promise.all([api('/finance'),api('/finance/history')]);
 const warning=f.enabled?'':'<div class="alertbox">Financial operations are locked. '+(!f.gatewayConfigured?'The settlement gateway has not been enabled.':f.paused?'Financial operations are currently paused.':'Complete your verification and two-factor authentication.')+'</div>';
 return header('My funds','Keep funds in your vault and move them to your payment account when needed.')+'<div class="stack">'+warning+(f.assets.length?f.assets.map(a=>'<section class="card"><div class="card-head"><div><h2>'+e(a.symbol)+' · '+e(a.network)+'</h2><p>Balances are recorded in exact asset units.</p></div>'+chip(a.active?'active':'inactive')+'</div><div class="grid three">'+metric('Vault',money(a.vault,a.scale)+' '+a.symbol,'Protected balance','◈')+metric('Payment account',money(a.payment,a.scale)+' '+a.symbol,'Available to spend','▣')+metric('Reserved',money(a.hold,a.scale)+' '+a.symbol,'Pending settlement','◷')+'</div>'+(f.enabled&&a.active?'<div class="grid">'+card('Move funds',form('transfer',hidden('asset',a.id)+hidden('scale',a.scale)+hidden('symbol',a.symbol)+select('Direction','direction',option('vault_to_payment','Vault → payment account')+option('payment_to_vault','Payment account → vault'))+input('Amount ('+a.symbol+')','amount','text','','required inputmode="decimal"')+securityFields()+btn('Confirm transfer')))+card('Deposit address',a.address?'<p class="notice">Only send '+e(a.symbol)+' on '+e(a.network)+'. Sending an unsupported asset or network may result in loss.</p><div class="secret">'+e(a.address)+'</div>':empty('Awaiting address assignment','The settlement gateway must provision an address.'))+'</div>':'')+'</section>').join(''):empty('No assets configured','A reviewed settlement asset must be configured by operations.'))+card('Transaction history',history.length?'<div class="table-wrap"><table><thead><tr><th>Activity</th><th>Amount</th><th>From</th><th>To</th><th>Date</th></tr></thead><tbody>'+history.map(j=>'<tr><td>'+e(title(j.kind))+'</td><td>'+e(money(j.amount,j.scale)+' '+j.symbol)+'</td><td>'+e(title(j.source))+'</td><td>'+e(title(j.destination))+'</td><td>'+e(date(j.created_at))+'</td></tr>').join('')+'</tbody></table></div>':empty('No transactions yet'))+'</div>';
}
async function purchasesPage(){
 const [products,orders,f]=await Promise.all([api('/products'),api('/orders'),api('/finance')]);
 return header('Purchases','Pay approved merchants using funds in your payment account.')+'<div class="stack">'+(!f.enabled?'<div class="alertbox">Purchases are unavailable until financial access is enabled.</div>':'')+'<div class="grid">'+(products.length?products.map(p=>card(p.title,'<p>'+e(p.description)+'</p><div class="metric">'+e(money(p.amount,p.scale)+' '+p.symbol)+'</div><p>'+e(p.merchant+' · '+p.network)+'</p>'+ (f.enabled?form('purchase-check',hidden('product',p.id)+hidden('asset',p.asset)+hidden('amount',p.amount)+hidden('label',p.title)+hidden('display',money(p.amount,p.scale)+' '+p.symbol+' on '+p.network)+btn('Review purchase')):'<button class="primary" disabled>Unavailable</button>'))).join(''):empty('No products available','Approved merchants will appear here.'))+'</div>'+card('Purchase history',orders.length?orders.map(o=>row(o.product_title,money(o.amount,o.scale)+' '+o.symbol+' · '+date(o.created_at),chip(o.status))).join(''):empty('No purchases yet'))+'</div>';
}
async function messagesPage(){
 const threads=await api('/threads');let conversation='';
 if(openedThread){const d=await api('/threads/'+openedThread);conversation=card(d.thread.subject,'<div class="thread">'+d.messages.map(m=>'<article class="message '+(m.role===user.role?'mine':'')+'"><small>'+e(m.name+' · '+date(m.created_at))+'</small><div class="text-block">'+e(m.body)+'</div></article>').join('')+'</div><div class="stack">'+(d.thread.status==='open'?form('reply',hidden('id',d.thread.id)+textArea('Reply','body')+btn('Send reply')):'<p>Conversation closed.</p>')+(user.role==='admin'?form('thread-status',hidden('id',d.thread.id)+hidden('status',d.thread.status==='open'?'closed':'open')+btn(d.thread.status==='open'?'Close conversation':'Reopen conversation','secondary')):'')+'</div>');}
 return header('Messages','Communicate directly with the support team.')+'<div class="grid">'+card('Conversations',threads.length?threads.map(t=>row(t.subject,(user.role==='admin'?t.member_name+' · ':'')+date(t.last_message),'<button class="link-button" data-click="thread" data-id="'+e(t.id)+'">'+e(title(t.status))+' →</button>')).join(''):empty('No conversations yet'))+(conversation|| (user.role==='member'?card('Start a conversation',form('thread',input('Subject','subject','text','','required maxlength="160"')+textArea('Message','body')+btn('Send message'))):empty('Select a conversation')) )+'</div>';
}
async function newsPage(){
 const isAdmin=user.role==='admin',news=await api(isAdmin?'/admin/news':'/news');
 return header('Newsletter',isAdmin?'Create drafts and publish updates to members.':'Read the latest Global Network updates.')+'<div class="stack">'+(isAdmin?card('New newsletter',form('news-save',input('Title','title','text','','required maxlength="160"')+textArea('Content','body','',20000)+btn('Save draft'))):'')+(news.length?news.map(n=>card(n.title,n.published_at?'<small>'+e(date(n.published_at))+'</small><div class="text-block">'+e(n.body)+'</div>':form('news-save',hidden('id',n.id)+input('Title','title','text',n.title)+textArea('Content','body',n.body,20000)+btn('Save draft','secondary'))+(!n.published_at&&isAdmin?form('news-publish',hidden('id',n.id)+btn('Publish to members')):''))).join(''):empty('No newsletters yet'))+'</div>';
}
async function alertsPage(){
 const alerts=await api('/alerts');
 return header('Alerts','Your verification, fund and communication updates.',form('read-all',btn('Mark all as read','secondary')))+card('Recent alerts',alerts.length?alerts.map(a=>row(a.title,a.body+' · '+date(a.created_at),a.read_at?chip('read'):form('read-one',hidden('id',a.id)+btn('Mark read','secondary')))).join(''):empty('No alerts yet'));
}
function profilePage(){
 return header('Profile & security','Manage your personal information and account protection.')+'<div class="grid">'+card('Personal information',form('profile','<label>Email address<input disabled value="'+e(user.email)+'"></label>'+input('Full name','name','text',user.name,user.status==='verified'?'readonly':'required')+input('Phone number','phone','tel',user.phone,'maxlength="30"')+input('Country','country','text',user.country,'maxlength="100" '+(user.status==='verified'?'readonly':''))+checkbox('Receive newsletter alerts','newsletter',user.newsletter)+btn('Save profile')))+card('Two-factor authentication',user.mfa_enabled?'<div class="alertbox good">Two-factor authentication is enabled.</div><p class="notice">Keep your authenticator accessible. Fund movements require your password and a new authenticator code.</p>':'<p>Protect your account with a time-based authenticator app. Required for financial access and administration.</p>'+form('mfa-setup',input('Confirm password','password','password','','required autocomplete="current-password"')+btn('Set up authenticator'))+'<div id="mfa-enroll"></div>')+'</div>';
}
async function ticketsPage(){
 const [tickets,reasons]=await Promise.all([api('/admin/tickets'),api('/admin/reasons')]);
 return header('Review tickets','Approve or deny submitted documents using managed rejection reasons.')+card('Document review queue',tickets.length?tickets.map(t=>'<article class="doc"><div class="row-title"><div><h3>'+e(t.title)+'</h3><p>'+e(t.name+' · '+t.email+' · '+date(t.created_at))+'</p></div>'+chip(t.status)+'</div><div class="toolbar">'+chip(t.scan_status)+'<small>Ticket '+e(t.id.slice(0,8))+' · '+e(Math.ceil(t.byte_size/1024))+' KB</small>'+(t.scan_status!=='quarantined'?'<a href="/api/documents/file/'+e(t.upload_id)+'" download>Download for review</a>':t.status==='pending'?form('rescan',hidden('id',t.id)+btn('Re-scan','secondary')):'')+'</div>'+(t.status==='pending'?'<div class="grid">'+form('ticket-review',hidden('id',t.id)+hidden('decision','approved')+input('Review note (optional)','note','text','','maxlength="2000"')+'<button type="submit" class="primary" '+(t.scan_status==='quarantined'?'disabled':'')+'>Approve</button>')+form('ticket-review',hidden('id',t.id)+hidden('decision','denied')+select('Rejection reason','reason_id',option('','Select reason')+reasons.filter(r=>r.active).map(r=>option(r.id,r.label)).join(''))+input('Review note (optional)','note','text','','maxlength="2000"')+btn('Deny','danger'))+'</div>':t.reason_snapshot?'<p>'+e(t.reason_snapshot+' '+(t.note||''))+'</p>':'')+'</article>').join(''):empty('No review tickets'));
}
async function membersPage(){
 const members=await api('/admin/members');
 return header('Members','Manually verify members after required document approvals.')+card('Member directory',members.length?members.map(m=>'<article class="doc"><div class="row-title"><div><h3>'+e(m.name)+'</h3><p>'+e(m.email+' · '+(m.country||'Country not set')+' · '+(m.mfa_enabled?'MFA enabled':'MFA not enrolled'))+'</p></div>'+chip(m.status)+'</div>'+form('member-status',hidden('id',m.id)+select('Account status','status',['pending','verified','suspended'].map(s=>option(s,title(s),m.status===s)).join(''))+btn('Update status','secondary'))+'</article>').join(''):empty('No members registered'));
}
function requirementForm(r={}){
 const mimes=r.allowed_mimes||['application/pdf','image/jpeg','image/png'];
 return '<form class="form" data-action="requirement">'+(r.id?hidden('id',r.id):'')+input('Title','title','text',r.title||'')+textArea('Instructions','description',r.description||'')+'<label>Allowed file types</label>'+['application/pdf','image/jpeg','image/png'].map(m=>checkbox(m,'mime:'+m,mimes.includes(m))).join('')+'<div class="form-row">'+input('Maximum size (bytes)','max_bytes','number',r.max_bytes||5242880,'required min="1" max="10485760"')+input('Sort order','sort_order','number',r.sort_order??0,'required')+'</div>'+checkbox('Required','required',r.required??true)+checkbox('Active','active',r.active??true)+btn(r.id?'Save requirement':'Create requirement')+'</form>';
}
function reasonForm(r={}){return form('reason',(r.id?hidden('id',r.id):'')+input('Reason label','label','text',r.label||'')+checkbox('Active','active',r.active??true)+btn(r.id?'Save reason':'Create reason','secondary'));}
async function configurationPage(){
 const [rules,reasons]=await Promise.all([api('/admin/requirements'),api('/admin/reasons')]);
 return header('Requirements & reasons','Maintain database-driven upload requirements and denial reasons.')+'<div class="grid">'+card('Document requirements',requirementForm()+rules.map(r=>'<details class="doc"><summary>'+e(r.title)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+requirementForm(r)+'</details>').join(''))+card('Rejection reasons',reasonForm()+reasons.map(r=>'<details class="doc"><summary>'+e(r.label)+' · '+e(r.active?'Active':'Inactive')+'</summary>'+reasonForm(r)+'</details>').join(''))+'</div>';
}
async function financeAdmin(){
 const f=await api('/admin/finance');
 return header('Financial oversight','Read-only ledger totals, settlement queue and emergency freeze.')+'<div class="stack"><div class="alertbox">'+e(f.gatewayConfigured?'Gateway configured':'Gateway disabled')+' · '+e(f.paused?'Operations paused':'Operations unpaused')+'</div>'+card('Asset reconciliation',f.assets.length?f.assets.map(a=>row(a.symbol+' · '+a.network,'Member balances '+money(a.liabilities,a.scale)+' · Net ledger '+a.net+' · Mismatched accounts '+a.mismatched_accounts,chip(a.net==='0'&&a.mismatched_accounts===0?'balanced':'review required'))).join(''):empty('No assets configured'))+card('Settlement orders',f.orders.length?f.orders.map(o=>row(o.product_title,o.amount+' atomic units · '+date(o.created_at),chip(o.status))).join(''):empty('No orders'))+card('Emergency controls','<p>Pause financial commands and new provider dispatches. Confirmed deposits and in-flight settlement callbacks can still be recorded. Resumption requires offline operations.</p>'+form('pause',securityFields()+btn('Pause financial operations','danger')))+'</div>';
}
async function auditPage(){const list=await api('/admin/audit');return header('Audit activity','Append-only records of security and operational actions.')+card('Recent events',list.length?'<div class="table-wrap"><table><thead><tr><th>Action</th><th>Actor</th><th>Target</th><th>Date</th></tr></thead><tbody>'+list.map(a=>'<tr><td>'+e(a.action)+'</td><td>'+e(a.name||'System')+'</td><td>'+e(a.target_id||'—')+'</td><td>'+e(date(a.created_at))+'</td></tr>').join('')+'</tbody></table></div>':empty('No events'));}
const pages={dashboard,documents:documentsPage,funds:fundsPage,purchases:purchasesPage,messages:messagesPage,news:newsPage,alerts:alertsPage,profile:profilePage,tickets:ticketsPage,members:membersPage,configuration:configurationPage,'finance-admin':financeAdmin,audit:auditPage};
async function render(){
 const id=++requestId;if(!user||(user.mfa_enabled&&!user.mfa_verified)){authScreen();return;}
 const nav=user.role==='admin'?adminNav:memberNav;
 view=location.hash.slice(1)||'dashboard';if(!nav.some(n=>n[0]===view))view='dashboard';
 if(user.role==='admin'&&!user.mfa_enabled)view='profile';
 shell('<div class="card">Loading…</div>',nav);
 try{const content=await pages[view]();if(id===requestId)shell(content,nav);}
 catch(err){if(id===requestId)shell(header('Unable to load',err.message)+'<button class="secondary" data-click="refresh">Try again</button>',nav);}
}
window.addEventListener('hashchange',()=>{openedThread=null;render()});
app.addEventListener('click',async event=>{
 const b=event.target.closest('[data-click]');if(!b)return;
 try{switch(b.dataset.click){
 case 'auth-mode':authMode=authMode==='login'?'register':'login';render();break;
 case 'menu':{const sidebar=document.querySelector('.sidebar');const opened=sidebar.classList.toggle('open');b.setAttribute('aria-expanded',String(opened));break}
 case 'thread':openedThread=b.dataset.id;await render();break;
 case 'logout':await api('/logout','POST',{});await refreshSession();await render();break;
 case 'refresh':await refreshSession();await render();break;
 }}catch(err){toast(err.message,true);}
});
document.addEventListener('submit',async event=>{
 const f=event.target.closest('form[data-action]');if(!f)return;event.preventDefault();
 const submit=f.querySelector('button[type=submit]');if(submit?.disabled)return;if(submit)submit.disabled=true;
 const data=Object.fromEntries(new FormData(f)),action=f.dataset.action;
 try{
 let reload=true;
 switch(action){
 case 'register':await api('/register','POST',data);authMode='login';toast('Registration received. Sign in to continue.');break;
 case 'login':await api('/login','POST',data);await refreshSession();location.hash='dashboard';break;
 case 'mfa-login':await api('/mfa/login','POST',data);await refreshSession();break;
 case 'logout':await api('/logout','POST',{});await refreshSession();break;
 case 'profile':await api('/profile','PATCH',{...data,newsletter:!!data.newsletter});await refreshSession();break;
 case 'mfa-setup':{const d=await api('/mfa/setup','POST',data);document.querySelector('#mfa-enroll').innerHTML='<p>Enter this setup key in your authenticator app (time-based, six digits):</p><div class="secret">'+e(d.secret)+'</div>'+form('mfa-enable',input('Authenticator code','code','text','','required inputmode="numeric" maxlength="6"')+btn('Enable two-factor authentication'));f.reset();reload=false;break;}
 case 'mfa-enable':await api('/mfa/enable','POST',data);await refreshSession();break;
 case 'upload':{const fd=new FormData();fd.append('file',new FormData(f).get('file'));await api('/documents/'+data.requirement,'POST',fd);break;}
 case 'transfer':{const amount=units(data.amount,Number(data.scale));if(!confirm('Confirm '+data.amount+' '+data.symbol+' from '+(data.direction==='vault_to_payment'?'vault to payment account':'payment account to vault')+'?')){reload=false;break;}f.dataset.key ||= crypto.randomUUID();await api('/finance/transfer','POST',{asset:data.asset,amount,direction:data.direction,password:data.password,code:data.code,key:f.dataset.key});break;}
 case 'purchase-check':dialogContent.innerHTML='<h2>Confirm purchase</h2><p>'+e(data.label)+' · '+e(data.display)+'</p>'+form('purchase',hidden('product',data.product)+hidden('asset',data.asset)+hidden('amount',data.amount)+hidden('key',crypto.randomUUID())+securityFields()+btn('Reserve payment and purchase'));dialog.showModal();reload=false;break;
 case 'purchase':await api('/orders','POST',data);dialog.close();break;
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
 case 'requirement':await api('/admin/requirements','POST',{...data,max_bytes:Number(data.max_bytes),sort_order:Number(data.sort_order),required:!!data.required,active:!!data.active,allowed_mimes:Object.keys(data).filter(k=>k.startsWith('mime:')).map(k=>k.slice(5))});break;
 case 'reason':await api('/admin/reasons','POST',{...data,active:!!data.active});break;
 case 'pause':if(!confirm('Pause financial operations? Resumption requires offline operations.')){reload=false;break;}await api('/admin/finance/pause','POST',data);break;
 default:throw Error('Unknown form');
 }
 if(reload){toast('Updated successfully.');await render();}
 }catch(err){toast(err.message,true);}finally{if(submit)submit.disabled=false;}
});
try{await refreshSession();await render()}catch(err){app.innerHTML=header('Connection unavailable',err.message)+'<button class="secondary" data-click="refresh">Retry</button>';}
