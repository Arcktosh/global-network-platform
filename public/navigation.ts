// Groups only arrange links that the signed-in user's permission filter has kept.
const member=[
 ['Money','wallet','funds payments portfolio plans beneficiaries sharing requests'],
 ['Records','chart','transactions history statement'],
 ['Shopping','bag','store cart store-orders invoices purchases sandbox'],
 ['Business','building','vendor payroll'],
 ['Membership','person','documents agreements privacy'],
 ['Communications','mail','messages alerts news'],
 ['Settings','gear','profile preferences']
];
const staff=[
 ['Member services','person','tickets members compliance vendors succession'],
 ['Payments','wallet','freezes holds payment-review finance-admin governance'],
 ['Reports','chart','analytics reports daily reconciliation exceptions'],
 ['Communications','mail','messages alerts news announcements delivery'],
 ['Access and oversight','shield','staff roles access-reviews assurance incidents audit privacy-admin operations'],
 ['Settings','gear','profile setup configuration markets identity branding sandbox-admin']
];
import type {NavItem,Viewer,UI} from './contracts.js';
type Group = [string,string,NavItem[]];
const paths:Record<string,string>={
 wallet:'M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-5v3h5',
 chart:'M4 4v16h16M8 15v-4m5 4V6m5 9V9',
 bag:'M4 8h16l1 13H3L4 8Zm4 2V7a4 4 0 0 1 8 0v3',
 building:'M3 21h18M5 21V3h10v18m0-12h4v12M9 7h2m-2 4h2m-2 4h2',
 person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
 mail:'M3 5h18v14H3zM3 6l9 7 9-7',
 gear:'M3 7h11m4 0h3M3 17h4m4 0h10M14 5h4v4h-4zM7 15h4v4H7z',
 shield:'M12 3 4 6v6q0 5 8 9 8-4 8-9V6zM9 12l2 2 4-4',
 home:'M3 11l9-8 9 8v10h-7v-7h-4v7H3z',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
 arrow:'m9 6 6 6-6 6',close:'m6 6 12 12M6 18 18 6',
 bell:'M5 10a7 7 0 0 1 14 0v5l2 3H3l2-3zM10 21h4'
};
export const icon=(name:string)=>'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
export function groups(nav:NavItem[],role:Viewer['role']):Group[]{
 const links=new Map(nav.map(n=>[n[0],n]));
 return (role==='admin'?staff:member).map<Group>(([label,symbol,keys])=>[label,symbol,keys.split(' ').map(k=>links.get(k)).filter(n=>n!==undefined)]).filter(g=>g[2].length);
}
export function navigation(nav:NavItem[],role:Viewer['role'],view:string,t:UI['t'],e:UI['e']){
 const label=(s:string)=>e(t(s));
 const link=([id,,text]:NavItem,symbol?:string)=>'<a class="nav-item'+(id===view?' active" aria-current="page"':'"')+' href="#'+id+'">'+(symbol?icon(symbol):'')+label(text)+'</a>';
 const quick=nav.filter(n=>['dashboard','protection'].includes(n[0])).map(n=>link(n,n[0]==='dashboard'?'home':'shield')).join('');
 const sections=groups(nav,role).map(([name,symbol,links])=>{
  const selected=links.some(n=>n[0]===view);
  return '<details class="nav-group" '+(selected?'open':'')+'><summary>'+icon(symbol)+label(name)+icon('arrow')+'</summary>'+
   links.map(n=>link(n)).join('')+'</details>';
 }).join('');
 return '<div class="nav-tools"><label>'+icon('search')+'<input id="find-page" type="search" autocomplete="off" placeholder="'+label('Find a page')+'" aria-label="'+label('Find a page')+'"></label>'+
  '<button type="button" class="close-nav" aria-label="'+label('Close navigation')+'">'+icon('close')+'</button></div>'+
  '<nav aria-label="'+label(role==='admin'?'Back office':'Workspace')+'">'+quick+sections+
  '<p class="no-links" role="status" hidden>'+label('No matching pages')+'</p></nav>';
}
const mobile=matchMedia('(max-width:760px)');
export function setupNavigation(root:HTMLElement){
 const toggle=root.querySelector<HTMLButtonElement>('.menu-toggle')!,side=root.querySelector<HTMLElement>('.sidebar')!,drawer=root.querySelector<HTMLDialogElement>('.drawer')!;
 const input=side.querySelector<HTMLInputElement>('#find-page')!,groups=[...side.querySelectorAll('details')];
 const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
 const links=[...side.querySelectorAll<HTMLAnchorElement>('a.nav-item')];
 let expanded:HTMLDetailsElement[]|undefined;
 function filter(){
  const term=normalize(input.value.trim());
  if(term&&!expanded)expanded=groups.filter(group=>group.open);
  for(const a of links)a.hidden=!!term&&!normalize(a.textContent??'').includes(term);
  for(const group of groups){
   group.hidden=!group.querySelector('a:not([hidden])');
   if(term)group.open=!group.hidden;
   else if(expanded)group.open=expanded.includes(group);
  }
  if(!term)expanded=undefined;
  side.querySelector<HTMLElement>('.no-links')!.hidden=links.some(a=>!a.hidden);
 }
 input.oninput=filter;
 input.onkeydown=ev=>{
  if(ev.key==='Enter'&&input.value.trim()){ev.preventDefault();links.find(a=>!a.hidden)?.click();}
  if(ev.key==='Escape'&&input.value){ev.preventDefault();input.value='';filter();}
 };
 toggle.onclick=()=>{
  drawer.append(side);drawer.showModal();toggle.setAttribute('aria-expanded','true');
  side.querySelector<HTMLButtonElement>('button')!.focus();
 };
 drawer.onclose=()=>{
  root.querySelector('.shell')?.prepend(side);toggle.setAttribute('aria-expanded','false');
  input.value='';filter();toggle.focus({preventScroll:true});
 };
 drawer.onclick=ev=>{if(ev.target===drawer)drawer.close();};
 side.querySelector<HTMLButtonElement>('.close-nav')!.onclick=()=>drawer.close();
 side.querySelector<HTMLElement>('nav')!.onclick=ev=>{if((ev.target as Element).closest('a')&&drawer.open)drawer.close();};
 const active=side.querySelector<HTMLElement>('.active');
 if(active&&!mobile.matches){
  const nav=side.querySelector<HTMLElement>('nav')!;
  if(active.getBoundingClientRect().bottom>nav.getBoundingClientRect().bottom)nav.scrollTop=active.offsetTop-nav.offsetTop-45;
 }
}
mobile.addEventListener('change',()=>document.querySelector<HTMLDialogElement>('.drawer[open]')?.close());
document.addEventListener('keydown',ev=>{
 if((ev.metaKey||ev.ctrlKey)&&ev.key.toLowerCase()==='k'&&!document.querySelector('#dialog[open]')){
  const input=document.querySelector<HTMLInputElement>('#find-page')!;
  if(!input)return;
  ev.preventDefault();
  if(mobile.matches&&!document.querySelector<HTMLDialogElement>('.drawer[open]'))document.querySelector<HTMLButtonElement>('.menu-toggle')!.click();
  input.focus();input.select();
 }
});
