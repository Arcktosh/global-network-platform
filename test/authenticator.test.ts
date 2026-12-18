import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { authenticatorLabels, authenticatorUri } from '../client/authenticator.js';
import { hasTranslation } from '../client/locales.js';

test('authenticator labels preserve Unicode and plus addresses without changing URI parameters', () => {
  const { issuer, account } = authenticatorLabels('  Réseau: A&B / 2 ', 'member+test@example.test');
  const secret = 'A'.repeat(32);
  const uri = new URL(authenticatorUri(issuer, account, secret));
  assert.equal(issuer, 'Réseau A&B / 2');
  assert.equal(decodeURIComponent(uri.pathname), '/' + issuer + ':member+test@example.test');
  assert.equal(uri.searchParams.get('issuer'), issuer);
  assert.equal(uri.searchParams.get('secret'), secret);
  assert.equal(uri.searchParams.size, 5);
  assert.throws(() => authenticatorUri(issuer, account, 'bad&issuer=other'));
});

test('authenticator guidance has translations for each supported regional language', async () => {
  const source = await readFile(new URL('../../client/app/authenticator-setup.tsx', import.meta.url), 'utf8');
  const labels = [...source.matchAll(/\bt\(\s*'([^']+)'/g)].map((match) => match[1]);
  assert(labels.includes('Show QR code'));
  for (const locale of ['af-ZA', 'fr-FR', 'pt-PT']) {
    assert.deepEqual(
      labels.filter((label) => !hasTranslation(locale, label)),
      [],
      locale
    );
  }
});
