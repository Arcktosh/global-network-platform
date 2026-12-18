import assert from 'node:assert/strict';
import chromiumBinary from '@sparticuz/chromium';
import { chromium, type Page } from 'playwright-core';
import { createRequire } from 'node:module';
import { PNG } from 'pngjs';
import { totp } from '../../src/security.js';
const jsQR: typeof import('jsqr').default = createRequire(import.meta.url)('jsqr');

function decodeKey(key: string) {
  assert(/^[A-Z2-7]{32}$/.test(key));
  const bits = Array.from(key, (c) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')
  ).join('');
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
}

// Read the actual rendered pixels with an independent decoder, like a phone.
// Use only a disposable member and never persist the image or log the URI.
async function testAuthenticator(page: Page, base: string) {
  const email = 'registration@example.test';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const modal = page.locator('.setup-dialog[open]');
  const password = 'synthetic-ui-password';
  let unsafeRequest = false;
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.origin !== base || /otpauth|secret=/i.test(req.url())) unsafeRequest = true;
  });
  async function login() {
    await page.goto(base + '/profile/');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await button('Sign in').click();
  }
  async function enroll(replacement: boolean) {
    await button(replacement ? 'Set up new authenticator' : 'Set up authenticator').click();
    await modal.locator('summary').click();
    assert.equal(await modal.locator('a[rel~=noreferrer]').count(), 2);
    assert.equal(await modal.locator('canvas').count(), 0);
    await modal.getByLabel('Confirm password').fill(password);
    await button('Show QR code').click();
    const canvas = modal.locator('canvas');
    await canvas.waitFor({ state: 'visible' });
    assert.equal(await modal.locator('.secret').count(), 0);
    assert(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth));
    const { data, width, height } = PNG.sync.read(await canvas.screenshot());
    const read = jsQR(new Uint8ClampedArray(data), width, height);
    assert(read, 'QR should be readable at the actual display size');
    const parsed = new URL(read.data);
    assert.equal(parsed.protocol, 'otpauth:');
    assert.equal(parsed.hostname, 'totp');
    assert.equal(decodeURIComponent(parsed.pathname.slice(1)), parsed.searchParams.get('issuer') + ':' + email);
    assert.equal(parsed.searchParams.get('algorithm'), 'SHA1');
    assert.equal(parsed.searchParams.get('period'), '30');
    assert.equal(parsed.searchParams.get('digits'), '6');
    const key = parsed.searchParams.get('secret')!;
    const bytes = decodeKey(key);
    await modal.getByRole('button', { name: /same phone/ }).click();
    assert((await modal.locator('.secret').textContent()) === key);
    assert(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth));
    await button('I can see a six-digit code').click();
    assert.equal(await modal.locator('.secret,canvas').count(), 0);
    const confirm = button(replacement ? 'Confirm new authenticator' : 'Enable two-factor authentication');
    const input = modal.locator('[name=code]');
    const counter = () => Math.floor(Date.now() / 30000);
    if (!replacement) {
      const used = [-1, 0, 1, 2].map((offset) => totp(bytes, counter() + offset));
      const bad = ['000000', '111111', '222222', '333333', '444444'].find((v) => !used.includes(v))!;
      await input.fill(bad);
      await confirm.click();
      await modal.getByRole('alert').waitFor();
      assert.equal(await page.locator('#dialog[open]').count(), 0);
    }
    await input.fill(totp(bytes, counter()).replace(/^(.{3})/, '$1 '));
    await confirm.click();
    const codes = page.locator('#dialog[open] .secret');
    await codes.first().waitFor();
    assert.equal(await codes.count(), 8);
    assert.equal(await modal.count(), 0);
    const recovery = await codes.first().innerText();
    await button('Done — codes saved').click();
    await page.getByText('Two-factor authentication is enabled.', { exact: true }).waitFor();
    assert(
      await page.evaluate(
        (k) =>
          ![
            document.body.innerHTML,
            location.href,
            JSON.stringify(localStorage),
            JSON.stringify(sessionStorage),
          ].some((x) => x.includes(k)),
        key
      )
    );
    return { key, recovery };
  }
  await login();
  await button('Set up authenticator').click();
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });
  const first = await enroll(false);
  await button('Sign out').click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  await page.setViewportSize({ width: 360, height: 780 });
  await login();
  await page.getByText('Use a recovery code', { exact: true }).click();
  await page.getByLabel('Recovery code', { exact: true }).fill(first.recovery);
  await button('Start recovery').click();
  const second = await enroll(true);
  assert(first.key !== second.key);
  await button('Sign out').click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  await login();
  const challenge = page.getByLabel('Authenticator code', { exact: true });
  await challenge.waitFor();
  // Enrollment consumed the current time step. Use the next accepted code.
  const nextCode = totp(decodeKey(second.key), Math.floor(Date.now() / 30000) + 1);
  await challenge.fill(nextCode.replace(/^(.{3})/, '$1 '));
  await button('Verify sign-in').click();
  await page.getByText('Two-factor authentication is enabled.', { exact: true }).waitFor();
  assert(!unsafeRequest, 'Authenticator setup must stay on the app origin');
}

const browser = await chromium.launch({
  executablePath: await chromiumBinary.executablePath(),
  headless: true,
  args: chromiumBinary.args.filter((a) => a !== '--disable-web-security'),
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await testAuthenticator(page, 'http://127.0.0.1:3100');
  assert.deepEqual(errors, []);
  console.log('Authenticator setup and replacement passed on desktop and mobile.');
} finally {
  await browser.close();
}
