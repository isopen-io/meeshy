#!/usr/bin/env node
/**
 * UN MICRO OU UNE CAMÉRA QUI DISPARAÎT EN COURS D'APPEL EST REPRIS OU DIT COUPÉ (#25568).
 *
 * Les témoins `bun test` (`lib/calls/engine-capture-loss.test.ts`) prouvent la
 * loi du moteur avec des doublures de pistes. Aucun ne prouve qu'une VRAIE
 * piste de Chromium qui se termine (casque débranché, autorisation retirée)
 * est vue, ni que le micro repris PART vraiment vers l'autre : un écouteur posé
 * sur la mauvaise piste, un `replaceTrack` qui ne remplace rien les laissent
 * tous verts. Ce gate joue la perte dans un navigateur réel, sur le `dist`
 * construit, avec le pair qui décroche (`fixtures-call-peer.ts`), en clair et
 * en sombre (390 × 844). `getUserMedia` est enveloppé : il retient les pistes
 * rendues et peut refuser le micro, comme une autorisation retirée.
 *
 *  1. un appel vocal se connecte au pair ;
 *  2. la piste du micro se termine : un micro est redemandé, le pair continue
 *     de RECEVOIR du son, le micro reste ouvert et rien n'est annoncé ;
 *  3. le micro refusé, sa piste se termine : le micro passe à « coupé », le
 *     pair reçoit `call:toggle-audio { enabled: false }` et la plaque dit
 *     « Micro perdu : vous êtes coupé » ;
 *  4. la caméra allumée, sa piste se termine : la caméra s'éteint, le pair
 *     reçoit `call:toggle-video { enabled: false }` et la plaque dit
 *     « Caméra perdue : elle est éteinte » ;
 *  5. aucune erreur de page.
 */
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const failures = [];
const check = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else failures.push(what);
};

const PLAQUE = '[data-call-control-pill] [data-call-plaque="controls.notice"] [data-call-plaque-words]';

const appears = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
const until = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);

/* Le pair est armé ; getUserMedia retient chaque piste rendue et refuse le micro sur demande. */
const ARM_PEER_AND_CAPTURE = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  const probe = { tracks: [], audioAsks: 0, denyAudio: false };
  window.__gateCapture = probe;
  const original = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
    const audio = constraints?.audio !== undefined && constraints.audio !== false;
    if (audio) probe.audioAsks += 1;
    if (audio && probe.denyAudio) throw new DOMException('Permission retirée', 'NotAllowedError');
    const stream = await original.call(this, constraints);
    probe.tracks.push(...stream.getTracks());
    return stream;
  };
};

/** La dernière piste vivante de ce genre se termine comme le fait le navigateur : arrêtée, puis `ended`. */
const lose = (page, kind) =>
  page.evaluate((wanted) => {
    const track = [...window.__gateCapture.tracks].reverse().find((candidate) => candidate.kind === wanted && candidate.readyState === 'live');
    if (track === undefined) return false;
    track.stop();
    track.dispatchEvent(new Event('ended'));
    return true;
  }, kind);

const audioAsks = (page) => page.evaluate(() => window.__gateCapture.audioAsks);
const peerToggles = (page, event) => page.evaluate((name) => (window.__meeshyFixtureCallPeer?.toggles ?? []).filter((toggle) => toggle.event === name), event);
const peerPackets = (page) => page.evaluate(() => window.__meeshyFixtureCallPeer?.audioPackets() ?? 0);

/** Les paquets audio que le pair reçoit AUGMENTENT : le micro lui arrive, maintenant. */
const peerHears = async (page) => {
  const before = await peerPackets(page);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await page.waitForTimeout(300);
    if ((await peerPackets(page)) > before + 10) return true;
  }
  return false;
};

const plaque = (page, text) => until(page, ([selector, words]) => document.querySelector(selector)?.textContent === words, [PLAQUE, text]);

const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await auRepos(page, { selecteur: '[data-call-screen]' });
};

const startConnectedAudioCall = async (page) => {
  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row] a');
  const first = await page.$eval('[data-row]', (el) => el.getAttribute('data-row'));
  await page.click(`[data-row="${first}"] a`);
  await page.waitForURL(`**/c/${first}`);
  await page.click('[data-thread-call="menu"]');
  await page.getByRole('menuitem', { name: 'Appel vocal' }).click();
  return appears(page, '[data-call-screen="connected"]', 15_000);
};

const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const scheme of ['light', 'dark']) {
    const label = `${scheme === 'light' ? 'clair' : 'sombre'} 390×844`;
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER_AND_CAPTURE);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    try {
      // ------------------------------------------------ 1. un appel vocal connecté
      check(await startConnectedAudioCall(page), `${label} : l'appel vocal se connecte au pair`);
      check(await peerHears(page), `${label} : le pair reçoit mon micro`);

      // ------------------------------------------------ 2. le micro perdu est repris
      const asked = await audioAsks(page);
      check(await lose(page, 'audio'), `${label} : la piste du micro se termine`);
      check(await until(page, (before) => window.__gateCapture.audioAsks > before, asked), `${label} : un micro est redemandé`);
      check(await peerHears(page), `${label} : le pair reçoit de nouveau mon micro, sans renégociation`);
      check((await page.$('[data-call-screen] button[aria-label="Couper le micro"]')) !== null, `${label} : le micro repris reste ouvert`);
      check((await peerToggles(page, 'call:toggle-audio')).length === 0, `${label} : la reprise n'annonce rien au pair`);

      // ------------------------------------------------ 3. reprise impossible : coupé et dit
      await page.evaluate(() => void (window.__gateCapture.denyAudio = true));
      check(await lose(page, 'audio'), `${label} : la piste du micro se termine, le micro refusé`);
      check(await appears(page, '[data-call-screen] button[aria-label="Réactiver le micro"]'), `${label} : le micro passe à « coupé »`);
      check((await peerToggles(page, 'call:toggle-audio')).at(-1)?.enabled === false, `${label} : le pair reçoit call:toggle-audio enabled false`);
      check(await plaque(page, 'Micro perdu : vous êtes coupé'), `${label} : « Micro perdu : vous êtes coupé »`);

      // ------------------------------------------------ 4. la caméra perdue s'éteint pour le pair
      await openActions(page);
      await page.click('button[aria-label="Activer la caméra"]');
      check(await appears(page, 'button[aria-label="Couper la caméra"]'), `${label} : la caméra s'allume`);
      check(await lose(page, 'video'), `${label} : la piste de la caméra se termine`);
      check(await appears(page, 'button[aria-label="Activer la caméra"]'), `${label} : la caméra s'éteint`);
      check((await peerToggles(page, 'call:toggle-video')).at(-1)?.enabled === false, `${label} : le pair reçoit call:toggle-video enabled false`);
      check(await plaque(page, 'Caméra perdue : elle est éteinte'), `${label} : « Caméra perdue : elle est éteinte »`);

      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    await context.close();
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
console.log('\n  Un micro perdu est repris ou dit coupé ; une caméra perdue s’éteint pour le pair.\n');
