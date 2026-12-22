#!/usr/bin/env node
/**
 * LA PASTILLE DE RETOUR EN BAS DU FIL, AU NAVIGATEUR (#25569, suite de #21803).
 *
 * Les témoins `bun test` prouvent que la pastille fait écouter le vocal non lu (l'anneau audio
 * du kit) et montre l'appel non vu. Aucun ne prouve que le FIL les y amène : le compte de
 * `unread-below.ts` ne monte que si un message ARRIVE sous la fenêtre du lecteur. Ce gate le
 * fait arriver, sur `c-live`, par la chronologie de fixtures (`UNREAD_PILL_ARRIVALS`,
 * `src/lib/api/fixtures-realtime.ts`) :
 *
 * 1. douze mots de Kwame font défiler le fil pendant que le lecteur est en bas ;
 * 2. le lecteur REMONTE (une vraie molette) ;
 * 3. un vocal arrive : la pastille porte l'anneau, et le toucher de l'anneau lance l'audio
 *    sans faire défiler le fil ;
 * 4. un appel manqué arrive : la pastille montre le glyphe de l'appel, l'anneau s'en va.
 *
 * Clair et sombre, 390 × 844. L'horloge est EN PAUSE (`pausedChronology`) : deux minutes de
 * chronologie ne coûtent rien, et aucune attente murale n'est ajoutée.
 *
 * `CAPTURE_DIR=<dossier> node scripts/check-thread-unread-pill.mjs` écrit les images de la
 * pastille (vocal, appel) en clair et en sombre.
 */
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { awaitCondition } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { pausedChronology } from './lib/paused-chronology.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const CAPTURE_DIR = process.env.CAPTURE_DIR === undefined ? null : resolve(process.env.CAPTURE_DIR);
const VIEWPORT = { width: 390, height: 844 };
const CONNECT_BUDGET_MS = 10_000;
const SETTLE_MS = 300;

/* Les instants de la chronologie, lus dans `UNREAD_PILL_ARRIVALS` (fixtures-realtime.ts). */
const BURST_AT_MS = 100_000;
const BURST_END_MS = 106_000;
const VOICE_AT_MS = 120_000;
const CALL_AT_MS = 121_000;
const VOICE_PIECE = 'live-vocal-a1';

