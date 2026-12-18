// Run the real Express application and Next development server on one loopback origin.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import next from 'next';

Object.assign(process.env, { NODE_ENV: 'development', VERCEL: '0' });
const { config } = await import('../src/config.js');
const { pool } = await import('../src/db.js');
const { assertReady } = await import('../src/readiness.js');
const { createApp } = await import('../src/server.js');
if (config.gateway || config.internal)
  throw Error('Disable settlement and internal transfers before running the development server.');
try {
  await assertReady(pool);
} catch (error) {
  await pool.end();
  throw new Error(
    'Development database is not ready. Check DATABASE_URL and run npm run dev:migrate on your development database.',
    { cause: error }
  );
}
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.worker.json'], { stdio: 'inherit' });
const frontend = next({
  dir: resolve('client'),
  dev: true,
  webpack: true,
  hostname: 'localhost',
  port: config.port,
});
await frontend.prepare();
const handle = frontend.getRequestHandler();
const app = createApp(async (req, res) => {
  if (req.path === '/sw.js') return res.sendFile(resolve('dist/client/sw.js'));
  // Fast Refresh needs eval and the Next development overlay uses inline scripts.
  // This middleware is never installed by the production entry point.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; object-src 'none'"
  );
  await handle(req, res);
});
const server = createServer(app);
server.on('upgrade', frontend.getUpgradeHandler());
server.listen(config.port, '127.0.0.1', () =>
  console.log('Development server ready on http://localhost:' + config.port)
);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    server.close();
    await frontend.close();
    await pool.end();
    process.exit(0);
  });
