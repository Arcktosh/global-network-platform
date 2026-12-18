import {PNG} from 'pngjs';
import {httpError} from './security.js';
export function normalizeLogo(data:Buffer|undefined){
 if(!Buffer.isBuffer(data)||data.length<33||data.length>262144||!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||data.readUInt32BE(8)!==13||data.subarray(12,16).toString()!=='IHDR')throw httpError(400,'Use a PNG image up to 256 KB');
 const w=data.readUInt32BE(16),h=data.readUInt32BE(20);
 if(data[28]!==0)throw httpError(400,'Interlaced PNGs are not supported');
 if(w<1||h<1||w>512||h>512)throw httpError(400,'Logo dimensions must not exceed 512 × 512 pixels');
 try{
  const img=PNG.sync.read(data,{checkCRC:true});
  if(img.width!==w||img.height!==h||img.data.length!==w*h*4)throw Error();
  const normalized=PNG.sync.write(Object.assign(new PNG({width:w,height:h}),{data:img.data}),{colorType:6});
  if(normalized.length>262144)throw Error();
  return normalized;
 }catch{throw httpError(400,'Invalid PNG or normalized logo too large');}
}
