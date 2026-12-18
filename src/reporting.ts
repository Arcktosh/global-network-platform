import type {Response} from 'express';
// Formula-safe CSV cells. Exact signed numeric strings are valid financial quantities.
export function csvCell(value:unknown){
 let s=String(value??'');
 if(/^[\s]*[=+\-@]/.test(s)&&!/^[-]?\d+(\.\d+)?$/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function sendCsv(res:Response,name:string,headers:string[],rows:unknown[][]){
 res.set('Content-Type','text/csv; charset=utf-8');res.attachment(name+'.csv');res.send([headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n');
}
