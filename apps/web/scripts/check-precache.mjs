#!/usr/bin/env node
/**
 * **LE PRÉCACHE NE PORTE QUE LE SOCLE HORS LIGNE, ET LE CODE VU SE RELIT SANS
 * RÉSEAU** (#25664, ligne 1 ; D-269).
 *
 * Mesuré sur `dist/sw.js` du 2026-12-22 avant ce lot : 2 145 entrées, dont
 * 2 019 des 2 027 scripts de `dist/assets` et les 61 chunks `admin-*.js`,
 * 16,3 Mo bruts (5,0 Mo gzip -9) téléchargés à l'installation du worker par
 * tout visiteur dont le document l'inscrit, anonyme compris.
 *
 * DEUX PHASES, comme `check-sw-api-cache.mjs`.
 *
 * L'ARTEFACT (par défaut, aucun navigateur) : le manifeste de précache de
 * `dist/sw.js` tient sous les plafonds de `budgets.json › precache` (entrées,
 * Ko gzip -9 de ce que le worker télécharge), et il ne contient AUCUN écran
 * d'administration — ceux qu'importe à la demande le relais
 * `admin-screens-*.js` (son nom lu dans le manifeste de construction : l'URL
 * n'en porte plus que l'empreinte, #25747), la seule porte de la table vers
 * l'administration. Un
 * relais sans cible rend le témoin aveugle : c'est un échec, pas un zéro. Le
 * greffon de construction (`vite/precache-socle.ts`) refuse déjà, par module
 * source, tout code d'administration dans le socle ; ce gate relit le worker
 * qui PART.
 *
 * LE NAVIGATEUR (`--navigateur`, opt-in : le travail CI de ce gate n'installe
 * pas Chromium) : un premier visiteur de `/` (la coquille, comme sous un
 * serveur sans prérendu) ne télécharge aucun chunk d'administration jusqu'à
 * l'activation du worker ; puis un lecteur ouvre la liste et un fil, coupe le
 * réseau et ROUVRE ce fil par un rechargement — le composeur doit s'y monter.
 * C'est la promesse « Offline Graceful Degradation » du CLAUDE.md racine, sur
 * un écran vu à la première visite : ses chunks chargés avant le contrôle du
 * worker rejoignent le seau `meeshy-code` (`src/lib/net/code-cache-warmup.ts`).
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';

import { readChunkManifest } from './lib/chunk-manifest.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DIST = join(ROOT, 'dist');
const SW = join(DIST, 'sw.js');

if (!existsSync(SW)) {
  console.error('check-precache : dist/sw.js absent — lancer `bun run build` avant ce gate.');
  process.exit(1);
}

const budgets = JSON.parse(readFileSync(join(ROOT, 'budgets.json'), 'utf8')).precache;
const worker = readFileSync(SW, 'utf8');
const precached = [...worker.matchAll(/\{url:"([^"]+)",revision:(?:"[^"]*"|null)\}/g)].map((m) => m[1]);
const gzipBytes = precached.reduce((sum, url) => sum + gzipSync(readFileSync(join(DIST, url)), { level: 9 }).length, 0);
const gzipKb = Math.ceil(gzipBytes / 1024);

let manifest;
try {
  manifest = readChunkManifest(DIST);
} catch (error) {
  console.error(`check-precache : ${error.message}`);
  process.exit(1);
}
const relay = manifest.filesDesignatedBy(/^assets\/admin-screens-[A-Za-z0-9_-]{7}\.js$/);
const adminScreens = relay.flatMap((file) =>
  [...readFileSync(join(DIST, file), 'utf8').matchAll(/import\(["`]\.\/([^"`]+\.js)["`]\)/g)].map((m) => `assets/${m[1]}`),
);
const adminPrecached = adminScreens.filter((file) => precached.includes(file));

const manifestIcons = JSON.parse(readFileSync(join(DIST, 'manifest.webmanifest'), 'utf8')).icons.map(({ src }) => src.replace(/^\//, ''));

const failures = [
  ...(precached.length === 0 ? ["le manifeste de précache est illisible : aucune entrée lue dans dist/sw.js"] : []),
  ...(precached.length > budgets.entries.value ? [`${precached.length} entrées précachées > plafond ${budgets.entries.value}`] : []),
  ...(gzipKb > budgets.gzip_kb.value ? [`${gzipKb} Ko gzip -9 précachés > plafond ${budgets.gzip_kb.value} Ko`] : []),
  ...(adminScreens.length === 0 ? ["le relais admin-screens n'importe aucun écran : le témoin d'administration est aveugle"] : []),
  ...manifestIcons.filter((icon) => precached.includes(icon)).map((icon) => `icône d'installation précachée, qu'aucun écran n'affiche : ${icon}`),
  ...adminPrecached.map((file) => `écran d'administration précaché : ${manifest.designationOf(file)}`),
];

console.log(
  `précache : ${precached.length} entrées (${precached.filter((u) => u.endsWith('.js')).length} scripts), ${gzipKb} Ko gzip -9 ; ` +
    `écrans d'administration : ${adminScreens.length} au relais, ${adminPrecached.length} précaché(s)`,
);

if (process.argv.includes('--navigateur') && failures.length === 0) {
  failures.push(...(await browserPhase()));
} else if (!process.argv.includes('--navigateur')) {
  console.log('(phase navigateur non jouée : `node scripts/check-precache.mjs --navigateur` mesure le premier visiteur et le fil rouvert hors ligne)');
}

if (failures.length > 0) {
  console.error(`\ncheck-precache — ÉCHEC\n${failures.map((f) => `  ${f}`).join('\n')}\n`);
  process.exit(1);
}
console.log('check-precache — OK');

async function browserPhase() {
  const { launchChromium } = await import('./lib/browser.mjs');
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
  const served = [];
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (path.startsWith('/api/')) {
      response.writeHead(503).end();
      return;
    }
    const file = [path, `${path}.html`, join(path, 'index.html')]
      .map((candidate) => join(DIST, normalize(candidate)))
      .find((candidate) => candidate.startsWith(DIST) && existsSync(candidate) && statSync(candidate).isFile()) ?? join(DIST, 'index.html');
    const body = readFileSync(file);
    served.push({ path, bytes: body.length });
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchChromium();
  const problems = [];
  try {
    const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await visitor.newPage();
    await page.goto(`${base}/`);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60_000 });
    const adminServed = served.filter(({ path }) => adminScreens.includes(path.slice(1)));
    const kb = (served.reduce((sum, { bytes }) => sum + bytes, 0) / 1024).toFixed(1);
    console.log(`premier visiteur de / jusqu'au contrôle du worker : ${served.length} requêtes, ${kb} Ko bruts, ${adminServed.length} écran(s) d'administration`);
    problems.push(...adminServed.map(({ path }) => `le premier visiteur de / a téléchargé ${manifest.designateUrl(path)}`));
    await page.goto(`${base}/chats`);
    const href = await page.locator('[data-row] a[href^="/c/"]').first().getAttribute('href', { timeout: 30_000 });
    await visitor.close();

    /* LE FIL EST LA PREMIÈRE PAGE DU LECTEUR : tout ce qu'il charge part
       AVANT que le worker contrôle la page, le cas que seul le réchauffage
       couvre. Ouvert après la liste, il serait déjà servi par le worker. */
    const reader = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const thread = await reader.newPage();
    await thread.goto(`${base}${href}`);
    await thread.locator('[data-composer]').first().waitFor({ timeout: 30_000 });
    await thread.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60_000 });
    /* `evaluate` attend la promesse ; `waitForFunction` tiendrait une promesse
       pour une valeur vraie et conclurait avant que rien ne soit rangé. */
    const stored = await thread.evaluate(async () => {
      const deadline = performance.now() + 30_000;
      const loaded = performance
        .getEntriesByType('resource')
        .map((entry) => new URL(entry.name).pathname)
        .filter((path) => /^\/assets\/[^/]+\.(?:js|css)$/.test(path));
      const allStored = async () => (await Promise.all(loaded.map(async (path) => (await caches.match(path)) !== undefined))).every(Boolean);
      for (let ok = await allStored(); performance.now() < deadline; ok = await allStored()) {
        if (ok) return true;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return allStored();
    });
    if (!stored) problems.push('le code chargé par la liste et le fil n\'a pas rejoint de seau du worker (src/lib/net/code-cache-warmup.ts, seau meeshy-code)');
    /* LE CACHE HTTP NE COMPTE PAS : il sert encore un actif `immutable` sans
       réseau tant que le navigateur ne l'a pas évincé, et masquerait un seau
       vide. Seuls les caches du worker doivent rouvrir ce fil. */
    await (await reader.newCDPSession(thread)).send('Network.clearBrowserCache');
    await reader.setOffline(true);
    await thread.reload();
    const reopened = await thread
      .locator('[data-composer]')
      .first()
      .waitFor({ timeout: 15_000 })
      .then(() => true, () => false);
    console.log(`fil ${href} rouvert hors ligne : ${reopened ? 'OUI' : 'NON'}`);
    if (!reopened) problems.push(`le fil ${href}, ouvert en ligne, ne se rouvre pas hors ligne`);
    await reader.close();
  } finally {
    await browser.close();
    server.close();
  }
  return problems;
}
