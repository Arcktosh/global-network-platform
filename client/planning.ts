import type {ApiRecord,UI,Fields} from './contracts.js';
export function planning({api,e,card,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date}: Pick<UI,'api'|'e'|'card'|'header'|'row'|'chip'|'input'|'form'|'hidden'|'option'|'select'|'btn'|'textArea'|'securityFields'|'money'|'units'|'date'>){
 const choices=(list:unknown[][])=>list.map(([v,label])=>option(v,label)).join('');
 const split=(a:string,b:string)=>'<div class="grid settings-grid"><div class="stack">'+a+'</div><div class="stack">'+b+'</div></div>';
 const detail=(title:string,content:string,open=false)=>'<details class="doc" '+(open?'open':'')+'><summary>'+e(title)+'</summary>'+content+'</details>';
 const assetLabel=(a:ApiRecord)=>a.symbol+' · '+a.network;
 const amount=(x:ApiRecord,v=x.amount)=>money(v,x.scale)+' '+assetLabel(x);
 const assets=(list:ApiRecord[])=>select('Asset','asset',list.map(a=>'<option data-fee="'+e(a.transfer_fee)+'" data-scale="'+a.scale+'" value="'+e(a.id)+'">'+e(assetLabel(a))+'</option>').join(''));
 const own=(p:ApiRecord)=>[['payment','Main payment account'],...p.named.map((n:ApiRecord)=>[n.id,n.label])];
 const capInput=(title:string,key:string)=>input(title,key,'text','','inputmode="decimal"');
 const planKey=()=>hidden('key',crypto.randomUUID());
 const link=(to:string,label:string)=>'<a class="button secondary" href="#'+to+'">'+e(label)+'</a>';
 async function plans(){
  const [data,p,f]=await Promise.all([api('/plans'),api('/payments'),api('/finance')]);
  const active=f.assets.filter(a=>a.active),enabled=active.filter(a=>a.policy_enabled);
  const accounts=[...own(p),['vault','Vault']];
  const destinations=[...accounts,...p.people.filter(x=>!p.restriction&&x.outgoing&&x.state==='confirmed'&&(!x.business_name||x.vendor_state==='approved'))
   .map(x=>['pay:'+x.id,(x.business_name||x.label)+' · '+x.member_no+(x.source_account?' · '+p.named.find(n=>n.id===x.source_account)?.label:'')])];
  const rules=data.controls.map(c=>{
   const a=f.assets.find(x=>x.id===c.asset_id);
   if(!a)return '';
   const percent=c.target?Number(BigInt(c.balance)*10000n/BigInt(c.target))/100:0;
   return '<article class="pocket">'+row(c.label,amount(a,c.balance)+(c.target?' of '+money(c.target,a.scale):''),c.target?chip(Math.min(percent,100)+'%'):'')+
    (c.target?'<progress aria-label="Savings progress" value="'+Math.min(percent,100)+'" max="100"></progress>':'')+
    (c.single_max?'<p>Per payment '+e(money(c.single_max,a.scale))+' · 24 hours '+e(money(c.daily_max,a.scale))+'</p>':'')+'</article>';
  }).join('');
  const controls=detail('Set a goal or spending limits',form('plan-controls',assets(active)+select('Account','account',choices(accounts))+
   capInput('Savings target','target')+capInput('Single payment limit','max')+capInput('Rolling 24-hour limit','daily')+
   '<p class="notice">Replaces settings for this account and asset. Leave a goal or both limits blank to clear them. Limits include purchases and refunds.</p>'+
   securityFields()+btn('Save controls')));
  const summary=data.plans.map(x=>detail((x.listing_title?x.listing_title+' · ':'')+x.source_name+' → '+x.destination_name+' · '+x.state,
    row((x.basis_points?x.basis_points/100+'% up to ':'')+amount(x,x.cap),x.cadence+' · Fee '+money(x.authorized_fee,x.scale)+' · '+x.completed+' of '+x.runs+(x.member_no?' · '+x.member_no:''),chip(x.state))+
    (x.posting?'<p>Latest receipt · '+e(x.posting)+'</p>':'')+(x.failure?'<p class="notice">'+e(x.failure)+'</p>':'')+
    (x.state==='active'?'<p>Next payment · '+e(date(x.next_at))+'</p>'+form('plan-cancel',hidden('id',x.id)+btn('Cancel plan','secondary')):''))).join('');
  const create=p.enabled&&enabled.length?form('plan-create',planKey()+assets(enabled)+select('From','from',choices(accounts))+
   select('Destination','destination',choices([['','Choose an account or beneficiary'],...destinations]))+
   input('Amount or allocation cap','cap','text','','required inputmode="decimal"')+
   input('Balance percentage (optional)','percent','number','','min="0.01" max="100" step="0.01"')+
   '<p class="notice">For your own accounts, optionally move a percentage of the available source balance up to the cap. Otherwise each payment uses the full amount.</p>'+
   select('Frequency','cadence',choices([['once','Once'],['daily','Daily'],['weekly','Weekly'],['monthly','Monthly']]))+
   input('First payment (UTC)','start','datetime-local')+input('Number of payments','runs','number','1','required min="1" max="366"')+
   securityFields()+btn('Review plan')):'<p>Scheduling requires active internal transfers, verification, MFA, current agreements and an enabled asset.</p>';
  return header('Payment plans','Manage recurring payments, percentage allocations and savings goals.',link('payments','Payment accounts'))+
   split(card('New payment plan',create,'Plans stop on a missed day or a blocked payment. Recurrences use UTC.')+
    card('Authorized plans',summary||'No plans yet.'),card('Savings and limits',rules+(active.length?controls:'No active assets.'))+
    card('Beneficiary waiting periods',data.policies.map(r=>{
     const a=active.find(x=>x.id===r.asset_id);
     return a?row(assetLabel(a),r.cooling_hours+' hours after confirmation'):'';
    }).join('')||'No enabled policies.'));
 }
 let offset=0;
 const pages=(more:boolean)=>'<div class="actions">'+(offset?form('plan-page',hidden('offset',offset-50)+btn('Previous','secondary')):'')+
  (more?form('plan-page',hidden('offset',offset+50)+btn('Next','secondary')):'')+'</div>';
 const selectedInvoice=()=>location.hash.match(/^#invoices\/([a-f0-9-]{36})$/)?.[1];
 async function invoices(){
  const selected=selectedInvoice();
  const [data,p,f,v]=await Promise.all([api('/billing?offset='+offset+(selected?'&invoice='+selected:'')),api('/payments'),api('/finance'),api('/vendor')]);
  const customers=p.people.filter(x=>!x.outgoing&&x.business_name&&x.state==='confirmed'&&x.vendor_state==='approved');
  const active=f.assets.filter(a=>a.active);
  const create=v.vendor?.state==='approved'?card('Issue invoice',customers.length&&active.length?form('plan-issue',
   select('Customer number','beneficiary',choices(customers.map(x=>[x.id,x.member_no])))+assets(active)+input('Amount','amount')+
   input('Description','description','text','','required maxlength="240"')+input('Valid for (days)','days','number','7','required min="1" max="90"')+securityFields()+btn('Send invoice')):
   'An active asset and confirmed vendor connection are required.'):'';
  const invoice=(x:ApiRecord)=>{
   const title=x.business_name+' · '+amount(x);
   const fee=f.assets.find(a=>a.id===x.asset_id)?.transfer_fee||'0';
   const eligible=own(p).filter(([id])=>!x.source_account||id===x.source_account);
   let body=row(x.description,x.id,chip(x.status))+'<p>'+e(x.outgoing?'Customer '+x.payer_number:'Vendor '+x.vendor_number)+' · Due '+e(date(x.expires_at))+'</p>';
   if(x.status==='open'&&x.vendor_state==='approved'){
    body+=x.outgoing?form('plan-withdraw',hidden('id',x.id)+btn('Cancel invoice','secondary')):
     p.enabled&&!p.restriction&&eligible.length?form('plan-pay',hidden('id',x.id)+hidden('fee',fee)+hidden('summary',title+' · '+x.vendor_number+' · Non-refundable fee '+money(fee,x.scale)+' · Total debit '+money(String(BigInt(x.amount)+BigInt(fee)),x.scale))+planKey()+select('Pay from','from',choices(eligible))+securityFields()+btn('Review payment')):'<p>Payment unavailable.</p>';
    body+='<img loading="lazy" class="invoice-qr" src="/api/billing/'+e(x.id)+'/qr" alt="Invoice QR code"><p>Scan to review this invoice. Only the designated payer can authorize payment.</p>';
   }
   if(x.posting)body+='<p>Receipt · '+e(x.posting)+'</p>';
   return detail(title+' · '+x.status,body,selected===x.id);
  };
  const list=(out:boolean)=>data.invoices.filter((x:ApiRecord)=>x.outgoing===out).map(invoice).join('')||'No invoices on this page.';
  const missing=selected&&!data.invoices.some((x:ApiRecord)=>x.id===selected);
  return header('Invoices','Review payment requests or share an invoice QR code.',link('history','Payment history'))+
   (missing?'<p class="notice">This invoice is unavailable for your account.</p>':'')+
   split(card('Received invoices',list(false)),create+card('Sent invoices',list(true)))+pages(data.invoices.length===50);
 }
 async function history(){
  const {entries}=await api('/billing?offset='+offset);
  const items=entries.map((x:ApiRecord)=>{
   const title=(x.outgoing?'To ':'From ')+x.other+' · '+amount(x);
   const status=x.refund?'refunded':x.decision?'reviewed':x.reason?'disputed':'paid';
   return detail(title+' · '+status,row(date(x.created_at),x.id,chip(status))+
    (x.reason?row('Dispute',x.reason):'')+(x.decision?row('Staff response',x.decision):'')+
    (x.refund?row('Refund receipt',x.refund):x.outgoing?
     (x.reason?'':form('plan-dispute',hidden('id',x.id)+textArea('Reason shared with recipient and staff','reason','',500)+btn('Open dispute'))):
     form('plan-refund',hidden('id',x.id)+hidden('summary',title)+planKey()+securityFields()+btn('Review full refund'))));
  }).join('');
  return header('Payment history','Open a dispute or return an incoming payment in full.',link('invoices','Invoices'))+
   card('Member and vendor payments',items||'No payments on this page.','Refunds return to the original payer’s main account. A dispute does not reverse a payment.')+pages(entries.length===50);
 }
 async function review(){
  const rows=await api('/admin/payment-review?offset='+offset);
  const action=(x:ApiRecord,type:string)=>form('plan-review',hidden('id',x.id)+hidden('type',type)+
   textArea(type==='signal'?'Internal assessment':'Decision shared with both parties','note','',500)+securityFields()+
   btn(type==='signal'?'Acknowledge signal':'Close dispute'));
  return header('Payment review','Disputes and rule-based risk signals. Staff decisions do not move funds.')+
   card('Review queue',rows.map((x:ApiRecord)=>detail(amount(x)+' · '+(x.reason&&!x.decision&&!x.refund?'Open dispute · ':'')+(x.score?'Risk '+x.score+'/100':'Payment')+
    (x.note?' · Assessed':''),row(x.sender+' → '+x.recipient,date(x.created_at)+' · '+x.kind+' · '+x.id)+
    (x.reason?row('Dispute',x.reason)+(x.decision?row('Decision',x.decision):x.refund?row('Refund',x.refund):action(x,'case')):'')+
    (x.score?row('Signals',x.factors.join(' · '))+(x.note?row('Assessment',x.note):action(x,'signal')):''))).join('')||'No cases on this page.',
    'Higher scores indicate more rule matches. They are not fraud probabilities.')+pages(rows.length===50);
 }
 async function submit(action:string,d:Fields,f:HTMLFormElement){
  const selected=(name:string)=>(f.elements.namedItem(name) as HTMLSelectElement).selectedOptions[0];
  const convert=(v:string)=>v?units(v,Number(selected('asset').dataset.scale)):null;
  const post=(path:string,data:unknown)=>api(path,'POST',data);
  const proof={password:d.password,code:d.code,key:d.key};
  switch(action){
   case 'plan-page':offset=Number(d.offset);return;
   case 'plan-controls':
    if(!confirm('Replace settings for '+selected('account').text+' · '+selected('asset').text+'? Blank values clear the corresponding controls.'))return false;
    return post('/plans/controls',{...d,target:convert(d.target),max:convert(d.max),daily:convert(d.daily)});
   case 'plan-create':{
    const pay=d.destination.startsWith('pay:');
    const start=new Date(d.start+'Z').toISOString();
    const fee=pay?selected('asset').dataset.fee!:'0';
    const cost=pay?' + non-refundable fee '+money(fee,Number(selected('asset').dataset.scale))+' per payment':'';
    const terms=(d.percent?d.percent+'% up to ':'')+d.cap+' '+selected('asset').text+' from '+selected('from').text+' to '+selected('destination').text;
    if(!confirm('Authorize '+terms+cost+' · '+d.cadence+' × '+d.runs+' starting '+start+'? Future runs debit automatically.'))return false;
    return post('/plans',{...proof,asset:d.asset,from:d.from,to:pay?'payment':d.destination,beneficiary:pay?d.destination.slice(4):null,
     fee,cap:convert(d.cap),basis_points:d.percent?Number(units(d.percent,2)):null,cadence:d.cadence,runs:Number(d.runs),start});
   }
   case 'plan-cancel':return confirm('Cancel all future payments in this plan?')?post('/plans/'+d.id+'/cancel',{}):false;
   case 'plan-issue':return post('/billing',{...d,amount:convert(d.amount),days:Number(d.days)});
   case 'plan-withdraw':return confirm('Cancel this invoice?')?post('/billing/'+d.id+'/cancel',{}):false;
   case 'plan-pay':return confirm('Pay '+d.summary+' from '+selected('from').text+' now?')?post('/billing/'+d.id+'/pay',{...proof,from:d.from,fee:d.fee}):false;
   case 'plan-refund':return confirm('Refund the original payer from your main payment account? '+d.summary)?post('/billing/'+d.id+'/refund',proof):false;
   case 'plan-dispute':return post('/billing/'+d.id+'/dispute',{reason:d.reason});
   case 'plan-review':return post('/admin/payment-review/'+d.id,d);
   default:throw Error('Unknown payment action');
  }
 }
 return {submit,pages:{plans,invoices,history,'payment-review':review},reset(){offset=0;},selectedInvoice};
}
