/**
 * LE PREMIER MÉDIA D'UNE STORY OUVERTE À FROID (#25610) — combien d'octets
 * et combien de temps avant que la scène de `/story/:id` porte son `<video>` ou
 * son `<img>` plein cadre.
 *
 * Chaque passe est un contexte neuf (aucun cache, aucun service worker), le
 * processeur ralenti par CDP (`CPU_RATE`, 4 par défaut), gabarit 390 × 844.
 * « monté » : premier instant où un `<video>` ou un `<img>` large d'au moins
 * 80 % du gabarit est dans le document (observateur posé avant tout script de
 * la page). « octets » : somme des `encodedBodySize` des ressources terminées
 * AVANT cet instant (Resource Timing), document compris.
 *
 * AVANT / APRÈS SOUS LA MÊME CHARGE : `DISTS=dist-avant,dist-apres` sert les
 * constructions ensemble et les ALTERNE passe par passe.
 *
 *   RUNS=9 DISTS=dist-avant,dist-apres node scripts/measure-story-first-media.mjs
 */
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { readChunkManifest } from './lib/chunk-manifest.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { networkNamed } from './lib/network-profiles.mjs';

const APP = new URL('..', import.meta.url).pathname;
const DISTS = (process.env.DISTS ?? 'dist').split(',').map((name) => name.trim()).filter((name) => name !== '');
const RUNS = Number(process.env.RUNS ?? 5);
const CPU_RATE = Number(process.env.CPU_RATE ?? 4);
const STORIES = (process.env.STORIES ?? 'st-video,st-amie-2').split(',');
const VIEWPORT = { width: 390, height: 844 };
/** `NET=4g` ou `NET=slow4g` (`lib/network-profiles.mjs`) ; absent = réseau local. */
const NET = networkNamed(process.env.NET);
/** Le chunk qui porte le catalogue des dessins de décor, quel que soit le nom que la construction lui donne — lu sur sa désignation, l'URL n'en portant que l'empreinte (#25747). */
const DECOR_CHUNK = /\/assets\/(use-decor-designs|catalog)-[A-Za-z0-9_-]{7}\.js$/;

const servers = await Promise.all(
  DISTS.map(async (name) => ({ name, manifest: readChunkManifest(join(APP, name)), served: await startDistServer(join(APP, name, '/'), { serviceWorker: false }) })),
);
const browser = await launchChromium();

const watch = (minWidth) => {
  /* Le tampon par défaut s'arrête à 250 entrées : la story en charge davantage, et la somme se tronquait en silence. */
  performance.setResourceTimingBufferSize(100000);
  const found = () =>
    [...document.querySelectorAll('video, img')].some((el) => el.tagName === 'VIDEO' || el.getBoundingClientRect().width >= minWidth);
  new MutationObserver((_, observer) => {
    if (window.__firstMedia !== undefined || !found()) return;
    window.__firstMedia = performance.now();
    observer.disconnect();
  }).observe(document, { subtree: true, childList: true, attributes: true });
};

async function pass(base, story, manifest) {
  const context = await browser.newContext({ viewport: VIEWPORT, locale: 'en-US', serviceWorkers: 'block' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  if (NET !== null) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NET);
  }
  await page.addInitScript(watch, VIEWPORT.width * 0.8);
  await page.goto(`${base}/story/${story}`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__firstMedia !== undefined, null, { timeout: 30000 });
  const { paths, ...result } = await page.evaluate(() => {
    const at = window.__firstMedia;
    const nav = performance.getEntriesByType('navigation')[0];
    const before = performance.getEntriesByType('resource').filter((entry) => entry.responseEnd <= at);
    const bytes = before.reduce((sum, entry) => sum + entry.encodedBodySize, nav?.encodedBodySize ?? 0);
    return { at, bytes, files: before.length + 1, paths: before.map((entry) => entry.name) };
  });
  await context.close();
  return { ...result, decor: paths.some((url) => DECOR_CHUNK.test(manifest.designateUrl(url).split('?')[0])) };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const rows = new Map();
for (let run = 0; run < RUNS; run += 1) {
  for (const story of STORIES) {
    for (const { name, served, manifest } of servers) {
      const key = `${story} · ${name}`;
      const sample = await pass(served.base, story, manifest);
      rows.set(key, [...(rows.get(key) ?? []), sample]);
    }
  }
}

console.log(`CPU ÷${CPU_RATE}, réseau ${NET === null ? 'local' : process.env.NET}, ${RUNS} passes, gabarit ${VIEWPORT.width}×${VIEWPORT.height}`);
for (const [key, samples] of rows) {
  const at = samples.map((sample) => Math.round(sample.at));
  const kb = median(samples.map((sample) => sample.bytes)) / 1024;
  const decor = samples.filter((sample) => sample.decor).length;
  console.log(`${key} : monté ${median(at)} ms (médiane ; ${at.join(', ')}) · ${kb.toFixed(1)} Ko avant · ${median(samples.map((s) => s.files))} fichiers · décors avant le média ${decor}/${samples.length}`);
}

await browser.close();
await Promise.all(servers.map(({ served }) => served.close?.()));
