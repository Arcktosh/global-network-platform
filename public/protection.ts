import type {ApiRecord,UI,Fields,Responses} from './contracts.js';
const events:Record<string,string>={
 'auth.password':'Password accepted','auth.mfa':'Authenticator sign-in','auth.passkey_verified':'Passkey sign-in',
 'auth.mfa_enabled':'Authenticator enabled','auth.mfa_recovered':'Authenticator recovered','auth.mfa_recovery_started':'Recovery started',
 'auth.recovery_codes_rotated':'Recovery codes replaced','auth.sessions_revoked':'Sessions revoked',
 'account.password_changed':'Password changed','account.password_reset':'Password reset','account.email_verified':'Email verified',
 'auth.passkey_registered':'Passkey added','auth.passkey_removed':'Passkey removed','push.enabled':'Push enabled','push.disabled':'Push disabled',
 'protection.frozen':'Spending frozen','protection.requested':'Release requested','protection.withdrawn':'Release withdrawn'
};
export function protection({api,t,e,header,card,row,form,hidden,btn,securityFields,checkbox,date,me,refreshSession}: Pick<UI,'api'|'t'|'e'|'header'|'card'|'row'|'form'|'hidden'|'btn'|'securityFields'|'checkbox'|'date'|'me'|'refreshSession'>){
 let offset=0;
 const label=(s:string)=>e(t(s));
 const info=(s:string)=>'<p class="protection-copy">'+label(s)+'</p>';
 const profile=()=>'<a class="button secondary" href="#profile">'+label('Profile & security')+'</a>';
 function controls(f:Responses['/account/protection']['freeze']){
  if(!me().mfa_enabled)return card('Emergency freeze',info('Enable an authenticator before using financial services.')+profile());
  if(!f)return card('Emergency freeze',
   info('Block new transfers and purchases immediately. Incoming payments and previously reserved purchases are unaffected.')+
   info('Freezing stops all active plans and subscriptions, declines pending spending proposals on your accounts, signs out other sessions and removes all push devices.')+
   info('You will need your password, authenticator and staff approval to lift the freeze. Stopped plans will not restart.')+
   form('protect-freeze',checkbox('I understand that all active plans will stop.', 'stop_plans',false)+btn('Freeze spending','danger')));
  const detail=info('Frozen since')+'<strong>'+e(date(f.created_at))+'</strong>';
  if(f.request)return card('Awaiting staff review',detail+info('Your spending stays frozen until approval. This request expires on')+
   '<strong>'+e(date(f.expires_at))+'</strong>'+form('protect-withdraw',hidden('id',f.request)+btn('Withdraw request','secondary')));
  return card('Spending frozen',detail+info('Request an independent identity review. The request expires after 24 hours.')+
   form('protect-request',hidden('id',f.id)+securityFields()+btn('Request release')));
 }
 async function account(){
  const [{freeze,events:activity},sessions]=await Promise.all([api('/account/protection'),api('/account/sessions')]);
  if(me().role==='member')me().spending_frozen=!!freeze;
  const devices=sessions.map(s=>row(t(s.current?'Current session':'Other session'),s.user_agent+' · '+date(s.last_seen_at),
   s.current?'':form('revoke-session',hidden('id',s.id)+btn('Revoke','secondary')))).join('');
  return header('Account protection','Review sign-ins and protect your account.',profile())+
   '<div class="grid settings-grid"><div class="stack">'+(me().role==='member'?controls(freeze):'')+
   card('Active sessions',devices+(sessions.length>1?form('revoke-session',btn('Sign out other sessions','secondary')):''))+
   '</div>'+card('Security activity',activity.map(x=>row(t(events[x.action]||'Security activity'),date(x.created_at))).join(''),
    'Latest 30 events. A password check may still require a second factor.')+'</div>';
 }
 async function reviews(){
  const rows=await api(`/admin/freezes?offset=${offset}`);
  const page=(n:number,text:string)=>form('protect-page',hidden('offset',n)+btn(text,'secondary'));
  const decision=(r:ApiRecord,approve:boolean)=>form('protect-decide',hidden('id',r.request)+hidden('decision',approve?'approved':'denied')+
   (approve?checkbox('I verified the member independently.', 'identity_checked',false):'')+securityFields()+
   (approve?btn('Approve release'):btn('Deny release','danger')));
  return header('Member freezes','Only a member can request release. Check identity through an independent channel before approval.')+
   '<div class="stack">'+(rows.map(r=>card(r.name+' · '+r.member_no,row(t('Frozen since'),date(r.created_at))+
    (r.request?row(t('Review before'),date(r.expires_at))+'<div class="grid">'+decision(r,true)+decision(r,false)+'</div>':info('No active release request')))).join('')||
    card('No active freezes',''))+'<div class="actions">'+(offset?page(offset-40,'Previous'):'')+(rows.length===40?page(offset+40,'Next'):'')+'</div></div>';
 }
 async function submit(action:string,data:Fields){
  if(action==='protect-page'){offset=Number(data.offset);return;}
  if(action==='protect-freeze'){
   if(!data.stop_plans)throw Error(t('Confirm stopping all plans first.'));
   if(!confirm(t('Freeze spending and stop all active plans now?')))return false;
   await api('/account/freeze','POST',{stop_plans:true});
  }else if(action==='protect-request')await api('/account/freeze/'+data.id+'/request','POST',data);
  else if(action==='protect-withdraw')await api('/account/release/'+data.id+'/withdraw','POST',{});
  else if(action==='protect-decide'){
   if(data.decision==='approved'&&!data.identity_checked)throw Error(t('Confirm identity verification first.'));
   if(!confirm(t('Record this decision?')))return false;
   await api('/admin/release/'+data.id,'POST',{...data,identity_checked:!!data.identity_checked});
  }else throw Error('Unknown protection action');
  await refreshSession();
 }
 return {pages:{protection:account,freezes:reviews},submit,reset(){offset=0;}};
}
