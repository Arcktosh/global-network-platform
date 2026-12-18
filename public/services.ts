import type {ApiRecord,UI,Fields} from './contracts.js';
export function services({api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,can,money,units,date,me}: Pick<UI,'api'|'e'|'card'|'header'|'row'|'chip'|'input'|'form'|'hidden'|'option'|'select'|'btn'|'textArea'|'securityFields'|'can'|'money'|'units'|'date'|'me'>){
 const post=(path:string,data:unknown)=>api(path,'POST',data);
 const disclosure=(name:string,body:string)=>'<details class="doc"><summary>'+e(name)+'</summary>'+body+'</details>';
 const link=(url:string,label:string)=>'<a class="button secondary" href="'+e(url)+'">'+e(label)+'</a>';
 const details=(a:ApiRecord)=>'<div class="agreement-copy">'+e(a.body)+'</div>';
 const consent=(a:ApiRecord,name:string)=>'<label class="check"><input required type="checkbox" name="'+name+'" value="'+e(a.id)+'"> I accept '+e(a.title)+' · v'+e(a.version)+'</label>';
 const choices=(pairs:unknown[][])=>pairs.map(([key,label])=>option(key,label)).join('');
 const pair=(a:string,b:string)=>'<div class="form-row">'+a+b+'</div>';
 const main=(left:string,right:string)=>'<div class="grid settings-grid"><div class="stack">'+left+'</div><div class="stack">'+right+'</div></div>';
 const reference=()=>'<div class="member-ref">Member number <strong>'+e(me().member_no)+'</strong></div>';
 const fieldValues=(data:Fields)=>Object.fromEntries(Object.entries(data).filter(([k])=>k.startsWith('custom:')).map(([k,v])=>[k.slice(7),v]));
 function custom(defs:ApiRecord[],answers:ApiRecord[]=[]){
  return defs.map(f=>{
   const name='custom:'+e(f.id),value=answers.find(a=>a.field_id===f.id)?.value||'';
   const attrs='name="'+name+'" '+(f.required?'required':'');
   return '<label>'+e(f.label)+(f.required?'':' (optional)')+(f.kind==='select'?
    '<select '+attrs+'>'+option('','Select…')+f.choices.map((v:string)=>option(v,v,v===value)).join('')+'</select>':
    '<input '+attrs+' type="'+e(f.kind)+'" maxlength="300" value="'+e(value)+'">')+'</label>';
  }).join('');
 }
 function registration(d:ApiRecord){
  return custom(d.fields)+d.terms.map((a:ApiRecord)=>disclosure(a.title+' · v'+a.version,details(a))+consent(a,'term:'+a.id)).join('');
 }
 function registrationData(data:Fields){
  return {name:data.name,email:data.email,password:data.password,fields:fieldValues(data),
   accepted:Object.entries(data).filter(([k])=>k.startsWith('term:')).map(([,v])=>v)};
 }
 async function extras(){
  const d=await api('/membership');
  const locked=d.answers.filter((a:ApiRecord)=>!d.fields.some((f:ApiRecord)=>f.id===a.field_id));
  return card('Member details',reference()+locked.map((a:ApiRecord)=>row(a.label,a.value)).join('')+
   (d.fields.length?form('svc-profile',custom(d.fields,d.answers)+btn('Save member details')):'')+
   '<a href="#agreements">Review agreements →</a>');
 }
 async function agreements(){
  const d=await api('/membership');
  return header('Agreements','New versions require fresh acceptance for transfers, purchases and vendor applications.')+
   '<div class="stack">'+(d.terms.map((a:ApiRecord)=>card(a.title+' · v'+a.version,
    (a.retired_at?chip('archived'):'')+details(a)+(a.accepted_at?'<p class="notice">Accepted '+e(date(a.accepted_at))+'</p>':
    form('svc-accept',consent(a,'id')+btn('Accept agreement')))+
    '<small class="digest">SHA-256 · '+e(a.digest)+'</small>')).join('')||card('Agreements','No agreements published.'))+'</div>';
 }
 const policy=(action:string,body:string,label:string)=>form('svc-policy',hidden('action',action)+body+securityFields()+btn(label));
 async function setup(){
  const d=await api('/admin/membership');
  const active=d.fields.filter((f:ApiRecord)=>f.active);
  const add=policy('add',input('Field label','label','text','','required maxlength="64"')+
   pair(select('Show on','scope',choices([['both','Registration and profile'],['registration','Registration'],['profile','Profile']])),
   select('Input type','kind',choices([['text','Text'],['date','Date'],['tel','Phone'],['select','Selection list']])))+
   '<label>Selection options · one per line<textarea name="choices" maxlength="3000"></textarea></label>'+
   input('Display order','order','number','0','required min="0" max="9999"')+
   '<label class="check"><input type="checkbox" name="required"> Required</label>','Add field');
  const publish=(a?:ApiRecord)=>policy('publish',(a?hidden('previous',a.id)+hidden('title',a.title):input('Agreement title','title'))+
   textArea('Agreement text','body',a?.body||'',20000),a?'Publish revision':'Publish agreement');
  return header('Forms & agreements','Name, email and password remain required. Never request credentials or recovery codes.')+
   main(card('Additional fields',active.map((f:ApiRecord)=>disclosure(f.label+' · '+f.scope,
    '<p>'+e(f.kind)+' · '+(f.required?'Required':'Optional')+' · '+e(f.choices.join(', '))+'</p>'+
    policy('remove',hidden('id',f.id),'Remove field'))).join('')||'No custom fields.')+card('New field',add),
   card('Agreement versions',d.terms.map((a:ApiRecord)=>disclosure(a.title+' · v'+a.version+' · '+(a.retired_at?'Archived':'Active')+' · '+a.accepted+' accepted',
    details(a)+(a.retired_at?'':disclosure('Revise',publish(a))+disclosure('Retire',policy('retire',hidden('id',a.id),'Retire agreement'))))).join('')||'No agreements.')+
   card('New agreement',publish(),'Publishing requires every applicant and existing member to accept this version before using restricted services.'));
 }
 async function vendor(){
  const {vendor:v,receipts}=await api('/vendor');
  return header('Vendor account','Receive internal payments from members who have added your business as a beneficiary.')+
   main(card('Business profile',reference()+(v?row(v.business_name,v.description,chip(v.state))+(v.note?'<p class="notice">'+e(v.note)+'</p>':''):'')+
    (!v||v.state==='declined'?form('svc-apply',input('Business name','name')+input('Registration number','registration')+textArea('Business description','description','',500)+btn('Apply for vendor account')):'')),
    card('Latest vendor receipts',receipts.map((r:ApiRecord)=>row(money(r.amount,r.scale)+' '+r.symbol+' · '+r.network,date(r.created_at)+' · '+r.id)).join('')||'No vendor payments yet.','Credits go to your main payment account. Showing the latest 100.'));
 }
 let offset=0;
 async function vendors(){
  const list=await api(`/admin/vendors?offset=${offset}`);
  return header('Vendor reviews','Review business details and verify membership before activating vendor payments.')+
   '<div class="stack">'+list.map(v=>card(v.business_name,row(v.name,v.member_no+' · '+v.registration,chip(v.state))+
   '<p>'+e(v.description)+'</p><p class="notice">'+e(v.note||'')+'</p>'+
   (v.state==='declined'?'':disclosure('Record decision',form('svc-review',hidden('id',v.id)+hidden('previous',v.state)+
    select('Decision','state',choices(v.state==='pending'?[['approved','Approve'],['declined','Decline']]:v.state==='approved'?[['suspended','Suspend']]:[['approved','Reactivate']]))+
    textArea('Note to applicant','note','',500)+securityFields()+btn('Record decision')))))).join('')+
    (list.length?'':'No applications on this page.')+(offset?form('svc-vpage',hidden('offset',offset-100)+btn('Previous','secondary')):'')+
    (list.length===100?form('svc-vpage',hidden('offset',offset+100)+btn('Next','secondary')):'')+'</div>';
 }
 const payeeName=(p:ApiRecord)=>(p.business_name||p.label||'Member')+' · '+p.member_no;
 async function beneficiaries(){
  const {people,named}=await api('/payments');
  const block=(p:ApiRecord,incoming:boolean)=>disclosure(payeeName(p)+' · '+p.state+(p.source_account?' · '+named.find(n=>n.id===p.source_account)?.label:''),
   form('svc-connection',hidden('id',p.id)+select('Action','state',choices([...(incoming&&p.state==='pending'?[['confirmed','Confirm invitation']]:[]),['removed','Remove connection']]))+
    securityFields()+btn('Save decision')));
  const list=(outgoing:boolean)=>people.filter(p=>p.outgoing===outgoing).map(p=>block(p,!outgoing)).join('')||'<p class="muted">No connections yet.</p>';
  return header('Beneficiaries','Only confirm member numbers you recognise. A connection allows payments, never access to your funds.')+
   main(card('Add beneficiary',reference()+form('svc-invite',input('Recipient member number','number','text','','required pattern="[a-fA-F0-9]{16}" maxlength="16"')+
    input('Your private label','label','text','','required maxlength="60"')+select('Recipient type','type',choices([['member','Member'],['vendor','Approved vendor']]))+
    select('Pay from','source',choices([['any','Any payment account'],...named.map(n=>[n.id,n.label])]))+securityFields()+btn('Request confirmation'))),card('Saved beneficiaries',list(true))+card('Incoming requests & connections',list(false)));
 }
 async function payments(){
  const [p,f]=await Promise.all([api('/payments'),api('/finance')]);
  const names=p.named.map(n=>[n.id,n.label]),payees=p.people.filter(x=>!p.restriction&&x.outgoing&&x.state==='confirmed'&&(!x.business_name||x.vendor_state==='approved'));
  const assetOptions=f.assets.filter(a=>a.active&&a.policy_enabled).map(a=>'<option data-fee="'+e(a.transfer_fee)+'" data-scale="'+e(a.scale)+'" value="'+e(a.id)+'">'+e(a.symbol+' · '+a.network)+'</option>').join('');
  const balances=p.named.map(n=>{
   const values=p.balances.filter(x=>x.payment_account===n.id&&x.balance!=='0');
   return '<article class="pocket"><h3>'+e(n.label)+'</h3>'+(values.length?values.map(v=>{
    const a=f.assets.find(a=>a.id===v.asset_id);if(!a)throw Error('Unknown balance currency');return '<strong>'+e(money(v.balance,a.scale)+' '+a.symbol)+'</strong> <small>'+e(a.network)+'</small>';
   }).join('<br>'):'<strong>0</strong>'+form('svc-archive',hidden('id',n.id)+btn('Archive','secondary')))+'</article>';
  }).join('');
  const transfer=(send:boolean)=>{
   const own=[['payment','Main payment account'],...names];
   if(!send)own.unshift(['vault','Vault']);
   return form('svc-transfer',hidden('key',crypto.randomUUID())+select('Asset','asset',assetOptions)+select('From','from',choices(own))+
    (send?select('Beneficiary','beneficiary',choices(payees.map(x=>[x.id,payeeName(x)+(x.source_account?' · From '+p.named.find(n=>n.id===x.source_account)?.label:'')])))+hidden('to','payment'):
     select('To','to',choices([...names,['payment','Main payment account'],['vault','Vault']])))+
    input('Amount','amount','text','','required inputmode="decimal" maxlength="58"')+securityFields()+btn(send?'Review payment':'Review transfer'));
  };
  return header('Payment accounts','Split balances by purpose. Named accounts are budgeting tools, with no interest or pension benefits.',link('#beneficiaries','Beneficiaries'))+
   '<div class="stack">'+(p.restriction?'<p class="notice">'+(p.restriction==='frozen'?'Outgoing funds are frozen. Contact support.':'Only movements between your own accounts are allowed.')+'</p>':'')+main(card('My accounts',f.assets.map(a=>row(a.symbol+' · '+a.network,'Vault '+money(a.vault,a.scale)+' · Main payment '+money(a.payment,a.scale))).join('')+
    '<div class="pockets">'+balances+'</div>'+form('svc-account',input('New account name','label','text','','required maxlength="48" placeholder="Medical, pension, savings…"')+btn('Create account'))),
    (!p.accepted?card('Agreement required',link('#agreements','Review agreements')):!p.enabled||!assetOptions?card('Transfers unavailable','Transfers require an enabled asset, current verification, MFA and active internal payments.'):
    card('Between my accounts',transfer(false))+card('Send a payment',payees.length?transfer(true):link('#beneficiaries','Add a confirmed beneficiary'))))+
    card('Recent transfers',p.history.map(r=>row(r.source+' → '+r.destination,date(r.created_at)+' · '+r.id,'<strong>'+e(money(r.amount,r.scale)+' '+r.symbol+' · '+r.network)+'</strong>')).join('')||'No transfers yet.','Latest 100 internal transfers. Use Statements for a custom period.')+'</div>';
 }
 const utc=(d:number)=>new Date(d).toISOString().slice(0,10);
 let period={from:utc(Date.now()-30*86400000),to:utc(Date.now())};
 async function reports(){
  const q=new URLSearchParams(period).toString();
  const [stats,flows]=await Promise.all([can('membership.report')?api('/admin/member-report'):null,can('finance.read')?api(`/admin/internal-report?${q}`):null]);
  return header('Network reports','Current membership totals and internal transfer volumes by asset.')+'<div class="stack">'+
   (stats?card('Membership snapshot',stats.map(s=>row(s.category,s.label,'<strong>'+e(s.total)+'</strong>')).join('')+link('/api/admin/member-report?format=csv','Download membership CSV')):'')+
   (flows?card('Internal transfers',form('svc-period',pair(input('From (UTC)','from','date',period.from),input('Through (UTC)','to','date',period.to))+btn('Apply dates'))+
   (flows.map(x=>row(x.symbol+' · '+x.network,x.activity.replaceAll('_',' ')+' · '+x.n+' transfers','<strong>'+e(money(x.total,x.scale))+'</strong>')).join('')||'<p class="notice">No transfers in this period.</p>')+
   link('/api/admin/internal-report?'+q+'&format=csv','Download transfer CSV')):'')+'</div>';
 }
 async function submit(action:string,d:Fields,f:HTMLFormElement){
  switch(action){
   case 'svc-account':return post('/payments/accounts',d);
   case 'svc-archive':return post('/payments/accounts/'+d.id+'/archive',{});
   case 'svc-invite':return post('/payments/beneficiaries',{...d,source:d.source==='any'?null:d.source,vendor:d.type==='vendor'});
   case 'svc-connection':return post('/payments/beneficiaries/'+d.id,d);
   case 'svc-apply':return post('/vendor',d);
   case 'svc-review':return post('/admin/vendors/'+d.id,d);
   case 'svc-period':period={from:d.from,to:d.to};return;
   case 'svc-vpage':offset=Number(d.offset);return;
   case 'svc-profile':return post('/membership/profile',{fields:fieldValues(d)});
   case 'svc-accept':return post('/membership/accept',{id:d.id,accept:true});
   case 'svc-policy':return post('/admin/membership',{...d,order:Number(d.order||0),required:!!d.required});
   case 'svc-transfer':{
    const selected=(name:string)=>(f.elements.namedItem(name) as HTMLSelectElement).selectedOptions[0];
    const amount=units(d.amount,Number(selected('asset').dataset.scale));
    const recipient=selected(d.beneficiary?'beneficiary':'to').text;
    const fee=d.beneficiary?selected('asset').dataset.fee!:'0',scale=Number(selected('asset').dataset.scale);
    const cost=fee==='0'?'':' Non-refundable fee '+money(fee,scale)+'. Total debit '+money(String(BigInt(amount)+BigInt(fee)),scale)+'.';
    if(!confirm('Transfer '+d.amount+' '+selected('asset').text+' from '+selected('from').text+' to '+recipient+'?'+cost+' This posts immediately.'))return false;
    return post('/payments/transfer',{...d,amount,fee});
   }
   default:throw Error('Unknown action');
  }
 }
 return {registration,registrationData,extras,submit,pages:{payments,beneficiaries,agreements,vendor,vendors,setup,reports}};
}
