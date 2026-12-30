#!/usr/bin/env node
/**
 * UN APPEL EN COURS NE REMONTE PAS SON ÉTAGE QUAND LA COQUILLE SE REPEINT
 * (#25672, suite de #25590).
 *
 * L'étage d'appel (`call-stage-layer.tsx`) est un chunk à part, servi par
 * `retryableView` (`call-layer.tsx`). Avant #25671, l'hôte recalculait à
 * CHAQUE rendu le composant servi (`loaded ?? Lazy`) : monté pendant que le
 * chunk arrivait, il servait `lazy()` ; le chunk arrivé, le rendu suivant de
 * la coquille lui faisait servir le MODULE — un autre type d'élément, donc,
 * sous Preact, un étage démonté puis remonté en plein appel : `<dialog>` neuf,
 * état local perdu. Le témoin `call-layer-stage.test.tsx` tourne sous React 19
 * et ne rougit pas sans le correctif ; ce gate le prouve sur le `dist`
 * construit (Preact réel), en clair et en sombre, à 390 × 844, sous horloge en
 * pause (`paused-chronology.mjs`) — le gate seul fait avancer le temps :
 *
 *  1. le chunk de l'étage est RETENU (`page.route`) ; un appel vocal part du
 *     fil : la coquille monte l'étage pendant que son code manque, et le
 *     secours « Raccrocher » paraît une fois le retard d'une seconde passé ;
 *  2. le chunk libéré, l'étage se peint, l'appel se connecte (le pair des
 *     fixtures décroche) et un toucher sur la scène range les commandes —
 *     un état LOCAL de l'écran (`useCallChrome`) ;
 *  3. le retour réduit l'appel sans changer l'écran dessous (#18314) : le fil
 *     de l'appel offre « Revenir à l'appel » dans son en-tête ;
 *  4. on navigue (retour à la liste, où la capsule paraît, puis en avant) : la
 *     coquille se repeint deux fois, et « Revenir à l'appel » le rouvre ;
 *  5. c'est le MÊME `<dialog data-call-stage>` (marqué avant la navigation), un
 *     seul étage a jamais été inséré dans la page (`MutationObserver` posé
 *     avant le premier script), et l'appel continue ;
 *  6. aucune erreur de page.
 *
 * Mutation qui le fait rougir : rendre `createElement(loaded ?? Lazy)` dans
 * `RetryableViewHost` au lieu de l'état fixé au montage.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { readChunkManifest } from './lib/chunk-manifest.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { pausedChronology } from './lib/paused-chronology.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });

const failures = [];
const check = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else failures.push(what);
};

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

/* Reconnu par son nom, lu dans le manifeste de construction : l'URL n'en porte que l'empreinte (#25747). */
const STAGE_NAME = /\/assets\/call-stage-layer-[^/]*\.js(\?|$)/;
const stageManifest = readChunkManifest(DIST);
const isStageChunk = (url) => STAGE_NAME.test(stageManifest.designateUrl(String(url)));
/** Une seconde de retard (`lateAfterMs` de la couche) fait paraître le secours : le budget simulé le couvre largement. */
const RESCUE_BUDGET_MS = 4000;
/** L'étage, l'écran puis la connexion au pair : des chunks et un échange WebRTC, sous un plafond simulé généreux. */
const CONNECT_BUDGET_MS = 20_000;
const SETTLE_BUDGET_MS = 3000;

/* Avant le premier script : chaque `<dialog data-call-stage>` inséré dans la page est compté. */
const WATCH_STAGES = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  window.__stageMounts = [];
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const stages = node.matches('[data-call-stage]') ? [node] : [...node.querySelectorAll('[data-call-stage]')];
        for (const stage of stages) if (!window.__stageMounts.includes(stage)) window.__stageMounts.push(stage);
      }
    }
  }).observe(document, { childList: true, subtree: true });
};

const present = (page, selector) => async () => (await page.$(selector)) !== null;

