#!/usr/bin/env node
/**
 * ON PARTAGE SON ÉCRAN PENDANT UN APPEL (#8063).
 *
 * Les témoins `bun test` prouvent les LOIS du moteur (la piste remplacée sur
 * chaque lien, l'annonce, la caméra rendue) avec des doublures de WebRTC. Aucun
 * ne prouve que l'écran ARRIVE à l'autre bout : une renégociation ratée en
 * appel vocal (la ligne vidéo ne faisait que recevoir), un `replaceTrack` sur
 * le mauvais émetteur, une vidéo rognée chez le receveur les laissent tous
 * verts. Ce gate les mesure dans un navigateur réel, sur le `dist` construit
 * (source fixtures), avec un PAIR qui décroche vraiment (`fixtures-call-peer.ts`,
 * une `RTCPeerConnection` dans la page, armée par `meeshy.fixtures.callPeer`)
 * et un `getDisplayMedia` simulé (un canevas animé — le sélecteur d'écran du
 * navigateur ne s'ouvre pas sans tête), dans les DEUX schémas et aux deux
 * gabarits (390 × 844, 320 × 568) :
 *
 *  1. un appel VOCAL se connecte au pair ;
 *  1 bis. glisser l'écran vers le bas (#9096) : un petit glissé le laisse en
 *     place, un glissé aux trois quarts le réduit en pastille, qui le rend ;
 *  2. le bouton « Partager l’écran » est offert, cible de 44, derrière le (…)
 *     de la pilule qui déplie les actions (#8391) ;
 *  3. le toucher annonce le partage, et le pair DÉCODE des images de l'écran
 *     (la renégociation d'un appel vocal a eu lieu) ; l'appel se réduit en
 *     capsule rouge « Arrêter » (#16664), qui rend l'appel : la pastille « Écran
 *     partagé » s'affiche, le bouton est enfoncé ;
 *  4. « Arrêter le partage » du navigateur (fin de la piste) arrête le partage
 *     et l'annonce — l'appel reste vocal ;
 *  5. la caméra allumée, un partage puis son arrêt par « Arrêter » de la
 *     capsule rendent la caméra ;
 *  6. le pair partage à son tour : son écran s'affiche en grand, ENTIER
 *     (`object-fit: contain`), des images arrivent, sous la bannière « Écran de
 *     Nadia Benali » (#24123) ; réduit en bulle, puis dans l'image dans
 *     l'image, il reste ENTIER (#8164) ; son arrêt rend l'écran d'appel ;
 *  7. sans `getDisplayMedia` (la WebView de la coque Android, Safari iOS),
 *     aucun bouton ne promet le partage — mais la RÉCEPTION n'en dépend pas :
 *     dans un appel VOCAL où personne n'a allumé de caméra, l'écran du pair
 *     s'affiche en grand, entier, sous sa bannière, puis on revient au portrait ;
 *  8. aucune erreur de page.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';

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

const TAP_FLOOR = 44;
const SHARE = '[data-call-screen-share]';
const PEER_NAME = 'Nadia Benali';

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const appears = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
const until = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
/** L'écran d'appel et la capsule s'échangent en mouvement (S1.7, S2.1, #17774) : on ne mesure qu'une fois la vue qui repart démontée et plus aucune animation Web finie en cours (une pulsation sans fin ne se termine jamais : elle n'est pas attendue). */
/* Le départ de l'écran relâché se lit une fois qu'il EXISTE — l'écran porte `data-leaving` et ses animations — jamais après un délai parié sur la vitesse de la machine (#7176). */
const departureFrames = (page) =>
  page
    .waitForFunction(() => (document.querySelector('[data-call-screen][data-leaving]')?.getAnimations().length ?? 0) > 0, undefined, { timeout: 2000 })
    .then(
      () => page.evaluate(() => document.querySelector('[data-call-screen][data-leaving]')?.getAnimations().filter((animation) => !(animation instanceof CSSTransition)).map((animation) => String(animation.effect?.getKeyframes()[0]?.transform ?? '')) ?? null),
      () => null,
    );
