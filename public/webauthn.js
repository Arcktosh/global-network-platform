// Browser WebAuthn serialization: binary fields are base64url in server JSON.
function bytes(s){const b=atob(s.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0));}
function b64(b){return btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
export async function performRegistration(options){
 if(!window.PublicKeyCredential||!navigator.credentials)throw Error('This browser does not support passkeys');
 const publicKey={...options,challenge:bytes(options.challenge),user:{...options.user,id:bytes(options.user.id)},excludeCredentials:options.excludeCredentials?.map(k=>({...k,id:bytes(k.id)}))};
 const c=await navigator.credentials.create({publicKey});
 if(!c)throw Error('Passkey registration cancelled');
 if(typeof c.toJSON==='function')return c.toJSON();
 return {id:c.id,rawId:b64(c.rawId),type:c.type,response:{clientDataJSON:b64(c.response.clientDataJSON),attestationObject:b64(c.response.attestationObject),transports:c.response.getTransports?.()},clientExtensionResults:c.getClientExtensionResults(),authenticatorAttachment:c.authenticatorAttachment};
}
export async function performAuthentication(options){
 if(!window.PublicKeyCredential||!navigator.credentials)throw Error('This browser does not support passkeys');
 const c=await navigator.credentials.get({publicKey:{...options,challenge:bytes(options.challenge),allowCredentials:options.allowCredentials?.map(k=>({...k,id:bytes(k.id)}))}});
 if(!c)throw Error('Passkey authentication cancelled');
 if(typeof c.toJSON==='function')return c.toJSON();
 return {id:c.id,rawId:b64(c.rawId),type:c.type,response:{clientDataJSON:b64(c.response.clientDataJSON),authenticatorData:b64(c.response.authenticatorData),signature:b64(c.response.signature),userHandle:c.response.userHandle?b64(c.response.userHandle):null},clientExtensionResults:c.getClientExtensionResults(),authenticatorAttachment:c.authenticatorAttachment};
}
