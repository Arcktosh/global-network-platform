import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {Script} from 'node:vm';

test('release assets include the exact SQL checked by migrations and recovery', async()=>{
 const original=new URL('../../db/',import.meta.url);
 const staged=new URL('../db/',import.meta.url);
 const sql=(await readdir(original)).filter(file=>file.endsWith('.sql')).sort();
 assert(sql.includes('permissions.sql'));
 assert.deepEqual((await readdir(staged)).sort(),sql);
 for(const file of sql){
  assert.deepEqual(await readFile(new URL(file,staged)),await readFile(new URL(file,original)),file);
 }
});

test('every browser module is emitted and only public assets are staged',async()=>{
 const original=new URL('../../public/',import.meta.url);
 const staged=new URL('../public/',import.meta.url);
 const expected=(await readdir(original)).map(file=>file.replace(/\.ts$/,'.js')).sort();
 assert.deepEqual((await readdir(staged)).sort(),expected);
 assert(expected.every(file=>/\.(js|html|css)$/.test(file)));
 const html=await readFile(new URL('index.html',staged),'utf8');
 assert.match(html,/type="module" src="\/app\.js"/);
 // The browser registers this worker without type=module.
 new Script(await readFile(new URL('sw.js',staged),'utf8'));
});
