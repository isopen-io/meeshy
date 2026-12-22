#!/usr/bin/env node
/* Octets servis à un premier visiteur dans les 30 s qui suivent sa navigation (serveur statique local, `/api` en 503).
   Usage : node premier-visiteur.mjs <chemin/vers/dist> [/ | /login]. CHROMIUM=<binaire> pour choisir le navigateur. */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../../apps/web/package.json', import.meta.url))('@playwright/test');
const dist = process.argv[2];
const entry = process.argv[3] ?? '/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const log = []; let t0 = 0;
const gzCache = new Map();
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const cands = [p, `${p}.html`, join(p, 'index.html')];
  let file = cands.map((c) => join(dist, normalize(c))).find((f) => existsSync(f) && statSync(f).isFile());
  if (p.startsWith('/api/')) { res.writeHead(503); res.end(); return; }
  if (!file) file = join(dist, 'index.html');
  const body = readFileSync(file);
  if (!gzCache.has(file)) gzCache.set(file, gzipSync(body, { level: 9 }).length);
  log.push({ t: Date.now() - t0, path: p, raw: body.length, gz: gzCache.get(file) });
  const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' };
  if (p.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
  else headers['cache-control'] = 'no-cache';
  res.writeHead(200, headers); res.end(body);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
t0 = Date.now();
await page.goto(BASE + entry);
const sw = await page.evaluate(async () => { const r = await Promise.race([navigator.serviceWorker.ready.then(() => 'ready'), new Promise((r) => setTimeout(() => r('none'), 30000))]); return r; });
await page.waitForTimeout(Math.max(0, 30000 - (Date.now() - t0)));
const within = log.filter((l) => l.t <= 30000);
const sum = (k, arr) => arr.reduce((s, l) => s + l[k], 0);
const admin = within.filter((l) => /^\/assets\/admin/.test(l.path));
console.log(JSON.stringify({ entry, swReady: sw, requests: within.length, rawKB: +(sum('raw', within) / 1024).toFixed(1), gzipKB: +(sum('gz', within) / 1024).toFixed(1), jsRequests: within.filter((l) => l.path.endsWith('.js')).length, adminRequests: admin.length, adminRawKB: +(sum('raw', admin) / 1024).toFixed(1) }));
await browser.close(); server.close();
