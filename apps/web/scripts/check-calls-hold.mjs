#!/usr/bin/env node
/**
 * « EN ATTENTE » QUAND LE SYSTÈME REPREND LE MICRO (#18397, décision #18227).
 *
 * Les témoins `bun test` (`lib/calls/engine-hold.test.ts`) prouvent la loi du
 * moteur avec des doublures de pistes. Aucun ne prouve qu'une VRAIE piste de
 * Chromium qui passe muette est écoutée, que la pastille monte dans la pile du
 * haut de l'écran réel, ni que le pair reçoit l'annonce. Ce gate joue l'attente
 * dans un navigateur réel, sur le `dist` construit, avec le pair qui décroche
 * (`fixtures-call-peer.ts`), en clair et en sombre (390 × 844).
 *
 * Le navigateur seul peut rendre une piste muette (appel GSM, alarme) : le gate
 * fait ce qu'il fait — `muted` passe à vrai, puis `mute` est émis ; `unmute`
 * l'inverse.
 *
 *  1. un appel vocal se connecte au pair, la caméra s'allume ;
 *  2. la piste du micro passe muette : « En attente » monte dans la pile, le
 *     pair reçoit `call:toggle-video { enabled: false }` ;
 *  3. elle reprend : « En attente » repart, le pair reçoit `enabled: true` ;
 *  4. de nouveau en attente, la caméra s'éteint (permis), puis se rallumer est
 *     refusé : la plaque dit « Vidéo indisponible pendant la mise en attente de
 *     l’appel » et la caméra reste éteinte ;
 *  5. un appel vidéo décroché micro DÉJÀ muet (appel GSM en cours, #26039) :
 *     « En attente » dès la connexion, le pair reçoit `enabled: false`, et tout
 *     repart quand le micro est rendu ;
 *  6. aucune erreur de page.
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

const HOLD = '[data-call-banner-stack] [data-call-hold]';
const PLAQUE = '[data-call-control-pill] [data-call-plaque="controls.notice"] [data-call-plaque-words]';

const appears = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
const attached = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout, state: 'attached' }).then(() => true, () => false);
const detached = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout, state: 'detached' }).then(() => true, () => false);
const until = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);

/* Le pair est armé ; getUserMedia retient chaque piste rendue. */
const ARM_PEER_AND_CAPTURE = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  const probe = { tracks: [] };
  window.__gateCapture = probe;
  const original = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
    const stream = await original.call(this, constraints);
    if (probe.micTaken === true) for (const track of stream.getAudioTracks()) Object.defineProperty(track, 'muted', { configurable: true, get: () => true });
    probe.tracks.push(...stream.getTracks());
    return stream;
  };
};

/** La dernière piste vivante du micro devient muette (ou la redevient pas) comme le navigateur le fait : l'état, puis l'événement. */
const systemMute = (page, muted) =>
  page.evaluate((value) => {
    const track = [...window.__gateCapture.tracks].reverse().find((candidate) => candidate.kind === 'audio' && candidate.readyState === 'live');
    if (track === undefined) return false;
    Object.defineProperty(track, 'muted', { configurable: true, get: () => value });
    track.dispatchEvent(new Event(value ? 'mute' : 'unmute'));
    return true;
  }, muted);

const lastVideoToggle = (page) => page.evaluate(() => (window.__meeshyFixtureCallPeer?.toggles ?? []).filter((toggle) => toggle.event === 'call:toggle-video').at(-1)?.enabled ?? null);
const peerVideo = (page, enabled) => until(page, (wanted) => (window.__meeshyFixtureCallPeer?.toggles ?? []).filter((toggle) => toggle.event === 'call:toggle-video').at(-1)?.enabled === wanted, enabled);
const plaque = (page, text) => until(page, ([selector, words]) => document.querySelector(selector)?.textContent === words, [PLAQUE, text]);
const holdSays = (page, text) => until(page, ([selector, words]) => document.querySelector(selector)?.textContent === words, [HOLD, text]);

