import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { once } from 'node:events';
import express from 'express';
import { reference, routeInventory } from '../scripts/api-reference.js';

process.env.DATA_KEY = Buffer.alloc(32, 1).toString('base64');
process.env.DATABASE_URL = 'postgres://localhost/unused';
process.env.ENABLE_GATEWAY = 'false';
process.env.NODE_ENV = 'test';
process.env.VERCEL = '0';
const { createApp } = await import('../src/server.js');
const { auth, permit } = await import('../src/guards.js');
const { endpoint, gatewayEndpoint } = await import('../src/http.js');

test('route reference covers every live route and keeps transport dependencies out of services', () => {
  const inventory = routeInventory();
  const keys = inventory.map((r) => r.method + ' ' + r.path).sort();
  const routes: string[] = [];
  for (const layer of createApp().router.stack) {
    const route = layer.route;
    if (route && 'methods' in route && route.methods && typeof route.methods === 'object')
      for (const method of Object.keys(route.methods)) routes.push(method.toUpperCase() + ' ' + route.path);
  }
  assert.deepEqual(routes.sort(), keys);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(
    readFileSync('docs/api.md', 'utf8'),
    reference(),
    'Run npm run docs:api and review the changed routes'
  );
  for (const file of readdirSync('src/services').filter((f) => f.endsWith('.ts'))) {
    assert.doesNotMatch(
      readFileSync('src/services/' + file, 'utf8'),
      /['"](?:express|multer|\.\.\/(?:http|guards|api\/[^'"]+).js)['"]/,
      file
    );
  }
});

test('guest, challenge and gateway access require explicit review and admin routes retain permission guards', () => {
  const inventory = routeInventory();
  const guest = inventory
    .filter((r) => ['publicEndpoint', 'readinessEndpoint'].includes(r.adapter))
    .map((r) => r.method + ' ' + r.path);
  assert.deepEqual(
    guest.sort(),
    [
      'GET /api/session',
      'GET /api/enrolment',
      'GET /api/branding',
      'GET /api/branding/logo',
      'GET /healthz',
      'GET /readyz',
      'GET /manifest.webmanifest',
      'GET /app-icon/:size',
      'POST /api/account/verify-email',
      'POST /api/account/password-reset/request',
      'POST /api/account/password-reset',
      'POST /api/register',
      'POST /api/login',
      'POST /api/logout',
      'POST /api/staff/invite/accept',
    ].sort()
  );
  for (const r of inventory) {
    if (r.path.startsWith('/api/admin/')) {
      assert.equal(r.adapter, 'endpoint', r.path);
      assert(
        r.guards.some((g) => /^permit(Any)?\('/.test(g) || (r.path === '/api/admin/overview' && g === 'admin')),
        r.path
      );
    }
    if (r.adapter === 'endpoint')
      assert(
        r.guards.some((g) => /^(auth$|admin$|permit(Any)?\()/.test(g)),
        r.path
      );
    else if (r.adapter === 'challengeEndpoint') {
      assert.equal(r.method, 'POST');
      assert.match(r.path, /^\/api\/mfa\/(login|recovery\/(start|setup|finish)|passkey\/(options|verify))$/);
    } else if (r.adapter === 'gatewayEndpoint') {
      assert(r.path.startsWith('/gateway/v1/'));
      assert.deepEqual(
        r.guards,
        r.method === 'POST' ? ['limiter', 'raw', 'gatewayAuth'] : ['limiter', 'gatewayAuth']
      );
    } else assert(guest.includes(r.method + ' ' + r.path));
  }
});

test('services receive the authenticated actor, never a client-selected role, cookie or response object', async (t) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    Object.assign(req, {
      session: {
        id: 'member',
        role: 'member',
        status: 'verified',
        mfa_enabled: true,
        mfa_verified: req.path !== '/incomplete',
      },
    });
    next();
  });
  let called = 0;
  const run = endpoint(async (input) => {
    called++;
    assert(!('headers' in input || 'res' in input || 'socket' in input));
    return { id: input.session.id, role: input.session.role };
  });
  app.post('/ok', auth, run);
  app.post('/missing-guard', run);
  app.post('/incomplete', auth, run);
  app.post('/admin', permit('finance.read'), run);
  app.post(
    '/gateway',
    gatewayEndpoint(async () => {
      called++;
      return { ok: true };
    })
  );
  app.use((err: { status?: number }, req: express.Request, res: express.Response, next: express.NextFunction) =>
    res.sendStatus(err.status ?? 500)
  );
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const post = (path: string) =>
    fetch('http://127.0.0.1:' + address.port + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'secret=synthetic' },
      body: JSON.stringify({ session: { id: 'other', role: 'admin' }, rawGatewayBody: 'forged' }),
    });
  for (const [path, status] of [
    ['/missing-guard', 401],
    ['/incomplete', 403],
    ['/admin', 403],
    ['/gateway', 401],
  ] as const) {
    const r = await post(path);
    assert.equal(r.status, status, path);
    await r.text();
  }
  assert.equal(called, 0);
  assert.deepEqual(await (await post('/ok')).json(), { id: 'member', role: 'member' });
  assert.equal(called, 1);
});
