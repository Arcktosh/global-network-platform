import type {ApiRecord,UI,Fields} from './contracts.js';
export function business({api,e,card,metric,header,row,chip,input,form,hidden,option,select,btn,textArea,securityFields,money,units,date,can,loadBrand}: Pick<UI,'api'|'e'|'card'|'metric'|'header'|'row'|'chip'|'input'|'form'|'hidden'|'option'|'select'|'btn'|'textArea'|'securityFields'|'money'|'units'|'date'|'can'|'loadBrand'>){
 const options=(items:unknown[][])=>items.map(([id,name])=>option(id,name)).join('');
 const currency=(a:ApiRecord)=>a.symbol+' · '+a.network;
 const display=(a:ApiRecord,n:string)=>money(n||'0',a.scale)+' '+a.symbol;
 const assets=(items:ApiRecord[],name='asset')=>select(name==='quote'?'Quote currency':'Asset',name,items.map(a=>'<option value="'+e(a.id)+'" data-scale="'+a.scale+'" data-fee="'+e(a.transfer_fee||'0')+'">'+e(currency(a))+'</option>').join(''));
 const split=(left:string,right:string)=>'<div class="grid settings-grid"><div class="stack">'+left+'</div><div class="stack">'+right+'</div></div>';
 const expand=(title:string,body:string)=>'<details class="doc"><summary>'+e(title)+'</summary>'+body+'</details>';
 const msg=(s:string)=>'<p class="notice">'+e(s)+'</p>';
 const link=(id:string,label:string)=>'<a class="button secondary" href="#'+id+'">'+e(label)+'</a>';
 const secured=(action:string,fields:string,label:string)=>form('biz-'+action,fields+securityFields()+btn(label));
 const field=(label:string,name:string,max=80)=>input(label,name,'text','','required maxlength="'+max+'"');
 const num=(label:string,name:string,min:number,max:number,value:unknown)=>input(label,name,'number',value,'required min="'+min+'" max="'+max+'"');
 let offset=0,search='',days=30;
 const pager=(rows:ApiRecord[],size:number)=>'<div class="actions">'+(offset?form('biz-page',hidden('offset',offset-size)+btn('Previous','secondary')):'')+(rows.length===size?form('biz-page',hidden('offset',offset+size)+btn('Next','secondary')):'')+'</div>';
 async function portfolio(){
  const {assets:all,rates,mode}=await api('/portfolio');
  const list=all.map(a=>{
   const conversions=rates.filter(r=>r.base_id===a.id).map(r=>{
    const q=all.find(x=>x.id===r.quote_id);if(!q)return '';
    const converted=BigInt(a.total)*BigInt(r.rate.replace('.',''))*10n**BigInt(q.scale)/10n**BigInt(18+a.scale);
    return row('≈ '+display(q,converted.toString()),'1 '+a.symbol+' = '+r.rate.replace(/0+$/,'').replace(/\.$/,'')+' '+currency(q)+' · '+r.source+' · Expires '+date(r.expires_at));
   }).join('');
   return card(currency(a),'<div class="metric">'+e(display(a,a.total))+'</div>'+conversions,'Includes vault, payment, reserved and named balances.');
  }).join('');
  return header('Portfolio','Reference rates are for estimates only. Each balance stays on its own network.',link('payments','Payment accounts'))+
   (mode==='normal'?'':msg(mode==='frozen'?'Outgoing funds are frozen. Contact support.':'Only movements between your own accounts are allowed.'))+
   '<div class="grid">'+(list||card('Currencies','No active assets yet.'))+'</div>';
 }
 async function store(){
  const [p,list,v,f]=await Promise.all([api('/payments'),api(`/store?offset=${offset+'&q='+encodeURIComponent(search)}`),api('/vendor'),api('/finance')]);
  const active=f.assets.filter(a=>a.active);
  const editor=v.vendor?.state==='approved'&&active.length?expand('Publish a listing',secured('list',field('Product or service','title',90)+textArea('Description','description','',500)+assets(active)+field('Unit price','price',58)+'<label class="check"><input type="checkbox" name="subscription"> Offer monthly subscription</label>','Publish listing')):'';
  function subscription(x:ApiRecord){
   const a=f.assets.find(a=>a.id===x.asset_id),payee=p.people.find(y=>y.id===x.connection);
   if(!x.subscription||!p.enabled||p.restriction||!a?.policy_enabled||!payee)return '';
   const sources=[['payment','Main payment account'],...p.named.map(n=>[n.id,n.label])].filter(([id])=>!payee.source_account||payee.source_account===id);
   const summary=x.business_name+' · '+x.title+' · Monthly debit '+display(a,String(BigInt(x.price)+BigInt(a.transfer_fee)))+' · '+a.network+' including non-refundable fee '+money(a.transfer_fee,a.scale);
   return expand('Subscribe monthly',secured('subscription',msg(summary)+hidden('summary',summary)+hidden('listing',x.id)+hidden('key',crypto.randomUUID())+
    hidden('asset',a.id)+hidden('cap',x.price)+hidden('fee',a.transfer_fee)+hidden('beneficiary',x.connection)+select('From','from',options(sources))+
    input('First payment (UTC)','start','datetime-local')+num('Monthly payments','runs',2,36,3),'Review subscription'));
  }
  const cards=list.map(x=>card(x.title,row(x.business_name,x.member_no,chip(x.network))+'<p>'+e(x.description)+'</p><strong>'+e(display(x,x.price))+'</strong>'+
   (x.mine?expand('Manage listing',secured('retire',hidden('id',x.id),'Retire listing')):!x.connection?link('beneficiaries','Connect to vendor'):
    form('biz-order',hidden('id',x.id)+hidden('key',crypto.randomUUID())+num('Quantity','quantity',1,1000,1)+btn('Create invoice'))+
    form('biz-add',hidden('id',x.id)+btn('Add to cart','secondary'))+subscription(x)))).join('');
  return header('Vendor stores','Search by vendor, member number or product. Orders create a 24-hour invoice for separate payment.',link('cart','Shopping cart')+link('store-orders','Store orders'))+
   '<div class="stack">'+card('Catalogue',form('biz-search',input('Search stores','q','search',search,'maxlength="80"')+btn('Search'))+editor)+
   '<div class="grid">'+(cards||msg('No listings on this page.'))+'</div>'+pager(list,40)+'</div>';
 }
 async function payroll(){
  const [p,f,history]=await Promise.all([api('/payments'),api('/finance'),api(`/payroll?offset=${offset}`)]);
  const people=p.people.filter(x=>x.outgoing&&x.state==='confirmed'&&(!x.business_name||x.vendor_state==='approved'));
  const active=f.assets.filter(a=>a.active&&a.policy_enabled);
  const fields=people.map(x=>'<label>'+e((x.business_name||x.label)+' · '+x.member_no+(x.source_account?' · '+p.named.find(n=>n.id===x.source_account)?.label:''))+
    '<input inputmode="decimal" maxlength="58" name="recipient-'+e(x.id)+'" data-number="'+e(x.member_no)+'" placeholder="Leave blank to skip"></label>').join('');
  const create=p.enabled&&!p.restriction&&active.length&&people.length?secured('batch',hidden('key',crypto.randomUUID())+field('Unique batch reference','label')+
   assets(active)+select('From','from',options([['payment','Main payment account'],...p.named.map(n=>[n.id,n.label])]))+fields,'Review batch'):
   msg('Requires enabled payments, confirmed beneficiaries, current verification, agreements and MFA.');
  return header('Bulk payments','Pay up to 25 confirmed recipients per batch. If any payment fails, none are posted.')+
   split(card('New payroll batch',create,'Enter amounts only for recipients you want to pay.'),card('Batch receipts',history.map(b=>expand(b.label+' · '+display(b,b.total),
    row(date(b.created_at),b.network+' · Fees '+display(b,b.fees))+b.entries.map((i:ApiRecord)=>row(i.member+' · '+display(b,i.amount),i.receipt)).join(''))).join('')||'No batches yet.')+pager(history,25));
 }
 async function analytics(){
  const d=await api('/admin/analytics?days='+days);
  return header('Financial analytics','Gross internal activity by asset. Payroll and invoice payments are included in volume.')+
   '<div class="stack">'+card('Reporting period',form('biz-days',num('Rolling days','days',1,366,days)+btn('Apply dates')))+
   (d.amounts.map((a:ApiRecord)=>{
    const trend=d.trend.filter((x:ApiRecord)=>x.asset_id===a.id);
    const peak=trend.reduce((n:number,r:ApiRecord)=>BigInt(r.volume)>n?BigInt(r.volume):n,1n);
    return card(currency(a),'<div class="grid four">'+metric('Transfer volume',display(a,a.volume),(a.n||0)+' payments','↗')+
     metric('Fee revenue',display(a,a.fees),'Gross fees','◇')+metric('Refunds',display(a,a.refunds),'Returned principal','↩')+
     metric('Member balances',display(a,a.liabilities),'Current total','▣')+'</div>'+
     row('Payroll · '+display(a,a.payroll),'Invoiced · '+display(a,a.invoices)+' · '+(a.senders||0)+' senders')+
     trend.map((r:ApiRecord)=>'<div class="trend"><time>'+e(r.day)+'</time><progress aria-label="Daily volume" max="10000" value="'+String(BigInt(r.volume)*10000n/peak)+'"></progress><span>'+e(display(a,r.volume))+'</span></div>').join(''));
   }).join('')||msg('No assets configured.'))+'</div>';
 }
 async function markets(){
  const {assets:all,quotes}=await api('/admin/markets'),active=all.filter(a=>a.active);
  const title=(id:string)=>currency(all.find(x=>x.id===id)!);
  return header('Currencies and rates','Register network-specific currencies. Approve financial limits separately before use.',link('governance','Financial governance'))+
   split(card('New currency',secured('asset',field('Symbol','symbol',12)+field('Network','network',40)+num('Decimal places','scale',0,18,2)+num('Required confirmations','confirmations',1,100000,1),'Register currency'))+
    card('Currencies',all.map(x=>row(currency(x),x.scale+' decimal places',chip(x.active?'active':'inactive'))).join('')||'None registered.'),
    card('Reference rate',active.length>=2?secured('rate',assets(active,'base')+assets(active,'quote')+field('Quote units per base unit','rate',39)+field('Source','source',120)+num('Valid for (hours)','hours',1,168,24),'Publish rate'):'Register two currencies first.','For display only. Publishing replaces the previous rate for this direction.')+
    card('Rate history',quotes.map(q=>row(title(q.base_id)+' → '+title(q.quote_id),q.rate+' · '+q.source+' · Expires '+date(q.expires_at))).join('')||'No rates yet.'));
 }
 async function holds(){
  const rows=await api(`/admin/holds?offset=${offset}`);
  return header('Spending restrictions','Members retain sign-in access. A different administrator must release each restriction.')+
   split(card('Restrict spending',secured('hold',field('Member number','number',16)+select('Restriction','mode',options([['own_only','Own accounts only'],['frozen','Freeze all outgoing funds']]))+textArea('Reason','reason','',500),'Apply restriction')),
    card('Restriction history',rows.map(x=>expand(x.name+' · '+x.member_no+' · '+(x.released_at?'Released':x.mode),row(x.reason,date(x.created_at))+
     (x.released_at?row(x.release_note,date(x.released_at)):secured('release',hidden('id',x.id)+textArea('Release reason','reason','',500),'Release restriction')))).join('')||'No restrictions.')+pager(rows,50));
 }
 async function identity(){
  const {organizations,templates}=await api('/admin/identity');
  const org=secured('org',field('Display name','name',60)+field('Legal name','legal',150)+field('Workspace label','label',60)+input('Support email','contact','email')+
   select('Theme','theme',options([['ocean','Ocean'],['forest','Forest'],['plum','Plum']])),'Save organization');
  return header('Organizations and notices','One active identity per deployment. Switching profiles preserves all members, balances and the shared logo.',link('branding','Branding'))+
   split(card('Organizations',organizations.map((o:ApiRecord)=>row(o.display_name,o.legal_name+' · '+o.contact+' · '+o.theme,o.selected?chip('active'):expand('Activate',secured('activate',hidden('id',o.id),'Activate profile')))).join('')+expand('Create profile',org)),
    card('Notification templates',templates.map((t:ApiRecord)=>expand(t.label,secured('template',hidden('kind',t.code)+
     input('Email subject','subject','text',t.subject||'{brand} update','required maxlength="100"')+textArea('Email message','body',t.body||'A new {kind} update is available.',600)+
     input('In-app introduction','intro','text',t.in_app||'{brand} notice','required maxlength="160"'),'Save template'))).join(''),
     'Use {brand} and {kind}. The original alert stays visible. Sign-in links and security messages remain system controlled.'));
 }
 async function roles(){
  const {roles}=await api('/admin/staff'),choices=options(roles.filter(r=>r.assignable&&r.active).map(r=>[r.id,r.label]));
  return header('Role hierarchy','Combine existing assignable roles. Staff assignment requires a second administrator.',link('staff','Staff access'))+
   split(card('Combine roles',secured('role',field('Role name','label',60)+select('First parent','first',choices)+select('Second parent','second',choices),'Create role')),
    card('Effective permissions',roles.map(r=>expand(r.label,msg(r.parents.join(' + ')||'Base role')+r.permissions.map((x:ApiRecord)=>'<p>'+e(x)+'</p>').join(''))).join('')));
 }
 const paths:Record<string,string>={asset:'assets',rate:'rates',hold:'holds',release:'holds/release',role:'roles',org:'organizations',activate:'organizations/activate',template:'templates'};
 async function submit(action:string,d:Fields,f:HTMLFormElement){
  const post=(path:string,body:unknown)=>api(path,'POST',body);
  const selected=(name:string)=>(f.elements.namedItem(name) as HTMLSelectElement).selectedOptions[0];
  const proof={code:d.code,password:d.password};
  const key=action.slice(4);
  if(paths[key]){
   const body:Record<string,string|number>={...d};
   for(const name of ['scale','confirmations','hours'])if(name in d)body[name]=Number(d[name]);
   await post('/admin/'+paths[key],body);
   if(key==='activate')await loadBrand();
   return;
  }
  switch(key){
   case 'page':offset=Number(d.offset);return;
   case 'days':days=Number(d.days);return;
   case 'search':search=d.q;offset=0;return;
   case 'list':return post('/store',{...d,subscription:!!d.subscription,price:units(d.price,Number(selected('asset').dataset.scale))});
   case 'retire':return post('/store/'+d.id+'/retire',proof);
   case 'add':await post('/cart/'+d.id+'/quantity',{quantity:1});location.hash='cart';return false;
   case 'subscription':{
    if(!confirm(d.summary+' · '+d.runs+' payments from '+selected('from').text+' starting '+d.start+' UTC. Authorize automatic payments?'))return false;
    return post('/plans',{...d,cadence:'monthly',to:'payment',runs:Number(d.runs),start:new Date(d.start+'Z').toISOString()});
   }
   case 'order':{
    const result=await post('/store/'+d.id+'/order',{key:d.key,quantity:Number(d.quantity)});
    location.hash='invoices/'+result.id;return false;
   }
   case 'batch':{
    const a=selected('asset'),scale=Number(a.dataset.scale),fee=a.dataset.fee!;
    const entries=[],lines=[];let total=0n;
    for(const [name,value] of Object.entries(d)){
     if(!name.startsWith('recipient-')||!value.trim())continue;
     const amount=units(value.trim(),scale);
     entries.push({id:name.slice(10),amount});total+=BigInt(amount);
     lines.push((f.elements.namedItem(name) as HTMLInputElement).dataset.number+' · '+money(amount,scale));
    }
    if(!entries.length||entries.length>25)throw Error('Enter 1 to 25 amounts');
    const fees=BigInt(entries.length)*BigInt(fee);
    if(!confirm([d.label+' · '+a.text,'From '+selected('from').text,...lines,'Non-refundable fees '+money(String(fees),scale),'Total debit '+money(String(total+fees),scale),'Authorize these payments now?'].join('\n')))return false;
    return post('/payroll',{...proof,from:d.from,asset:d.asset,key:d.key,label:d.label,entries,fee});
   }
   default:throw Error('Unknown action');
  }
 }
 return {submit,pages:{portfolio,store,payroll,analytics,markets,holds,identity,roles},reset(){offset=0;search='';}};
}
