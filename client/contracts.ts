// Shared wire shapes. PostgreSQL amounts are serialized as decimal strings.
import type {Session} from '../src/contracts.js';
export type Viewer = Omit<Session,'token_hash'> & {sandbox_enabled:boolean;passkeys_available:boolean};
export interface Asset {
 id:string; symbol:string; network:string; scale:number; active:boolean; policy_enabled:boolean;
 vault:string; payment:string; hold:string; address:string|null; transfer_fee:string;
}
export interface ProtectionStatus {
 freeze:{id:string;created_at:string;request:string|null;expires_at:string|null}|null;
 events:Array<{action:string;created_at:string}>;
}
export interface Finance {
 enabled:boolean; agreementsCurrent:boolean; gatewayConfigured:boolean; paused:boolean; assets:Asset[];
}
export interface LoginSession {
 id:string;created_at:string;last_seen_at:string;expires_at:string;user_agent:string;current:boolean
}
export type NavItem = [id:string,icon:string,label:string,permission?:string];
// Dynamic legacy endpoints and configurable forms can carry fields unknown at build time.
export interface ApiRecord { [field:string]:any }
export interface Responses {
 '/enrolment':import('./screens.js').Enrolment;
 '/admin/freezes':ApiRecord[];
 '/admin/reasons':ApiRecord[];
 '/cart':{rows:ApiRecord[];digest:string};
 '/billing':{invoices:ApiRecord[]};
 '/admin/staff':{roles:ApiRecord[];staff:ApiRecord[];changes:ApiRecord[];invitations:ApiRecord[]};
 '/admin/markets':{assets:ApiRecord[];quotes:ApiRecord[]};
 '/admin/finance':{assets:ApiRecord[];orders:ApiRecord[];gatewayConfigured:boolean;paused:boolean};
 '/session':{user:Viewer|null};
 '/finance':Finance;
 '/account/sessions':LoginSession[];
 '/account/protection':ProtectionStatus;
 '/payments':{enabled:boolean;restriction:string|null;balances:ApiRecord[];named:ApiRecord[];people:ApiRecord[];history:ApiRecord[];accepted:boolean};
 '/branding':{display_name:string;member_label:string;locales:ApiRecord[];has_logo:boolean;theme:string;default_locale:string;legal_name?:string};
 '/plans':{policies:ApiRecord[];controls:ApiRecord[];plans:ApiRecord[]};
 '/layout':{widgets:Array<{active:boolean;code:string;label:string}>};
 '/account/notifications':ApiRecord[];
 '/documents':ApiRecord[];
 '/documents/history':ApiRecord[];
 '/news':ApiRecord[];
 '/alerts':ApiRecord[];
 '/orders':ApiRecord[];
 '/products':ApiRecord[];
 '/threads':ApiRecord[];
 '/admin/overview':{tickets?:number;members?:number;conversations?:number;assessments?:number;releases?:number};
 '/admin/tickets':ApiRecord[];
 '/finance/history':ApiRecord[];
 '/admin/news':ApiRecord[];
 '/admin/audit':ApiRecord[];
 '/admin/member-report':ApiRecord[];
 '/store-orders':ApiRecord[];
 '/portfolio':{assets:ApiRecord[];rates:ApiRecord[];mode:string};
}
type ListEndpoint = '/admin/tickets'|'/admin/members'|'/store'|'/payroll'|'/admin/holds'|'/store-orders'|
 '/requests'|'/admin/succession'|'/admin/daily-reports'|'/admin/vendors'|'/admin/freezes'|'/admin/internal-report';
export type Reply<Path extends string> = Path extends keyof Responses ? Responses[Path] :
 Path extends `${ListEndpoint}?${string}` ? ApiRecord[] : ApiRecord;
export type Result<P extends string, M extends string> = M extends 'GET' ? Reply<P> :
 P extends '/account/passkeys/register/options' ? PublicKeyCredentialCreationOptionsJSON :
 P extends '/mfa/setup' | '/mfa/recovery/setup' ? {secret:string} :
 P extends '/mfa/enable' | '/mfa/recovery/finish' ? {recoveryCodes:string[]} :
 P extends '/mfa/passkey/options' ? PublicKeyCredentialRequestOptionsJSON :
 P extends `/account/freeze/${string}/request` ? {id:string;expires_at:string} : ApiRecord;
export type Fields = Record<string,string>;
export type Render = (value:unknown)=>string;
export interface UI {
 api:<P extends string, M extends string='GET'>(path:P,method?:M,body?:unknown)=>Promise<Result<P,M>>;
 t:(text:string)=>string;
 e:Render;
 card:(heading:string,body:string,sub?:string)=>string;
 header:(heading:string,desc:string,action?:string)=>string;
 metric:(label:string,value:unknown,detail:string,icon:string)=>string;
 row:(heading:unknown,desc:unknown,right?:string)=>string;
 chip:(status:string)=>string;
 input:(label:string,name:string,type?:string,value?:unknown,extra?:string)=>string;
 form:(action:string,content:string)=>string;
 hidden:(name:string,value:unknown)=>string;
 option:(value:unknown,label:unknown,selected?:boolean)=>string;
 select:(label:string,name:string,options:string)=>string;
 btn:(label:string,cls?:string)=>string;
 textArea:(label:string,name:string,value?:string,max?:number)=>string;
 securityFields:()=>string;
 can:(permission:string)=>boolean;
 money:(amount:string,scale:number)=>string;
 units:(amount:string,scale:number)=>string;
 date:(value:string|Date|null|undefined)=>string;
 checkbox:(label:string,name:string,checked?:boolean)=>string;
 me:()=>Viewer;
 loadBrand:()=>Promise<void>;
 refreshSession:()=>Promise<void>;
}
