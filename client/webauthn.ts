// Browser WebAuthn serialization: binary fields are base64url in server JSON.
function bytes(s:string){const b=atob(s.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0));}
function b64(b:ArrayBuffer){return btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
export async function performRegistration(options:PublicKeyCredentialCreationOptionsJSON){
 if(!window.PublicKeyCredential||!navigator.credentials)throw Error('This browser does not support passkeys');
 const publicKey={...options,challenge:bytes(options.challenge),user:{...options.user,id:bytes(options.user.id)},excludeCredentials:options.excludeCredentials?.map(k=>({...k,id:bytes(k.id)}))};
 const c=await navigator.credentials.create({publicKey:publicKey as PublicKeyCredentialCreationOptions});
 if(!(c instanceof PublicKeyCredential))throw Error('Passkey registration cancelled');
 if(typeof c.toJSON==='function')return c.toJSON();
 const response=c.response as AuthenticatorAttestationResponse;return {id:c.id,rawId:b64(c.rawId),type:c.type,response:{clientDataJSON:b64(response.clientDataJSON),attestationObject:b64(response.attestationObject),transports:response.getTransports?.()},clientExtensionResults:c.getClientExtensionResults(),authenticatorAttachment:c.authenticatorAttachment};
}
export async function performAuthentication(options:PublicKeyCredentialRequestOptionsJSON){
 if(!window.PublicKeyCredential||!navigator.credentials)throw Error('This browser does not support passkeys');
 const c=await navigator.credentials.get({publicKey:{...options,challenge:bytes(options.challenge),allowCredentials:options.allowCredentials?.map(k=>({...k,id:bytes(k.id)}))} as PublicKeyCredentialRequestOptions});
 if(!(c instanceof PublicKeyCredential))throw Error('Passkey authentication cancelled');
 if(typeof c.toJSON==='function')return c.toJSON();
 const response=c.response as AuthenticatorAssertionResponse;return {id:c.id,rawId:b64(c.rawId),type:c.type,response:{clientDataJSON:b64(response.clientDataJSON),authenticatorData:b64(response.authenticatorData),signature:b64(response.signature),userHandle:response.userHandle?b64(response.userHandle):null},clientExtensionResults:c.getClientExtensionResults(),authenticatorAttachment:c.authenticatorAttachment};
}
