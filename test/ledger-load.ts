// Called only inside the existing disposable integration fixture after its deposit and purchase.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function exerciseLedger({tx,post,asset,ac,pool}:{tx:typeof import('../src/db.js').tx;post:typeof import('../src/services/finance.js').post;asset:string;ac:import('./fixtures.js').Fixtures['ac'];pool:import('pg').Pool}){
 const prefix=randomUUID(),samples:number[]=[];
 const balances=async()=>Object.fromEntries((await pool.query(
  'SELECT kind,balance::text FROM accounts WHERE id=ANY($1::uuid[])',[[ac.payment.id,ac.vault.id]])).rows.map(r=>[r.kind,r.balance]));
 async function move(i:number,from:string,to:string,amount:string){
  const start=performance.now();
  try{
   await tx(db=>post(db,{asset,debit:ac[from].id,credit:ac[to].id,amount,kind:from+'_to_'+to,reference:prefix+':'+i}));
  }finally{samples.push(performance.now()-start);}
 }
 assert.deepEqual(await balances(),{payment:'100',vault:'800'});
 await Promise.all(Array.from({length:12},async(_,worker)=>{
  for(let n=0;n<10;n++){
   const i=worker*10+n;
   if((worker+n)%2)await move(i,'payment','vault','1');
   else await move(i,'vault','payment','1');
  }
 }));
 assert.deepEqual(await balances(),{payment:'100',vault:'800'});
 const race=await Promise.allSettled(Array.from({length:20},(_,i)=>move(120+i,'payment','vault','10')));
 assert.equal(race.filter(x=>x.status==='fulfilled').length,10);
 for(const {reason} of race.filter(x=>x.status==='rejected')){
  assert.equal(reason.code,'P0001');
  assert.equal(reason.message,'insufficient funds');
 }
 assert.deepEqual(await balances(),{payment:'0',vault:'900'});
 assert.equal((await pool.query('SELECT count(*)::int n FROM journal WHERE reference LIKE $1',[prefix+':%'])).rows[0].n,130);
 samples.sort((a,b)=>a-b);
 console.log(JSON.stringify({posting_attempts:samples.length,committed:130,insufficient_funds:10,p95_ms:Math.ceil(samples[Math.ceil(samples.length*.95)-1])}));
 await move(140,'vault','payment','100');
 assert.deepEqual(await balances(),{payment:'100',vault:'800'});
}
