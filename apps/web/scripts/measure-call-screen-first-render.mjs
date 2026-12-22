/**
 * DU TOUCHER À L'ÉCRAN D'APPEL (#25561) — combien de temps entre le toucher de « Rappeler » dans le journal et le
 * premier rendu de l'écran d'un appel SORTANT (`[data-call-screen]` dans le document).
 *
 * Chaque passe est un contexte neuf (aucun cache, aucun service worker), le processeur ralenti par CDP (`CPU_RATE`,
 * 4 par défaut), gabarit 390 × 844, faux micro et fausse caméra. Le journal `/calls` se charge sur le réseau local ;
 * le réseau émulé (`NET`, `lib/network-profiles.mjs`) se pose JUSTE AVANT le toucher : ce qui est mesuré est ce que
 * le toucher fait charger — les actions d'appel, le moteur, l'écran et son catalogue —, pas l'ouverture de l'app.
 * « toucher » et « écran » sont lus DANS la page (`performance.now()`), sans l'aller-retour du pilote.
 *
 * AVANT / APRÈS SOUS LA MÊME CHARGE : `DISTS=dist-avant,dist-apres` sert les constructions ensemble et les ALTERNE
 * passe par passe.
 *
 *   NET=slow4g RUNS=9 DISTS=dist-avant,dist-apres node scripts/measure-call-screen-first-render.mjs
 */
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { networkNamed } from './lib/network-profiles.mjs';

const APP = new URL('..', import.meta.url).pathname;
const DISTS = (process.env.DISTS ?? 'dist').split(',').map((name) => name.trim()).filter((name) => name !== '');
const RUNS = Number(process.env.RUNS ?? 5);
const CPU_RATE = Number(process.env.CPU_RATE ?? 4);
const NET = networkNamed(process.env.NET);
const LINE = process.env.LINE ?? 'call-amina-manque';
const VIEWPORT = { width: 390, height: 844 };

const servers = await Promise.all(DISTS.map(async (name) => ({ name, served: await startDistServer(join(APP, name, '/'), { serviceWorker: false }) })));
const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });

const watch = () => {
  window.addEventListener('click', (event) => {
    if (window.__tap === undefined && event.target instanceof Element && event.target.closest('[data-call-dial]') !== null) window.__tap = performance.now();
  }, true);
  new MutationObserver((_, observer) => {
    if (window.__tap === undefined || document.querySelector('[data-call-screen]') === null) return;
    window.__screen = performance.now();
    observer.disconnect();
  }).observe(document, { subtree: true, childList: true });
};

async function pass(base) {
  const context = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.addInitScript(watch);
  await page.goto(`${base}/calls`);
  await page.waitForSelector(`[data-call="${LINE}"] [data-call-back]`);
  await page.waitForLoadState('networkidle');
  await page.click(`[data-call="${LINE}"] [data-call-back]`);
  const origin = await page.getAttribute(`[data-call="${LINE}"] [data-call-back]`, 'data-call-back');
  const dial = page.locator(`[data-call="${LINE}"] [data-call-dial="${origin}"]`);
  await dial.waitFor();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  if (NET !== null) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NET);
  }
  await dial.click();
  await page.waitForFunction(() => window.__screen !== undefined, null, { timeout: 60000 });
  const result = await page.evaluate(() => ({ ms: window.__screen - window.__tap }));
  await context.close();
  return result;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const rows = new Map();
for (let run = 0; run < RUNS; run += 1) {
  for (const { name, served } of servers) {
    rows.set(name, [...(rows.get(name) ?? []), await pass(served.base)]);
  }
}

console.log(`CPU ÷${CPU_RATE}, réseau ${NET === null ? 'local' : process.env.NET}, ${RUNS} passes, ligne ${LINE}, gabarit ${VIEWPORT.width}×${VIEWPORT.height}`);
for (const [name, samples] of rows) {
  const ms = samples.map((sample) => Math.round(sample.ms));
  console.log(`${name} : toucher → écran d'appel ${median(ms)} ms (médiane ; ${ms.join(', ')})`);
}

await browser.close();
await Promise.all(servers.map(({ served }) => served.close?.()));
