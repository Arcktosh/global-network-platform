import type {Row} from './contracts.js';
import PDFDocument from 'pdfkit';

// Use fixed-width atomic values so even 38-digit amounts survive export unchanged.
export function statementPdf(res:import('express').Response,period:{from:string;to:string},{totals,entries}:{totals:import('pg').QueryResultRow[];entries:import('pg').QueryResultRow[]},number:string){
 const doc=new PDFDocument({size:'A4',margin:42,info:{Title:'Member statement'}});
 res.attachment('statement-'+period.from+'-'+period.to+'.pdf').type('pdf');
 doc.on('error',()=>res.destroy());
 doc.pipe(res);
 let page=0,y:number;
 const clean=(v:unknown)=>String(v).replace(/[\x00-\x1f\x7f-\x9f]/g,' ').replace(/[^\x20-\x7e\xa0-\xff]/g,c=>'[U+'+c.charCodeAt(0).toString(16)+']');
 function next(){
  if(page++)doc.addPage();
  doc.rect(0,0,596,96).fill('#16334a');
  doc.font('Helvetica-Bold').fillColor('white').fontSize(19).text('Member statement',42,25);
  doc.font('Helvetica').fontSize(10).text(number+'     /     '+period.from+' to '+period.to+' UTC     /     Page '+page,42,61);
  doc.fillColor('#435866').fontSize(9).text('All values in atomic units. Divide by 10 raised to the asset scale for display amounts.',42,111);
  y=140;
 }
 function block(title:string,lines:string[]){
  const parts=lines.flatMap(v=>clean(v).match(/.{1,92}/g)||[]);
  if(y+36+parts.length*12>793)next();
  doc.fillColor('#12665a').font('Helvetica-Bold').fontSize(10).text(title,42,y);y+=17;
  doc.fillColor('#16334a').font('Courier').fontSize(9);
  for(const part of parts){if(y>779){next();doc.fillColor('#16334a').font('Courier').fontSize(9);}doc.text(part,42,y,{lineBreak:false});y+=12;}
  y+=12;
 }
 next();
 if(!totals.length)block('Balances',['No movements through this period.']);
 const asset=(a:Row)=>a.symbol+' / '+a.network+'   scale '+a.scale;
 for(const t of totals)block('Account balance',[asset(t)+'   '+t.kind,'Opening  '+t.opening,'Credits  '+t.credits,'Debits   '+t.debits,'Closing  '+t.closing]);
 if(!entries.length)block('Activity',['No transactions for this period.']);
 for(const j of entries)block(j.created_at.toISOString()+'   /   '+j.kind,[j.id,asset(j)+'   amount '+j.amount,j.source+' -> '+j.destination]);
 doc.end();
}