const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await auRepos(page, { selecteur: '[data-call-screen]' });
};

const startConnectedCall = async (page, kind = 'Appel vocal', { micTaken = false } = {}) => {
  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row] a');
  const first = await page.$eval('[data-row]', (el) => el.getAttribute('data-row'));
  await page.click(`[data-row="${first}"] a`);
  await page.waitForURL(`**/c/${first}`);
  await page.evaluate((taken) => (window.__gateCapture.micTaken = taken), micTaken);
  await page.click('[data-thread-call="menu"]');
  await page.getByRole('menuitem', { name: kind }).click();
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
      // ------------------------------------------------ 1. un appel connecté, caméra allumée
      check(await startConnectedCall(page), `${label} : l'appel vocal se connecte au pair`);
      await openActions(page);
      await page.click('button[aria-label="Activer la caméra"]');
      check(await appears(page, 'button[aria-label="Couper la caméra"]'), `${label} : la caméra s'allume`);
      check(await peerVideo(page, true), `${label} : le pair apprend la caméra allumée`);
      check((await page.$(HOLD)) === null, `${label} : sans attente, « En attente » ne se montre pas`);

      // ------------------------------------------------ 2. le système reprend le micro
      check(await systemMute(page, true), `${label} : la piste du micro passe muette`);
      check(await attached(page, HOLD), `${label} : « En attente » monte dans la pile du haut`);
      check(await holdSays(page, 'En attente'), `${label} : la pastille dit « En attente »`);
      check((await page.getAttribute(HOLD, 'role')) === 'status', `${label} : annoncée poliment (role="status")`);
      check(await peerVideo(page, false), `${label} : le pair reçoit call:toggle-video enabled false`);

      // ------------------------------------------------ 3. il le rend
      check(await systemMute(page, false), `${label} : la piste du micro reprend`);
      check(await detached(page, HOLD), `${label} : « En attente » repart`);
      check(await peerVideo(page, true), `${label} : le pair reçoit call:toggle-video enabled true`);

      // ------------------------------------------------ 4. rallumer la caméra pendant l'attente est refusé
      check(await systemMute(page, true), `${label} : de nouveau en attente`);
      check(await attached(page, HOLD), `${label} : « En attente » revient`);
      await openActions(page);
      await page.click('button[aria-label="Couper la caméra"]');
      check(await appears(page, 'button[aria-label="Activer la caméra"]'), `${label} : l'éteindre pendant l'attente reste permis`);
      await page.click('button[aria-label="Activer la caméra"]');
      check(await plaque(page, 'Vidéo indisponible pendant la mise en attente de l’appel'), `${label} : « Vidéo indisponible pendant la mise en attente de l’appel »`);
      check((await page.$('button[aria-label="Activer la caméra"]')) !== null, `${label} : la caméra reste éteinte`);
      check((await lastVideoToggle(page)) === false, `${label} : le pair ne reçoit aucune vidéo`);
      check(await systemMute(page, false), `${label} : la piste du micro reprend`);
      check(await detached(page, HOLD), `${label} : « En attente » repart`);

      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');

      // ------------------------------------------------ 5. micro déjà repris au décroché (#26039)
      check(await startConnectedCall(page, 'Appel vidéo', { micTaken: true }), `${label} : un appel vidéo se connecte micro déjà repris`);
      check(await attached(page, HOLD), `${label} : « En attente » dès la connexion`);
      check(await holdSays(page, 'En attente'), `${label} : la pastille dit « En attente » dès la connexion`);
      check(await peerVideo(page, false), `${label} : le pair reçoit call:toggle-video enabled false dès la connexion`);
      check(await systemMute(page, false), `${label} : le micro est rendu`);
      check(await detached(page, HOLD), `${label} : « En attente » repart`);
      check(await peerVideo(page, true), `${label} : le pair retrouve la vidéo`);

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
console.log('\n  Quand le système reprend le micro, l’appel se dit « En attente », la vidéo se suspend pour le pair, et tout repart à son retour.\n');
