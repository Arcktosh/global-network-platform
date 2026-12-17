import {randomBytes,createHash,createHmac,scrypt as rawScrypt,timingSafeEqual,createCipheriv,createDecipheriv} from 'node:crypto';
import {promisify} from 'node:util';
import {config} from './config.js';
const scrypt=promisify(rawScrypt);
export const randomToken=()=>randomBytes(32).toString('base64url');
export const hash=x=>createHash('sha256').update(x).digest('hex');
export const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};
export async function passwordHash(password){
 const salt=randomBytes(16).toString('hex');
 const h=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
 return salt+':'+h.toString('hex');
}
export async function passwordValid(password,encoded){
 if(typeof password!=='string'||password.length>128) return false;
 const [salt,expected]=encoded.split(':');
 const h=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
 return equal(h.toString('hex'),expected);
}
export const dummyPassword='00000000000000000000000000000000:'+ '0'.repeat(128);
export function seal(data,aad){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',config.key,iv);
 c.setAAD(Buffer.from(aad));const encrypted=Buffer.concat([c.update(data),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),encrypted]);
}
export function unseal(data,aad){
 const d=createDecipheriv('aes-256-gcm',config.key,data.subarray(0,12));
 d.setAAD(Buffer.from(aad));d.setAuthTag(data.subarray(12,28));return Buffer.concat([d.update(data.subarray(28)),d.final()]);
}
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes){
 let bits=0,v=0,out='';for(const b of bytes){v=(v<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(v>>>(bits-=5))&31]}}
 if(bits)out+=alphabet[(v<<(5-bits))&31];return out;
}
export const newMfa=()=>randomBytes(20);
export function totp(secret,counter){
 const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));
 const h=createHmac('sha1',secret).update(b).digest(),o=h.at(-1)&15;
 return String((h.readUInt32BE(o)&0x7fffffff)%1000000).padStart(6,'0');
}
export function checkTotp(secret,code,last=-1,now=Date.now()){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const t=Math.floor(now/30000);
 for(const c of [t,t-1,t+1])if(c>Number(last)&&equal(totp(secret,c),code))return c;
 return null;
}
export function httpError(status,message){return Object.assign(new Error(message),{status});}
export function requiredText(v,max=255,min=1){if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)throw httpError(400,'Invalid text value');return v.trim();}
export function uuid(v){if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw httpError(400,'Invalid identifier');return v.toLowerCase();}
export function positiveUnits(s){if(typeof s!=='string'||!(/^[1-9]\d{0,37}$/).test(s))throw httpError(400,'Amount must be a positive integer in smallest units');return s;}
export function gatewaySignature(secret,timestamp,method,path,body){return createHmac('sha256',secret).update(timestamp+'\n'+method+'\n'+path+'\n').update(body).digest('hex');}
