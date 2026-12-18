// Synthetic WebAuthn authenticator for integration tests. Generates an ephemeral ES256 key.
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {isoCBOR} from '@simplewebauthn/server/helpers';
const hash=(d:string|Buffer)=>createHash('sha256').update(d).digest();
const b64=(b:Uint8Array)=>Buffer.from(b).toString('base64url');
export function authenticator(rp='test.example',origin='https://test.example'){
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const jwk=publicKey.export({format:'jwk'}),id=randomBytes(32);
 const cose=isoCBOR.encode(new Map<number,number|Buffer>([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x!,'base64url')],[-3,Buffer.from(jwk.y!,'base64url')]]));
 const client=(type:string,challenge:string,at=origin)=>Buffer.from(JSON.stringify({type,challenge,origin:at,crossOrigin:false}));
 const base=(flags:number,count:number)=>{const c=Buffer.alloc(4);c.writeUInt32BE(count);return Buffer.concat([hash(rp),Buffer.from([flags]),c]);};
 return {
  registration(options:{challenge:string},at=origin){
   const len=Buffer.alloc(2);len.writeUInt16BE(id.length);
   const authData=Buffer.concat([base(0x45,0),Buffer.alloc(16),len,id,Buffer.from(cose)]);
   const att=isoCBOR.encode(new Map<string,string|Map<string,string>|Buffer>([['fmt','none'],['attStmt',new Map()],['authData',authData]]));
   return {id:b64(id),rawId:b64(id),type:'public-key',clientExtensionResults:{},response:{clientDataJSON:b64(client('webauthn.create',options.challenge,at)),attestationObject:b64(att),transports:['internal']}};
  },
  authentication(options:{challenge:string},user:string, counter=1,flags=0x05,at=origin){
   const data=base(flags,counter),cd=client('webauthn.get',options.challenge,at),signature=sign('sha256',Buffer.concat([data,hash(cd)]),privateKey);
   return {id:b64(id),rawId:b64(id),type:'public-key',clientExtensionResults:{},response:{clientDataJSON:b64(cd),authenticatorData:b64(data),signature:b64(signature),userHandle:b64(Buffer.from(user))}};
  }
 };
}