const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const scheme of ['light', 'dark']) {
    const label = scheme === 'light' ? 'clair' : 'sombre';
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(WATCH_STAGES);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    /* Le chunk de l'étage attend que le gate le libère ; la chronologie ne l'attend pas (`held`). */
    const heldRoutes = [];
    let releaseStage = false;
    await page.route(isStageChunk, (route) => (releaseStage ? route.continue() : heldRoutes.push(route)));
    const chrono = await pausedChronology(page, { time: INSTANT, held: (request) => !releaseStage && isStageChunk(request.url()) });
    const within = (budgetMs, fact) => chrono.factBefore(chrono.now() + budgetMs, fact);

    try {
      // ------------------------------------------------ 1. l'étage monté pendant que son code manque
      await page.goto(`${BASE}/chats`, { waitUntil: 'commit' });
      check(await within(CONNECT_BUDGET_MS, present(page, '[data-row] a')), `${label} : la liste paraît`);
      const first = await page.$eval('[data-row]', (row) => row.getAttribute('data-row'));
      await page.click(`[data-row="${first}"] a`);
      check(await within(SETTLE_BUDGET_MS, present(page, '[data-thread-call="menu"]')), `${label} : le fil de « ${first} » paraît`);
      await page.click('[data-thread-call="menu"]');
      check(await within(SETTLE_BUDGET_MS, present(page, '[role="menuitem"]')), `${label} : le menu d'appel s'ouvre`);
      await page.getByRole('menuitem', { name: 'Appel vocal' }).click();
      const rescued = await within(RESCUE_BUDGET_MS, present(page, '[data-call-stage-rescue] [data-call-rescue]'));
      check(heldRoutes.length > 0, `${label} : le chunk de l'étage a été demandé puis retenu (${heldRoutes.length})`);
      check(rescued && (await page.$('[data-call-stage]')) === null, `${label} : l'étage est monté pendant que son code manque — le secours « Raccrocher » tient sa place`);
      await capture(page, `etage-secours-${scheme}`);

      // ------------------------------------------------ 2. le chunk arrive, l'appel se connecte, les commandes se rangent
      releaseStage = true;
      for (const route of heldRoutes.splice(0)) await route.continue();
      check(await within(CONNECT_BUDGET_MS, present(page, '[data-call-screen="connected"]')), `${label} : le chunk libéré, l'étage se peint et l'appel se connecte`);
      check((await page.$('[data-call-stage-rescue]')) === null, `${label} : le secours se retire une fois l'étage peint`);
      await page.$eval('[data-call-stage]', (stage) => {
        stage.__witness = true;
      });
      /* Le toucher se juge sur une scène posée : le pair a pris l'appel et les effets de l'écran ont tourné. */
      check(await within(SETTLE_BUDGET_MS, () => page.evaluate(() => window.__meeshyFixtureCallPeer?.callId() != null)), `${label} : le pair des fixtures a pris l'appel`);
      await chrono.advanceBy(300);
      const { width, height } = page.viewportSize();
      await page.mouse.click(width * 0.3, height * 0.55);
      check(await within(SETTLE_BUDGET_MS, present(page, '[data-call-chrome="hidden"]')), `${label} : un toucher sur la scène range les commandes (état local de l'écran)`);

      const pathIs = (path) => async () => new URL(page.url()).pathname === path;

      // ------------------------------------------------ 3. le retour réduit l'appel, l'écran dessous ne change pas
      await page.goBack({ waitUntil: 'commit' });
      /* La sortie est une animation du navigateur, en temps réel : la fin se lit sur elle, jamais sur l'horloge simulée. */
      await page.evaluate(() => Promise.allSettled((document.querySelector('[data-call-screen]')?.getAnimations() ?? []).map((motion) => motion.finished)));
      check(await within(SETTLE_BUDGET_MS, async () => (await page.$('[data-call-screen]')) === null && (await page.$('[data-thread-call="return"]')) !== null), `${label} : le retour réduit l'appel, le fil offre d'y revenir`);
      check(await pathIs(`/c/${first}`)(), `${label} : l'écran sous l'appel n'a pas changé (${new URL(page.url()).pathname})`);

      // ------------------------------------------------ 4. la coquille se repeint : on navigue pendant l'appel
      await page.goBack({ waitUntil: 'commit' });
      check(await within(SETTLE_BUDGET_MS, pathIs('/chats')), `${label} : la coquille se repeint — retour à la liste pendant l'appel`);
      check(await within(SETTLE_BUDGET_MS, present(page, '[data-call-pill-bar]:not([inert])')), `${label} : sur la liste, la capsule de l'appel paraît`);
      await capture(page, `etage-capsule-${scheme}`);
      await page.goForward({ waitUntil: 'commit' });
      check(await within(SETTLE_BUDGET_MS, pathIs(`/c/${first}`)), `${label} : la coquille se repeint encore — retour au fil`);
      check(await within(SETTLE_BUDGET_MS, present(page, '[data-thread-call="return"]')), `${label} : le fil offre encore de revenir à l'appel`);
      await page.click('[data-thread-call="return"]');
      check(await within(SETTLE_BUDGET_MS, present(page, '[data-call-screen="connected"]')), `${label} : « Revenir à l'appel » rouvre l'écran, l'appel continue`);
      await chrono.advanceBy(500);

      // ------------------------------------------------ 5. le même étage
      const after = await page.evaluate(() => ({ same: document.querySelector('[data-call-stage]')?.__witness === true, mounts: window.__stageMounts.length }));
      check(after.same, `${label} : l'étage garde son identité DOM — le <dialog> marqué avant la navigation est toujours là`);
      check(after.mounts === 1, `${label} : un seul étage a jamais été inséré dans la page (${after.mounts})`);
      await capture(page, `etage-apres-rendu-${scheme}`);

      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
    } finally {
      for (const route of heldRoutes.splice(0)) await route.continue().catch(() => undefined);
      await context.close();
    }
  }
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`    · ${f}`);
  process.exit(1);
}
console.log('\n  Un appel en cours garde son étage quand la coquille se repeint.\n');
