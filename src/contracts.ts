import type {Pool,PoolClient,QueryResultRow} from 'pg';
import type {Request} from 'express';

export type Database = Pick<Pool,'query'>;
export type Row = QueryResultRow;
export type Transaction<T> = (client:PoolClient)=>Promise<T>;
export interface Session {
 id:string;
 session_id:string;
 token_hash:string;
 csrf:string;
 member_no:string;
 spending_frozen:boolean;
 role:'admin'|'member';
 status:'pending'|'verified'|'suspended';
 name:string;
 email:string;
 email_verified:boolean;
 phone:string|null;
 country:string|null;
 locale:string;
 newsletter:boolean;
 staff_active:boolean;
 staff_role:string|null;
 permissions:string[];
 mfa_enabled:boolean;
 mfa_verified:boolean;
 mfa_method:'password'|'totp'|'passkey';
 mfa_recovery_required:boolean;
 passkey_enrolled:boolean;
 recovery_only:boolean;
}
// loadSession validates the cookie. Protected routes use auth, admin or permit before reading session fields.
declare global {
 namespace Express {
  interface Request {session:Session;rawGatewayBody?:Buffer}
 }
}
export interface SessionTokens {token:string;csrf:string}
// PostgreSQL numeric(38,0) values cross the driver boundary as strings, never JS floats.
export interface Posting {
 asset:string; debit:string; credit:string; amount:string; kind:string; reference:string;
 actor?:string|null; beneficiary?:string|null; refund?:string|null; fee?:string;
}
export interface RouteInput {
 id:string; asset:string; from:string; to:string; payee?:string|null; recipient?:string|null;
}
export interface PaymentRoute extends Pick<RouteInput,'id'|'asset'|'payee'|'recipient'> {
 debit:string; credit:string; kind:string; refund?:string|null;
}
export interface CommandOptions {internal?:boolean; recipient?:string|null; recipients?:string[]}
export type CommandHandler<T> = (db:PoolClient, member:string, key:string)=>Promise<T>;
export type StaffUpdate = (db:PoolClient, actor:string, body:Request['body'])=>Promise<Row|null|undefined>;
export interface OutgoingMail {
 recipient:string; kind:string; subject:string; body:string; user?:string|null;
 tokenId?:string|null; inviteId?:string|null; notificationKind?:string|null;
}
export interface MailTransport {
 sendMail(message:{from:string;to:string;subject:string;text:string;messageId:string}):Promise<unknown>;
}