const failures = [];
const expect = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${what}`);
  return ok;
};

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();

const capture = async (page, name) => {
  if (CAPTURE_DIR === null) return;
  await mkdir(CAPTURE_DIR, { recursive: true });
  const pill = page.locator('[data-scroll-return]').first();
  const box = await pill.boundingBox();
  const clip = box === null ? undefined : { x: 0, y: Math.max(0, box.y - 120), width: VIEWPORT.width, height: Math.min(VIEWPORT.height - Math.max(0, box.y - 120), box.height + 240) };
  await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), animations: 'disabled', ...(clip === undefined ? {} : { clip }) });
};

/** Le défilement du fil : l'ancêtre de `live-3` qui défile, ou le document. */
const scrollState = (page) =>
  page.evaluate(() => {
    const anchor = document.querySelector('[data-message="live-3"]');
    let node = anchor?.parentElement ?? null;
    while (node !== null && node !== document.body) {
      const style = getComputedStyle(node);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) break;
      node = node.parentElement;
    }
    const scroller = node === null || node === document.body ? document.scrollingElement : node;
    return { top: Math.round(scroller?.scrollTop ?? 0), height: scroller?.scrollHeight ?? 0, client: scroller?.clientHeight ?? 0 };
  });

const pillState = (page) =>
  page.evaluate((piece) => {
    const pill = document.querySelector('[data-scroll-return]');
    const voice = document.querySelector(`[data-scroll-voice="${piece}"]`);
    const audio = voice?.querySelector('audio') ?? null;
    return {
      pill: pill !== null && pill.getBoundingClientRect().height > 0,
      label: pill?.getAttribute('aria-label') ?? '',
      voice: voice !== null,
      ring: voice?.querySelector('button') !== null && voice?.querySelector('button') !== undefined,
      ringLabel: voice?.querySelector('button')?.getAttribute('aria-label') ?? '',
      playing: audio !== null && !audio.paused,
      call: document.querySelector('[data-scroll-call]')?.getAttribute('data-scroll-call') ?? null,
      callTint: document.querySelector('[data-scroll-call]')?.getAttribute('style') ?? '',
    };
  }, VOICE_PIECE);

for (const scheme of ['light', 'dark']) {
  const label = scheme === 'light' ? 'clair' : 'sombre';
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: scheme, locale: 'fr-FR' });
  await context.addInitScript((s) => {
    try {
      localStorage.setItem('meeshy.scheme', s);
    } catch {
      /* navigation privée : le schéma tient pour la page seule. */
    }
  }, scheme);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error?.message ?? error)));
  const chrono = await pausedChronology(page, { time: INSTANT });
  await page.goto(`${served.base}/c/c-live`, { waitUntil: 'load' });

  const connected = await chrono.factBefore(chrono.now() + CONNECT_BUDGET_MS, async () => (await page.evaluate(() => window.__meeshyFixturesConnectedAt ?? null)) !== null);
  if (!expect(connected, `${label} : le bouchon temps réel est connecté, la chronologie de c-live a commencé`)) {
    await context.close();
    continue;
  }
  const origin = (await page.evaluate(() => window.__meeshyFixturesConnectedAt)) - INSTANT.getTime();

  await chrono.advanceTo(origin + BURST_AT_MS - SETTLE_MS);
  await chrono.advanceTo(origin + BURST_END_MS + SETTLE_MS);
  const burst = await page.evaluate(() => document.querySelectorAll('[data-message^="live-suite-"]').length);
  const filled = await scrollState(page);
  expect(burst === 12 && filled.height > filled.client, `${label} : les douze mots de Kwame sont arrivés et le fil défile (${burst} reçus, ${filled.height} pour ${filled.client})`);
  expect(filled.top + filled.client >= filled.height - 2, `${label} : le lecteur, resté en bas, y est toujours (${filled.top} + ${filled.client} sur ${filled.height})`);

  await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
  await page.mouse.wheel(0, -filled.height);
  /* La molette défile au compositeur, en temps MURAL : l'horloge truquée ne la fait pas
     avancer. On attend le fait (un sondage réel, `await-fact.mjs`), jamais une durée. */
  await awaitCondition(page, () => (document.getElementById('contenu')?.scrollTop ?? 0) < 4);
  await chrono.advanceBy(SETTLE_MS);
  const raised = await scrollState(page);
  expect(raised.top + raised.client < raised.height - 200, `${label} : le lecteur a remonté le fil (${raised.top} sur ${raised.height})`);

  await chrono.advanceTo(origin + VOICE_AT_MS + SETTLE_MS);
  const voiced = await pillState(page);
  expect(voiced.pill && voiced.voice && voiced.ring, `${label} : le vocal arrivé sous la fenêtre met l'anneau audio dans la pastille (${JSON.stringify(voiced)})`);
  expect(voiced.call === null, `${label} : avant l'appel, la pastille ne montre aucun glyphe d'appel`);
  await capture(page, `pastille-vocal-${label}`);

  const before = await scrollState(page);
  await page.locator(`[data-scroll-voice="${VOICE_PIECE}"] button`).first().click();
  await chrono.advanceBy(SETTLE_MS);
  const listening = await pillState(page);
  const after = await scrollState(page);
  expect(listening.playing, `${label} : toucher l'anneau lance le vocal (${listening.ringLabel})`);
  expect(Math.abs(after.top - before.top) <= 1, `${label} : toucher l'anneau ne fait pas défiler le fil (${before.top} → ${after.top})`);
  await page.locator(`[data-scroll-voice="${VOICE_PIECE}"] button`).first().click();
  await chrono.advanceBy(SETTLE_MS);

  await chrono.advanceTo(origin + CALL_AT_MS + SETTLE_MS);
  const called = await pillState(page);
  expect(called.pill && called.call === 'audio', `${label} : l'appel manqué arrivé ensuite met le glyphe de l'appel dans la pastille (${JSON.stringify(called)})`);
  expect(called.callTint.includes('error'), `${label} : manqué, le glyphe est rouge (${called.callTint})`);
  expect(!called.voice, `${label} : le dernier arrivé est l'appel, l'anneau du vocal a quitté la pastille`);
  await capture(page, `pastille-appel-${label}`);

  expect(errors.length === 0, `${label} : aucune erreur de page${errors.length === 0 ? '' : ` — ${errors.join(' | ')}`}`);
  await context.close();
}

await browser.close();
await served.close();

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :\n${failures.map((what) => `    · ${what}`).join('\n')}\n`);
  process.exit(1);
}
console.log('\n  La pastille de retour en bas, au navigateur : le vocal arrivé sous la fenêtre s’y écoute sans faire défiler, puis l’appel manqué y montre son glyphe, en clair et en sombre.\n');