const swapped = (page) => page.waitForFunction(() => document.querySelector('[data-leaving][data-call-screen], [data-leaving][data-call-pill-bar]') === null && document.getAnimations().every((animation) => animation instanceof CSSTransition || !(animation.timeline instanceof DocumentTimeline) || animation.playState !== 'running' || animation.effect?.getComputedTiming().endTime === Infinity), undefined, { timeout: 5000 }).then(() => true, () => false);

/* Le pair est armé, et getDisplayMedia rend un canevas animé : ce qu'un écran enverrait. */
const ARM_PEER_AND_DISPLAY = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    let tick = 0;
    setInterval(() => {
      context.fillStyle = '#0f766e';
      context.fillRect(0, 0, 1280, 720);
      context.fillStyle = '#ffffff';
      context.font = 'bold 72px sans-serif';
      context.fillText(`Mon écran ${tick++}`, 80, 360);
    }, 100);
    const stream = canvas.captureStream(10);
    window.__gateDisplayTrack = stream.getVideoTracks()[0];
    return stream;
  };
};

const WITHOUT_DISPLAY = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  delete MediaDevices.prototype.getDisplayMedia;
};

const peerToggles = (page) => page.evaluate(() => window.__meeshyFixtureCallPeer?.toggles ?? []);
const peerFrames = (page) => page.evaluate(() => window.__meeshyFixtureCallPeer?.videoFrames() ?? 0);

/** Les images que le pair décode AUGMENTENT : l'écran lui arrive, maintenant. */
const peerReceives = async (page) => {
  const before = await peerFrames(page);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await page.waitForTimeout(300);
    if ((await peerFrames(page)) > before + 3) return true;
  }
  return false;
};

/** Les rails glissent (300 ms) : on mesure et on touche posés, jamais en route (#17327). */
const railsSettled = (page) => auRepos(page, { selecteur: '[data-call-screen]' });

/**
 * Les actions vivent derrière le (…) de la pilule (#8391), qui les déplie
 * s'il ne l'a pas déjà fait. En vidéo, aucune attente n'efface les commandes
 * (#8988) : seul un toucher sur la scène les range.
 */
