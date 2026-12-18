import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATA_KEY=Buffer.alloc(32,1).toString('base64');
process.env.DATABASE_URL||='postgres://localhost/unused';
const s=await import('../src/security.js');
const {detectMime}=await import('../src/services/documents.js');
test('password hashes use distinct salts and verify',async()=>{const a=await s.passwordHash('a-long-test-password'),b=await s.passwordHash('a-long-test-password');assert.notEqual(a,b);assert(await s.passwordValid('a-long-test-password',a));assert.equal(await s.passwordValid('wrong',a),false)});
test('authenticated encryption rejects wrong context and mutation',()=>{const a=s.seal(Buffer.from('private document'),'upload:a');assert.equal(s.unseal(a,'upload:a').toString(),'private document');assert.throws(()=>s.unseal(a,'upload:b'));a[28]^=1;assert.throws(()=>s.unseal(a,'upload:a'))});
test('TOTP RFC test vector, expiry and replay rejection',()=>{const key=Buffer.from('12345678901234567890');assert.equal(s.totp(key,1),'287082');assert.equal(s.checkTotp(key,'287082',-1,59000),1);assert.equal(s.checkTotp(key,'287082',1,59000),null);assert.equal(s.checkTotp(key,'287082',-1,180000),null)});
test('atomic units reject invalid and overflowing amounts',()=>{for(const bad of ['0','-1','1.0','1e3','01','9'.repeat(39),1])assert.throws(()=>s.positiveUnits(bad));assert.equal(s.positiveUnits('9007199254740993'),'9007199254740993')});
test('file signatures are checked rather than provided MIME',()=>{assert.equal(detectMime(Buffer.from('%PDF-1.4')),'application/pdf');assert.equal(detectMime(Buffer.from('<script>')) ,null);assert.equal(detectMime(Buffer.from([255,216,255,0])),'image/jpeg')});
test('gateway signature binds method, path and bytes',()=>{const k=Buffer.alloc(32,2),a=s.gatewaySignature(k,'1234567890','POST','/gateway/v1/events',Buffer.from('{}'));assert.notEqual(a,s.gatewaySignature(k,'1234567890','GET','/gateway/v1/events',Buffer.from('{}')));assert.notEqual(a,s.gatewaySignature(k,'1234567890','POST','/gateway/v1/events',Buffer.from('{"a":1}')))});

test('CSV export neutralizes spreadsheet formulas while preserving exact atomic amounts',async()=>{
 const {csvCell}=await import('../src/reporting.js');
 assert.equal(csvCell('=HYPERLINK("x")'),'"\'=HYPERLINK(""x"")"');
 assert.equal(csvCell('\t=1+1'),'"\'\t=1+1"');
 assert.equal(csvCell('-123456789012345678901234567890'),'"-123456789012345678901234567890"');
});

test('supported regional dictionaries translate primary navigation and retain English fallback',async()=>{
 const {translate}=await import('../client/locales.js');
 assert.equal(translate('fr-FR','Privacy requests'),'Demandes de confidentialité');
 assert.equal(translate('pt-PT','Security incidents'),'Incidentes de segurança');
 assert.equal(translate('af-ZA','Assurance policy'),'Versekeringsbeleid');
 assert.equal(translate('pt-PT','Untranslated security notice'),'Untranslated security notice');
});

test('all fixed form labels, actions, headings and empty-state titles have regional entries',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {hasTranslation}=await import('../client/locales.js');
 const code=(await Promise.all(['controller.ts','services.ts','planning.ts','business.ts','plus.ts','protection.ts'].map(file=>readFile(new URL('../../client/'+file,import.meta.url),'utf8')))).join('\n');
 const labels=new Set(Array.from(code.matchAll(/\b(?:header|btn|select|input|textArea|checkbox|card|metric|empty)\('([^']+)'/g),match=>match[1]));
 assert(labels.size>300);
 for(const locale of ['af-ZA','pt-PT','fr-FR'])
  assert.deepEqual([...labels].filter(label=>!hasTranslation(locale,label)),[],locale);
});
