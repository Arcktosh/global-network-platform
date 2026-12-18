import type {Pool} from 'pg';
import type {ApiRecord,Result} from '../client/contracts.js';
export interface Authenticator {id:string; secret:Buffer; codes:string[]}
interface TestClient {
 call<P extends string,M extends string='GET'>(path:P,method?:M,body?:unknown,expected?:number,origin?:string):Promise<Result<P,M>>;
 mfaSetup(email:string,pw?:string):Promise<Authenticator>;
 cookie:string;
 csrf:string;
}
export interface Fixtures {
 pool:Pool;runtimePool:Pool;
 admin:TestClient;member:TestClient;approver:TestClient;payee:TestClient;other:TestClient;
 m:Authenticator;adminMfa:Authenticator;approverMfa:Authenticator;target:Authenticator;
 fresh:(who:Authenticator)=>Promise<{password:string;code:string}>;
 tokenFor:(email:string,kind:string)=>Promise<string>;
 base:string;password:string;number:string;
 asset:ApiRecord;pocket:ApiRecord;personal:ApiRecord;request:ApiRecord;
 requirements:ApiRecord[];assessment:ApiRecord;
 ac:Awaited<ReturnType<typeof import('../src/services/finance.js').accounts>>;
}
