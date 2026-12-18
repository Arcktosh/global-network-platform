import express from 'express';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Static App Router pages contain inline bootstrap scripts. Authorize only
// their exact bytes, never arbitrary inline scripts or values from a request.
export function bootstrapHashes(html: string) {
  const sources = new Set<string>();
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!body || /\bsrc\s*=/i.test(attrs)) continue;
    sources.add("'sha256-" + createHash('sha256').update(body).digest('base64') + "'");
  }
  return [...sources].join(' ');
}

export function staticPortal() {
  const hashes = new Map<string, string>();
  return express.static(fileURLToPath(new URL('../web/', import.meta.url)), {
    index: 'index.html',
    cacheControl: false,
    setHeaders(res, file) {
      if (!file.endsWith('.html')) return;
      if (!hashes.has(file)) hashes.set(file, bootstrapHashes(readFileSync(file, 'utf8')));
      const policy = String(res.getHeader('Content-Security-Policy'));
      res.setHeader(
        'Content-Security-Policy',
        policy.replace("script-src 'self'", "script-src 'self' " + hashes.get(file))
      );
    },
  });
}

export function staticChunks() {
  return express.static(fileURLToPath(new URL('../web/_next/static/', import.meta.url)), {
    index: false,
    redirect: false,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  });
}