const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await railsSettled(page);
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
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ]) {
      const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
      const slug = `${scheme}-${width}x${height}`;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
      await context.addInitScript(ARM_PEER_AND_DISPLAY);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      try {
        // ------------------------------------------------ 1. un appel vocal connecté
        check(await startConnectedAudioCall(page), `${label} : l'appel vocal se connecte au pair`);

        // ------------------------------------------------ 1 bis. glisser vers le bas réduit l'appel (#9096)
        check((await page.getAttribute('[data-call-screen]', 'data-call-swipe-down')) === 'ready', `${label} : en duo connecté, l'écran d'appel se glisse vers le bas`);
        const drag = async (distance) => {
          const x = Math.round(width / 2);
          const y = Math.round(height * 0.25);
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x, y + distance / 2, { steps: 8 });
          await page.mouse.move(x, y + distance, { steps: 8 });
          const held = await page.evaluate(() => {
            const screen = document.querySelector('[data-call-screen]');
            return screen === null ? null : { swipe: screen.getAttribute('data-call-swipe-down'), transform: screen.style.transform };
          });
          await page.waitForTimeout(150);
          await page.mouse.up();
          /* Relâché assez loin, l'écran repart en se contractant LÀ OÙ le doigt l'a laissé (#17774) : son départ part de la translation du glissé, jamais d'un retour en haut. */
          const released = await departureFrames(page);
          return { from: [x, y], distance, held, released };
        };
        await drag(30);
        await page.waitForTimeout(300);
        check((await page.$('[data-call-screen="connected"]')) !== null && (await page.$('[data-call-pill-bar]')) === null, `${label} : un toucher ou un petit glissé laisse l'écran d'appel en place`);
        /* #24161 — dans la conversation de l'appel vocal, le bandeau qui arrive ne se montre à AUCUNE image : son
           mouvement d'arrivée joue l'opacité, qui passerait au-dessus de son effacement. Relevé à chaque image. */
        await page.evaluate(() => {
          const seen = { shown: 0, frames: 0, on: true };
          const tick = () => {
            const bar = document.querySelector('[data-call-pill-bar]');
            const style = bar === null ? null : getComputedStyle(bar);
            if (style !== null && style.visibility !== 'hidden' && Number(style.opacity) > 0.01) seen.shown += 1;
            seen.frames += 1;
            if (seen.on) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          window.__pillInThread = seen;
        });
        const swiped = await drag(Math.min(280, height - Math.round(height * 0.25) - 20));
        check(swiped.held?.swipe === 'dragging' && swiped.held.transform !== '', `${label} : pendant le glissé, l'écran suit le pointeur — aucun glisser-déposer du navigateur ne l'annule (${JSON.stringify(swiped.held)})`);
        /* Monté, pas visible : dans la conversation de l'appel vocal, le bandeau est effacé (#24161). */
        const reduced = await page.waitForSelector('[data-call-pill-bar]', { state: 'attached', timeout: 3000 }).then(() => true, () => false);
        check(reduced, `${label} : glissé aux trois quarts et relâché, l'appel se réduit — ${JSON.stringify(swiped)}`);
        check(swiped.released?.some((from) => /matrix|translate/.test(from)) === true, `${label} : relâché, l'écran se contracte depuis la place où le doigt l'a laissé, sans sauter en haut (${JSON.stringify(swiped.released)})`);
        check(await swapped(page), `${label} : l'échange se termine — la vue qui repart est démontée, aucun mouvement fini ne court encore`);
        check((await page.$('[data-call-screen]')) === null, `${label} : réduit, l'écran d'appel a quitté le plein écran`);
        await capture(page, `glisse-reduit-${slug}`);
        if (reduced) {
          /* #24161 — vocal réduit DANS sa conversation : ni bandeau visible ni vignette, le compteur de l'en-tête y ramène. */
          check(await page.$eval('[data-call-pill-bar]', (el) => getComputedStyle(el).opacity === '0' && getComputedStyle(el).visibility === 'hidden' && el.inert).catch(() => false), `${label} : dans la conversation de l'appel vocal, le bandeau s'efface`);
          const arrival = await page.evaluate(() => {
            window.__pillInThread.on = false;
            return window.__pillInThread;
          });
          check(arrival.shown === 0, `${label} : le bandeau ne paraît à aucune image de son arrivée dans la conversation de l'appel (${arrival.shown}/${arrival.frames})`);
          await page.click('[data-thread-call="return"]');
          check(await appears(page, '[data-call-screen="connected"]'), `${label} : le compteur de l'en-tête rend l'écran d'appel`);
        }

        // ------------------------------------------------ 2. le bouton
        await openActions(page);
        const share = page.locator(SHARE);
        check((await share.count()) === 1 && (await share.getAttribute('aria-label')) === 'Partager l’écran', `${label} : « Partager l’écran » est offert`);
        const box = await share.boundingBox();
        check(box !== null && box.height >= TAP_FLOOR && box.width >= TAP_FLOOR, `${label} : le bouton fait au moins ${TAP_FLOOR} (${JSON.stringify(box && [Math.round(box.width), Math.round(box.height)])})`);

        // ------------------------------------------------ 3. partager
        await share.click();
        check(await appears(page, '[data-call-pill-bar][data-call-pill-sharing] [data-call-pill-stop-share]'), `${label} : partager réduit l'appel en capsule « Arrêter » (#16664)`);
        await capture(page, `partage-capsule-${slug}`);
        await page.click('[data-call-pill-bar] button[aria-label="Revenir à l’appel"]');
        check(await appears(page, '[data-call-screen-share-banner] [data-call-screen-share-stop]'), `${label} : le bandeau « Écran partagé · Arrêter » s'affiche sous l'en-tête (P16.4)`);
        check(await swapped(page), `${label} : l'échange se termine — la vue qui repart est démontée, aucun mouvement fini ne court encore`);
        const shareStop = await page.locator('[data-call-screen-share-stop]').boundingBox();
        check(shareStop !== null && shareStop.height >= TAP_FLOOR, `${label} : « Arrêter » fait au moins ${TAP_FLOOR} de haut (${JSON.stringify(shareStop && Math.round(shareStop.height))})`);
        await openActions(page);
        check((await share.getAttribute('aria-pressed')) === 'true' && (await share.getAttribute('aria-label')) === 'Arrêter le partage d’écran', `${label} : le bouton devient « Arrêter le partage d’écran », enfoncé`);
        check((await peerToggles(page)).some((t) => t.event === 'call:toggle-screen' && t.enabled), `${label} : le partage est annoncé (call:toggle-screen)`);
        check(await peerReceives(page), `${label} : le pair décode l'écran partagé (renégociation d'un appel vocal)`);
        await capture(page, `partage-emis-${slug}`);

        // ------------------------------------------------ 4. fin système de la piste
        await page.evaluate(() => {
          const track = window.__gateDisplayTrack;
          track.stop();
          track.dispatchEvent(new Event('ended'));
        });
        const stopped = await page.waitForSelector('[data-call-screen-share-banner]', { state: 'detached', timeout: 5000 }).then(() => true, () => false);
        check(stopped && (await share.getAttribute('aria-pressed')) === 'false', `${label} : « Arrêter le partage » du navigateur arrête le partage`);
        const toggles = await peerToggles(page);
        check(toggles.at(-1)?.event === 'call:toggle-screen' && toggles.at(-1)?.enabled === false, `${label} : la fin du partage est annoncée`);
        check((await page.locator('button[aria-label="Activer la caméra"]').count()) === 1 && (await page.$('[data-call-screen="connected"]')) !== null, `${label} : l'appel reste vocal et connecté`);

        // ------------------------------------------------ 5. la caméra revient
        await openActions(page);
        await page.click('button[aria-label="Activer la caméra"]');
        await appears(page, 'button[aria-label="Couper la caméra"]');
        await openActions(page);
        await share.click();
        await appears(page, '[data-call-pill-stop-share]');
        await page.click('[data-call-pill-bar] button[aria-label="Revenir à l’appel"]');
        await appears(page, '[data-call-screen-share-banner]');
        await openActions(page);
        check(await page.locator('button[aria-label="Couper la caméra"], button[aria-label="Activer la caméra"]').first().isDisabled(), `${label} : la caméra ne se rallume pas par-dessus un partage`);
        await page.click('[data-call-screen] button[aria-label="Réduire"]');
        await page.click('[data-call-pill-stop-share]');
        await page.click('[data-call-pill-bar] button[aria-label="Revenir à l’appel"]');
        await openActions(page);
        check(await appears(page, 'button[aria-label="Couper la caméra"][aria-pressed="true"]:not([disabled])'), `${label} : arrêter le partage rend la caméra qui tournait`);
        await openActions(page);
        await page.click('button[aria-label="Couper la caméra"]');
        await appears(page, 'button[aria-label="Activer la caméra"]');

        // ------------------------------------------------ 6. le pair partage
        await page.evaluate(() => window.__meeshyFixtureCallPeer?.share());
        check(await appears(page, '[data-call-shared-screen] video'), `${label} : l'écran du pair prend la scène`);
        const fit = await page.$eval('[data-call-shared-screen] video', (video) => getComputedStyle(video).objectFit).catch(() => null);
        check(fit === 'contain', `${label} : l'écran partagé s'affiche ENTIER (object-fit ${fit})`);
        check(await until(page, () => (document.querySelector('[data-call-shared-screen] video')?.videoWidth ?? 0) > 0), `${label} : des images de l'écran du pair arrivent`);
        const banner = await page.$eval('[data-call-screen-banner]', (el) => el.textContent ?? '').catch(() => '');
        check(banner === `Écran de ${PEER_NAME}`, `${label} : la bannière nomme celui qui partage (« ${banner} »)`);
        await capture(page, `partage-recu-${slug}`);
        /* #24161 — l'écran du pair est à regarder : réduire rend la vignette, sans passer par le bandeau. */
        await page.click('[data-call-screen] button[aria-label="Réduire"]');
        const bubbleFit = await page.waitForSelector('[data-call-bubble] video', { timeout: 5000 }).then((video) => video.evaluate((el) => getComputedStyle(el).objectFit), () => null);
        check(bubbleFit === 'contain', `${label} : réduit en bulle, l'écran partagé reste ENTIER (object-fit ${bubbleFit})`);
        await capture(page, `partage-recu-bulle-${slug}`);
        await page.click('[data-call-bubble-body]');
        check(await appears(page, '[data-call-shared-screen] video'), `${label} : toucher la bulle rend l'écran partagé en grand`);
        await page.evaluate(() => window.__meeshyFixtureCallPeer?.stopShare());
        const back = await page.waitForSelector('[data-call-shared-screen]', { state: 'detached', timeout: 5000 }).then(() => true, () => false);
        check(back && (await page.$('[data-call-screen="connected"]')) !== null, `${label} : la fin du partage du pair rend l'écran d'appel`);

        await openActions(page);
        await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
      } catch (error) {
        failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
      }
      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
      await context.close();
    }
  }

  // ------------------------------------------------ 7. sans getDisplayMedia
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
  await context.addInitScript(WITHOUT_DISPLAY);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  check(await startConnectedAudioCall(page), 'sans getDisplayMedia : l’appel VOCAL se connecte (aucune caméra, d’aucun côté)');
  await openActions(page);
  check((await page.$(SHARE)) === null, 'sans getDisplayMedia (coque Android, Safari iOS) : aucun bouton ne promet le partage');
  // La RÉCEPTION ne dépend d'aucune capacité d'émission : le pair partage, l'écran s'affiche.
  await page.evaluate(() => window.__meeshyFixtureCallPeer?.share());
  check(await appears(page, '[data-call-shared-screen] video'), 'sans getDisplayMedia : l’écran partagé du pair prend la scène dans un appel vocal');
  const fitNoDisplay = await page.$eval('[data-call-shared-screen] video', (video) => getComputedStyle(video).objectFit).catch(() => null);
  check(fitNoDisplay === 'contain', `sans getDisplayMedia : l’écran reçu s’affiche ENTIER (object-fit ${fitNoDisplay})`);
  check(await until(page, () => (document.querySelector('[data-call-shared-screen] video')?.videoWidth ?? 0) > 0), 'sans getDisplayMedia : des images de l’écran du pair arrivent');
  const bannerNoDisplay = await page.$eval('[data-call-screen-banner]', (el) => el.textContent ?? '').catch(() => '');
  check(bannerNoDisplay === `Écran de ${PEER_NAME}`, `sans getDisplayMedia : la bannière nomme celui qui partage (« ${bannerNoDisplay} »)`);
  await capture(page, 'partage-recu-sans-getDisplayMedia');
  await page.evaluate(() => window.__meeshyFixtureCallPeer?.stopShare());
  check(await page.waitForSelector('[data-call-shared-screen]', { state: 'detached', timeout: 5000 }).then(() => true, () => false), 'sans getDisplayMedia : la fin du partage rend le portrait de l’appel vocal');
  check(errors.length === 0, `sans getDisplayMedia : aucune erreur de page — ${JSON.stringify(errors)}`);
  await context.close();
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`    · ${f}`);
  process.exit(1);
}
console.log('\n  On partage son écran pendant un appel : il arrive entier chez le pair, et l’appel retombe sur la caméra ou la voix.\n');
