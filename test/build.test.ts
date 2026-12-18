import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

test('release assets include the exact SQL checked by migrations and recovery', async () => {
  const original = new URL('../../db/', import.meta.url);
  const staged = new URL('../db/', import.meta.url);
  const sql = (await readdir(original)).filter((file) => file.endsWith('.sql')).sort();
  assert(sql.includes('permissions.sql'));
  assert.deepEqual((await readdir(staged)).sort(), sql);
  for (const file of sql) {
    assert.deepEqual(await readFile(new URL(file, staged)), await readFile(new URL(file, original)), file);
  }
});

test('Next exports the public shells, compiled chunks and a classic service worker', async () => {
  const web = new URL('../web/', import.meta.url);
  const files = await readdir(web, { recursive: true });
  assert(!files.some((path) => /\.(?:tsx?|map|sql|env)$/.test(path)));
  assert(files.some((path) => /^_next[\\/]static[\\/]chunks[\\/].*\.js$/.test(path)));
  const { sections } = await import('../client/sections.js');
  for (const route of ['', ...sections]) {
    const html = await readFile(new URL((route ? route + '/' : '') + 'index.html', web), 'utf8');
    assert.match(html, /\/_next\/static\//);
    assert.match(html, /class="loading-screen"/);
    assert.doesNotMatch(html, /DATA_KEY|DATABASE_URL|gnp_runtime|token_hash|\/app\.js"/);
  }
  new Script(await readFile(new URL('sw.js', web), 'utf8'));
});
