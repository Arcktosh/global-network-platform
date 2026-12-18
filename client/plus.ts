import type {ApiRecord,UI,Fields,Finance} from './contracts.js';
export function plus(signal:AbortSignal,{api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date,checkbox}: Pick<UI,'api'|'e'|'card'|'header'|'row'|'chip'|'input'|'form'|'hidden'|'option'|'select'|'btn'|'textArea'|'securityFields'|'money'|'units'|'date'|'checkbox'>){
let promptEvent:(Event & {prompt:()=>Promise<void>})|undefined;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();if('prompt' in event && typeof event.prompt==='function')promptEvent=event as typeof promptEvent & Event;},{signal});
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
 let offset=0,filters:Fields={},query='';
 const link=(page:string,title:string)=>'<a class="button secondary" href="#'+e(page)+'">'+e(title)+'</a>';
 const info=(value:unknown)=>'<p class="notice">'+e(value)+'</p>';
 const detail=(label:string,body:string)=>'<details class="doc"><summary>'+e(label)+'</summary>'+body+'</details>';
 const pair=(a:string,b:string)=>'<div class="form-row">'+a+b+'</div>';
 const columns=(a:string,b:string)=>'<div class="grid settings-grid"><div class="stack">'+a+'</div><div class="stack">'+b+'</div></div>';
 const opts=(pairs:unknown[][])=>pairs.map(([id,v])=>option(id,v)).join('');
 const accountOptions=(p:ApiRecord)=>p.named.map((n:ApiRecord)=>[n.id,n.label]);
 const asset=(a:ApiRecord)=>a.symbol+' · '+a.network;
 const value=(a:ApiRecord,x=a.amount)=>money(x,a.scale)+' '+asset(a);
 const currencies=(f:Finance)=>select('Asset','asset',f.assets.filter(x=>x.active).map(a=>'<option value="'+e(a.id)+'" data-scale="'+a.scale+'">'+e(asset(a))+'</option>').join(''));
 const id=(x:ApiRecord)=>hidden('id',x.id);
 const secure=(key:string,body:string,label:string)=>form('extra-'+key,body+securityFields()+btn(label));
 const pager=(rows:ApiRecord[],n=40)=>'<div class="actions">'+(offset?form('extra-page',hidden('offset',offset-n)+btn('Previous','secondary')):'')+(rows.length===n?form('extra-page',hidden('offset',offset+n)+btn('Next','secondary')):'')+'</div>';
 async function cart(){
  const {rows,digest}=await api('/cart');
  const lines=rows.map(x=>'<article class="doc">'+row(x.title,value(x,String(BigInt(x.price)*BigInt(x.quantity))),chip(x.available?'available':'unavailable'))+
   form('extra-quantity',id(x)+pair(input('Quantity','quantity','number',x.quantity,'required min="0" max="1000"'),btn('Update cart','secondary')))+'</article>').join('');
  const total=rows.reduce((s,x)=>s+BigInt(x.price)*BigInt(x.quantity),0n);
  return header('Shopping cart','One vendor and currency per invoice. Set a quantity to zero to remove the item.',link('store','Vendor stores'))+
   (rows.length?columns(card(rows[0].business_name,lines),card('Order summary',row('Item total',value(rows[0],String(total)))+
    (rows.every(x=>x.available)?form('extra-checkout',hidden('digest',digest)+hidden('key',crypto.randomUUID())+btn('Check out')):info('Remove unavailable items first.')),
    'Checkout creates a 24-hour invoice. Review fees and confirm payment separately.')):card('Cart is empty',link('store','Browse listings')));
 }
 async function orders(){
  const list=await api(`/store-orders?offset=${offset}`);
  const steps:Record<string,string[]>={paid:['accepted','Accept order'],accepted:['fulfilled','Mark fulfilled'],fulfilled:['received','Confirm receipt']};
  return header('Store orders','Follow payment, vendor fulfilment and receipt.',link('cart','Shopping cart'))+card('Order timeline',list.map(x=>{
   const step=steps[x.stage],allowed=step&&x.selling===(x.stage!=='fulfilled');
   return detail(x.business_name+' · '+value(x)+' · '+x.stage,row(x.id,date(x.created_at)+(x.selling?' · Customer '+x.customer:''),chip(x.stage))+
    (x.subscription_plan?info('Monthly subscription'):'')+x.lines.map((l:ApiRecord)=>row(l.quantity+' × '+l.title,value(x,l.price)+' each')).join('')+
    (x.events||[]).map((t:ApiRecord)=>row(t.stage+' · '+date(t.time),t.note)).join('')+
    (allowed?secure('stage',id(x)+hidden('stage',step[0])+textArea('Update for the other party','note','',300),step[1]):
     x.stage==='unpaid'?link('invoices/'+x.id,'Review invoice'):''));
  }).join('')||'No orders yet.')+pager(list);
 }
 function pay(x:ApiRecord,p:ApiRecord,f:Finance,type:string){
  const a=f.assets.find(a=>a.id===x.asset_id);
  if(!p.enabled||p.restriction||!a?.policy_enabled)return info('Payment unavailable.');
  const fee=a.transfer_fee,total=value(a,String(BigInt(x.amount)+BigInt(fee)));
  const from=type==='request'?select('Pay from','from',opts([['payment','Main payment account'],...accountOptions(p)].filter(([id])=>!x.source_account||id===x.source_account))):'';
  const summary='Send '+value(x)+' to '+x.member_no+' · Fee '+money(fee,a.scale)+' · Total debit '+total;
  return info(summary)+secure('pay',id(x)+hidden('type',type)+hidden('key',crypto.randomUUID())+hidden('fee',fee)+hidden('summary',summary)+from,'Review payment');
 }
 const close=(x:ApiRecord,type:string,label:string)=>form('extra-close',id(x)+hidden('type',type)+btn(label,'secondary'));
 async function requests(){
  const [rows,p,f]=await Promise.all([api(`/requests?offset=${offset}`),api('/payments'),api('/finance')]);
  const people=p.people.filter(x=>!x.outgoing&&x.state==='confirmed'&&!x.business_name);
  return header('Payment requests','Request a payment from a member who has confirmed you as a personal beneficiary.',link('beneficiaries','Beneficiaries'))+
   columns(card('Request money',people.length&&f.assets.some(a=>a.active)?secure('request',
    select('Payer','link',opts(people.map(x=>[x.id,x.member_no])))+currencies(f)+input('Amount','amount')+textArea('Payment reason','memo','',180),'Send request'):
    info('A confirmed incoming connection and active currency are required.'),'Requests expire after seven days.'),
    card('Request history',rows.map(x=>detail((x.payer?'From ':'Sent to ')+x.member_no+' · '+value(x)+' · '+x.state,
     row(x.memo,'Expires '+date(x.expires_at),chip(x.state))+(x.state==='open'?(x.payer?pay(x,p,f,'request'):'')+close(x,'request',x.payer?'Decline':'Cancel request'):''))).join('')||'No requests yet.')+pager(rows));
 }
 async function sharing(){
  const [d,p,f]=await Promise.all([api('/sharing'),api('/payments'),api('/finance')]);
  const people=p.people.filter(x=>x.outgoing&&x.state==='confirmed'&&!x.business_name);
  const invite=p.named.length&&people.length?secure('invite',select('Account','account',opts(accountOptions(p)))+
   select('Confirmed member','number',opts(people.map(x=>[x.member_no,x.label+' · '+x.member_no])))+
   select('Access','mode',opts([['view','View balances'],['propose','View and propose'],['joint','Joint approval'],['nominate','Succession nomination']]))+
   info('Joint approval blocks all direct spending from this account until revoked. Only a partner proposal approved by the owner can pay a confirmed personal beneficiary.'),'Send invitation'):
   info('Create a named account and confirm a personal beneficiary to invite someone.');
  function display(x:ApiRecord,type:string){
   const nomination=type==='nomination',action=(state:string,label:string)=>secure('respond',id(x)+hidden('type',type)+hidden('state',state),label);
   return detail(x.label+' · '+(x.mode||'Nomination')+' · '+x.state,row(x.mine?'Owner · You':'Shared with you',x.member_no,chip(x.state))+
    (x.balances||[]).map((a:ApiRecord)=>row(asset(a),money(a.balance,a.scale))).join('')+
    (!x.mine&&x.state==='invited'?action(nomination?'accepted':'active','Accept invitation'):'')+
    (!x.mine&&nomination&&x.state==='accepted'?action('claimed','Request succession review'):'')+
    (!x.mine&&x.state==='active'&&x.mode!=='view'?detail('Propose payment',secure('proposal',hidden('share',x.id)+input('Recipient member number','number')+
     currencies(f)+input('Amount','amount')+info('Use a personal beneficiary confirmed by the account owner. The owner must approve within 24 hours.'),'Submit proposal')):'')+
    (!['revoked','declined'].includes(x.state)?detail('End access or nomination',action('revoked','Revoke')):''));
  }
  return header('Shared accounts','The original owner retains control. Invitations and payment decisions require MFA.')+
   columns(card('Invite a member',invite)+card('Succession nominations',d.nominations.map((n:ApiRecord)=>display(n,'nomination')).join('')||'No nominations.',
    'Nominations grant no account access, ownership or automatic payout. Claims go to two independent reviewers for referral.'),
    card('Account access',d.shares.map((x:ApiRecord)=>display(x,'share')).join('')||'No shares yet.')+card('Payment proposals',d.proposals.map((x:ApiRecord)=>detail(x.label+' → '+x.member_no+' · '+value(x),
     info('Expires '+date(x.expires_at))+(x.mine?pay(x,p,f,'proposal'):'')+close(x,'proposal',x.mine?'Decline':'Withdraw'))).join('')||'No pending payments.'));
 }
 async function succession(){
  const list=await api(`/admin/succession?offset=${offset}`);
  return header('Succession review','Record checks and refer verified claims for external review. This workflow cannot release funds.')+
   card('Claims',list.map(x=>detail(x.owner+' → '+x.nominee+' · '+x.state,row(x.label,date(x.created_at),chip(x.state))+
    (x.reviews||[]).map((r:ApiRecord)=>row(r.decision,r.note)).join('')+
    (['claimed','reviewed'].includes(x.state)?secure('review',id(x)+hidden('previous',x.state)+
     select('Decision','decision',opts([['advance',x.state==='claimed'?'Request independent review':'Refer for external review'],['decline','Decline']]))+
     textArea('Evidence review note','note','',500),'Record decision'):''))).join('')||'No claims on this page.')+pager(list);
 }
 async function transactions(){
  const [d,f]=await Promise.all([api('/transactions?offset='+offset+'&'+query),api('/finance')]);
  const control=(title:string,name:string,items:unknown[][])=>select(title,name,[['all','All'],...items].map(([id,label])=>option(id,label,filters[name]===id)).join(''));
  const field=(title:string,name:string,type='text')=>input(title,name,type,filters[name]||'','');
  return header('Transaction search','Search your journal by receipt, counterparty number or vendor.',link('statement','Statements'))+
   columns(card('Search filters',form('extra-find',field('Search','q')+control('Asset','asset',f.assets.map(x=>[x.id,asset(x)]))+
    control('Activity','kind',d.kinds.map((x:ApiRecord)=>[x,x.replaceAll('_',' ')]))+control('Direction','direction',[['sent','Sent'],['received','Received'],['own','Own transfers']])+
    pair(field('From (UTC)','from','date'),field('Through (UTC)','through','date'))+
    pair(field('Minimum','minimum'),field('Maximum','maximum'))+btn('Search'))+form('extra-reset',btn('Clear filters','secondary'))),
    card('Results',d.entries.map((x:ApiRecord)=>detail(value(x)+' · '+x.kind.replaceAll('_',' '),row(date(x.created_at),x.id,chip(x.direction))+
     (x.other_no?info([x.business_name,x.other_no].filter(Boolean).join(' · ')):''))).join('')||'No matching activity.')+pager(d.entries));
 }
 async function daily(){
  const rows=await api(`/admin/daily-reports?offset=${offset}`);
  return header('Daily reconciliation','Internal ledger snapshots taken on the first successful operations run of each UTC day.',
   '<a class="button secondary" href="/api/admin/daily-reports?format=csv&amp;offset='+offset+'">Export page CSV</a>')+
   card('Reconciliation history',rows.map(x=>detail(x.day_utc+' · '+asset(x)+' · '+(x.differences||BigInt(x.net)!==0n?'Investigate':'Balanced'),
    row('Captured',date(x.captured_at))+row('Member balances',value(x,x.member_total))+row('Fee balances',value(x,x.fee_total))+
    row('Ledger net',x.net+' atomic units')+row('Mismatched accounts',x.differences+' · '+x.postings+' cumulative postings'))).join('')||'No automated snapshots yet.')+pager(rows,100);
 }
 async function preferences(){
  const [d,p]=await Promise.all([api('/layout'),api('/push')]);
  return header('Dashboard settings','Choose which widgets appear and set their display order.',link('dashboard','Overview'))+
   columns(card('Dashboard widgets',form('extra-layout',d.widgets.map((w,i)=>pair(checkbox(w.label,'show-'+w.code,w.active),
    input('Position','rank-'+w.code,'number',i+1,'required min="1" max="99"'))).join('')+btn('Save dashboard'))),
    card('Install app',promptEvent?form('extra-install',btn('Install app')):info('Use Install app or Add to Home Screen from the browser menu when available. This app needs an internet connection.'))+
    card('Push notifications',(!p.key?info('Push delivery has not been configured.'):!('PushManager' in window&&'serviceWorker' in navigator)?info('Push is unavailable in this browser.'):form('extra-subscribe',hidden('publicKey',p.key)+btn('Enable on this device')))+
     p.devices.map((x:ApiRecord)=>row('Enabled '+date(x.created_at),'Last delivery '+date(x.last_sent),form('extra-remove',id(x)+btn('Remove','secondary')))).join(''),
     'Alerts show a generic update only. Remove your device before signing out of a shared computer.'));
 }
 async function submit(action:string,d:Fields,f:HTMLFormElement){
  const key=action.slice(6),proof={password:d.password,code:d.code};
  const post=(path:string,data:unknown)=>api(path,'POST',data);
  const convert=()=>units(d.amount,Number((f.elements.namedItem('asset') as HTMLSelectElement).selectedOptions[0].dataset.scale));
  switch(key){
   case 'page':offset=Number(d.offset);return;
   case 'quantity':return post('/cart/'+d.id+'/quantity',{quantity:Number(d.quantity)});
   case 'checkout':{
    const r=await post('/cart/checkout',d);location.hash='invoices/'+r.id;return false;
   }
   case 'stage':return post('/store-orders/'+d.id,d);
   case 'invite':return post('/sharing',d);
   case 'respond':return post('/sharing/'+d.id,d);
   case 'review':return post('/admin/succession/'+d.id,d);
   case 'request':case 'proposal':return post('/'+key+'s',{...d,amount:convert()});
   case 'close':return post('/'+d.type+'s/'+d.id+'/close',{});
   case 'pay':return confirm(d.summary+' · '+(d.from?(f.elements.namedItem('from') as HTMLSelectElement).selectedOptions[0].text:'Shared account')+' · Pay now?')?
    post('/'+d.type+'s/'+d.id+'/pay',{...proof,key:d.key,fee:d.fee,from:d.from}):false;
   case 'find':{
    const params={...d};
    for(const field of ['kind','asset','direction'])if(params[field]==='all')delete params[field];
    if(params.minimum||params.maximum){
     const a=(await api('/finance')).assets.find(x=>x.id===params.asset);
     if(!a)throw Error('Choose a currency for amounts');
     for(const field of ['minimum','maximum'])if(params[field])params[field]=units(params[field],a.scale);
    }
    filters=d;query=new URLSearchParams(params).toString();offset=0;return;
   }
   case 'reset':reset();return;
   case 'layout':return post('/layout',{widgets:Object.keys(d).filter(x=>x.startsWith('show-')).map(x=>x.slice(5)).sort((a,b)=>Number(d['rank-'+a])-Number(d['rank-'+b]))});
   case 'install':if(promptEvent){await promptEvent.prompt();promptEvent=undefined;}return;
   case 'subscribe':{
    if(await Notification.requestPermission()!=='granted')throw Error('Push permission was not granted');
    const sw=await navigator.serviceWorker.ready;
    const sub=await sw.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:d.publicKey});
    return post('/push',{subscription:sub.toJSON()});
   }
   case 'remove':return post('/push/'+d.id+'/remove',{});
   default:throw Error('Unknown action');
  }
 }
 function reset(){offset=0;filters={};query='';}
 return {pages:{cart,'store-orders':orders,transactions,requests,sharing,succession,daily,preferences},submit,reset};
}
