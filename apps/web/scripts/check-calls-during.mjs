#!/usr/bin/env node
/**
 * CONTINUER À DISCUTER PENDANT L'APPEL (#8046, lot 4 — D5, D9, D10).
 *
 * Les témoins `bun test` du lot prouvent les LOIS : la géométrie de la bulle,
 * le choix d'un périphérique, l'image dans l'image, le remplacement d'une
 * piste. Aucun ne prouve le critère de fin de l'issue — « pendant un appel,
 * on ouvre une autre conversation et on écrit sans couper l'appel » : une
 * couche d'appel qui recouvre le champ d'écriture, une bulle qui disparaît à
 * la navigation, une feuille qui ne se ferme pas au clavier les laissent tous
 * verts. Ce gate les mesure dans un navigateur réel (faux micro et fausse
 * caméra de Chromium), sur le `dist` construit (source fixtures, dont le
 * socket ACCUSE désormais les appels : l'appel reste vivant, il sonne), dans
 * les DEUX schémas et aux deux gabarits (390 × 844, 320 × 568) :
 *
 *  1. un appel vidéo lancé depuis le fil d'une conversation reste VIVANT ;
 *  2. l'en-tête ouvre les périphériques : caméra et micro listés, chaque
 *     choix est un radio de 44 de haut, le focus entre dans la feuille,
 *     Échap la ferme SANS réduire l'appel, et le choix est RETENU sur
 *     l'appareil (`meeshy.call.devices.v1`) ;
 *  3. réduire une vidéo → la vignette ; forcée contre le bord haut elle
 *     devient le bandeau, tiré avec force il redevient la vignette, image par
 *     image (#24161) ; la bulle, qui porte le
 *     portrait de l'autre (il n'envoie pas d'image : jamais ma caméra, P18.3),
 *     son liseré, « nom · état », et trois commandes de 44 ;
 *  4. on revient à la liste, on ouvre une AUTRE conversation : la bulle
 *     survit à la navigation, ne recouvre ni le champ d'écriture ni
 *     « Envoyer », et un message part pendant l'appel ;
 *  4 bis. la bulle prend trois tailles (#8145) — aux touches + et −, à
 *     Ctrl + molette, au pincement de deux doigts — retenues avec sa place ;
 *     à chaque taille, en haut comme en bas de sa course, elle reste
 *     entière à l'écran et ne recouvre ni l'en-tête ni le champ d'écriture ;
 *  4 ter. « Sortie audio » est dans la bulle là où la sortie se
 *     choisit (`setSinkId`, #9097) : la feuille s'ouvre, Échap la ferme et
 *     l'appel reste en bulle ;
 *  5. la bulle se déplace au doigt (clipsée à gauche) et au clavier
 *     (flèche droite), et sa place est retenue ;
 *  6. toucher la bulle rend l'écran d'appel en UN geste ; raccrocher le ferme ;
 *  7. l'image dans l'image, quand le navigateur la sait : le bouton ouvre la
 *     fenêtre (Document PiP) ou l'image d'une vidéo ;
 *  8. aucune erreur de page.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { revealRow } from './lib/reveal-row.mjs';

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
/* Un geste suit le doigt à l'image : au-delà, l'œil voit le saut. Large pour un navigateur sans affichage sur une machine chargée. */
const FRAME_BUDGET_MS = 100;
const DEVICES_KEY = 'meeshy.call.devices.v1';
const BUBBLE_KEY = 'meeshy.call.bubble.v1';
const SENT = 'Je t’écris pendant l’appel';
const WRITE_TO = 'c-deploiement';

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const appears = (page, selector, timeout = 5000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
/** L'écran d'appel et la capsule s'échangent en mouvement (S1.7, S2.1, #17774) : on ne mesure qu'une fois la vue qui repart démontée et plus aucune animation Web finie en cours (une pulsation sans fin ne se termine jamais : elle n'est pas attendue). */
const swapped = (page) => page.waitForFunction(() => document.querySelector('[data-leaving][data-call-screen], [data-leaving][data-call-pill-bar]') === null && document.getAnimations().every((animation) => animation instanceof CSSTransition || !(animation.timeline instanceof DocumentTimeline) || animation.playState !== 'running' || animation.effect?.getComputedTiming().endTime === Infinity), undefined, { timeout: 5000 }).then(() => true, () => false);
const heights = (page, selector) => page.$$eval(selector, (els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);

/** Le centre de l'élément retombe-t-il sur lui (aucune couche d'appel ne le vole) ? */
const hitsItself = (page, selector) =>
  page
    .$eval(selector, (el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && el.contains(hit);
    })
    .catch(() => false);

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
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      // ------------------------------------------------ 1. un appel vivant, lancé du fil
      await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
      await page.waitForSelector('[data-row] a');
      const rows = await page.$$eval('[data-row]', (els) => els.map((el) => el.getAttribute('data-row')));
      const caller = rows.find((id) => id !== WRITE_TO) ?? rows[0];
      await page.click(`[data-row="${caller}"] a`);
      await page.waitForURL(`**/c/${caller}`);
      await page.click('[data-thread-call="menu"]');
      await page.getByRole('menuitem', { name: 'Appel vidéo' }).click();
      const opened = await appears(page, '[data-call-screen="outgoing"]');
      await page.waitForTimeout(800);
      check(opened && (await page.$('[data-call-screen="outgoing"]')) !== null, `${label} : l'appel vidéo lancé reste vivant (il sonne)`);

      // ------------------------------------------------ 2. les périphériques
      const toolH = await heights(page, '[data-call-devices-open], [data-call-pip]');
      check(toolH.length >= 1 && toolH.every((h) => h >= TAP_FLOOR), `${label} : les outils de l'en-tête font au moins ${TAP_FLOOR} (${JSON.stringify(toolH)})`);
      await page.click('[data-call-devices-open]');
      const sheet = await appears(page, '[data-call-devices] [role="dialog"]');
      await page.waitForSelector('[data-call-devices-group="microphone"] [role="radio"]:nth-child(2)', { timeout: 5000 }).catch(() => null);
      const groups = await page.$$eval('[data-call-devices-group]', (els) => els.map((el) => el.getAttribute('data-call-devices-group')));
      check(sheet && groups.includes('camera') && groups.includes('microphone'), `${label} : la feuille liste la caméra et le micro (${JSON.stringify(groups)})`);
      const optionH = await heights(page, '[data-call-device-option]');
      check(optionH.length >= 4 && optionH.every((h) => h >= TAP_FLOOR), `${label} : chaque choix fait au moins ${TAP_FLOOR} (${JSON.stringify(optionH)})`);
      check(await page.evaluate(() => document.querySelector('[data-call-devices]')?.contains(document.activeElement) === true), `${label} : le focus entre dans la feuille`);
      const mic = page.locator('[data-call-devices-group="microphone"] [role="radio"]').nth(1);
      const micId = ((await mic.getAttribute('data-call-device-option')) ?? '').replace(/^microphone:/, '');
      await mic.click();
      const micChecked = await page
        .waitForFunction((id) => document.querySelector(`[data-call-device-option="microphone:${CSS.escape(id)}"]`)?.getAttribute('aria-checked') === 'true', micId, { timeout: 5000 })
        .then(() => true, () => false);
      check(micChecked && (await stored(page, DEVICES_KEY))?.microphone === micId, `${label} : le micro choisi est coché et retenu sur l'appareil`);
      const cam = page.locator('[data-call-devices-group="camera"] [role="radio"]').nth(1);
      const camId = ((await cam.getAttribute('data-call-device-option')) ?? '').replace(/^camera:/, '');
      await cam.click();
      const camKept = await page.waitForFunction((id) => JSON.parse(localStorage.getItem('meeshy.call.devices.v1') ?? '{}').camera === id, camId, { timeout: 5000 }).then(() => true, () => false);
      check(camKept, `${label} : la caméra choisie est retenue`);
      if (groups.includes('speaker')) {
        const speaker = page.locator('[data-call-devices-group="speaker"] [role="radio"]').nth(1);
        const speakerId = ((await speaker.getAttribute('data-call-device-option')) ?? '').replace(/^speaker:/, '');
        await speaker.click();
        const speakerKept = await page.waitForFunction((id) => JSON.parse(localStorage.getItem('meeshy.call.devices.v1') ?? '{}').speaker === id, speakerId, { timeout: 3000 }).then(() => true, () => false);
        check(speakerKept && (await speaker.getAttribute('aria-checked')) === 'true', `${label} : la sortie audio choisie (setSinkId) est cochée et retenue`);
      }
      await capture(page, `peripheriques-${slug}`);
      await page.keyboard.press('Escape');
      const closed = await page.waitForSelector('[data-call-devices]', { state: 'detached', timeout: 3000 }).then(() => true, () => false);
      check(closed && (await page.$('[data-call-screen]')) !== null, `${label} : Échap ferme la feuille sans réduire l'appel`);

      // ------------------------------------------------ 3. réduire une vidéo rend la vignette (#24161)
      await page.click('[data-call-screen] button[aria-label="Réduire"]');
      check(await appears(page, '[data-call-bubble]'), `${label} : réduire un appel vidéo rend la vignette, pas le bandeau`);
      check((await page.$('[data-call-pill-bar]')) === null, `${label} : une seule forme réduite à la fois`);
      check(await swapped(page), `${label} : l'échange se termine — la vue qui repart est démontée, aucun mouvement fini ne court encore`);
      /* P18.3 (#17756), #24128 (directive porteur du 2026-12-16) : l'appel sonne, l'autre n'envoie aucune image — la
         bulle porte SON portrait et l'ombre de sa bordure (#24324), MA caméra (allumée) en incrustation seulement, et ni nom ni durée. La
         vidéo de l'autre, quand il en envoie, est le témoin `call-bubble.test.tsx` (« sa caméra allumée : sa vidéo »). */
      const bubbleShows = await page.$eval('[data-call-bubble]', (el) => ({
        video: [...el.querySelectorAll('video')].some((video) => video.closest('[data-call-bubble-self]') === null),
        inset: el.querySelector('[data-call-bubble-self] video') !== null,
        edged: getComputedStyle(el).boxShadow !== 'none',
        caption: el.querySelector('[data-call-bubble-caption]') !== null,
      }));
      check(!bubbleShows.video && bubbleShows.inset && bubbleShows.edged && !bubbleShows.caption, `${label} : l'autre n'envoie pas d'image — la bulle porte son portrait et l'ombre de sa bordure, ma caméra en incrustation, ni nom ni durée (${JSON.stringify(bubbleShows)})`);
      check((await page.$('[data-call-bubble] [data-call-bubble-control]')) === null, `${label} : #19696 — la bulle ne porte aucun bouton d'appel`);

      // ------------------------------------------------ 3 bis. de la vignette au bandeau et retour, image par image (#24161, #24367)
      /* Relevé à CHAQUE image pendant les gestes : jamais deux formes réduites visibles, et aucune image tenue plus de `FRAME_BUDGET_MS`. */
      await page.evaluate(() => {
        const seen = { both: 0, worst: 0, frames: 0, on: true };
        let last = performance.now();
        const visible = (selector) => [...document.querySelectorAll(selector)].some((el) => Number(getComputedStyle(el).opacity) > 0.01);
        const tick = (now) => {
          seen.worst = Math.max(seen.worst, now - last);
          last = now;
          seen.frames += 1;
          if (visible('[data-call-bubble]') && visible('[data-call-pill-bar]')) seen.both += 1;
          if (seen.on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        window.__callForms = seen;
      });
      const rect = (selector) => page.$eval(selector, (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.top }; });
      const from = await rect('[data-call-bubble-body]');
      const bubbleTop = (await rect('[data-call-bubble]')).top;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, from.y - bubbleTop, { steps: 20 });
      check((await page.$('[data-call-bubble-docking]')) === null, `${label} : amenée contre le bord sans forcer, la vignette reste vignette`);
      await page.mouse.move(from.x, from.y - bubbleTop - 30, { steps: 10 });
      const halfway = Number(await page.getAttribute('[data-call-bubble-docking]', 'data-call-bubble-docking').catch(() => 'NaN'));
      check(halfway > 0 && halfway < 1, `${label} : la poussée forcée fait le morphe sous le doigt (${halfway})`);
      await page.mouse.move(from.x, from.y - bubbleTop - 90, { steps: 10 });
      await page.mouse.up();
      check(await appears(page, '[data-call-pill-bar]'), `${label} : poussée contre le bord haut, la vignette devient le bandeau`);
      await swapped(page);
      check((await page.$('[data-call-bubble]')) === null, `${label} : la vignette est partie`);
      check((await page.$('[data-call-pill-bar] [data-call-peer-image]')) !== null, `${label} : le bandeau montre l'autre à la place d'un point`);
      const pillH = await heights(page, '[data-call-pill-bar] button');
      check(pillH.every((h) => h >= TAP_FLOOR), `${label} : les commandes du bandeau font au moins ${TAP_FLOOR} (${JSON.stringify(pillH)})`);
      await capture(page, `bandeau-${slug}`);
      const bar = await rect('[data-call-pill-expand]');
      await page.mouse.move(bar.x, bar.y);
      await page.mouse.down();
      await page.mouse.move(bar.x, bar.y + 40, { steps: 8 });
      await page.waitForTimeout(160);
      await page.mouse.up();
      check((await page.$('[data-call-pill-bar]')) !== null && (await page.$('[data-call-bubble]')) === null && (await page.$('[data-call-screen]')) === null, `${label} : un tirage léger se relâche, sans rouvrir l'appel`);
      await page.mouse.move(bar.x, bar.y);
      await page.mouse.down();
      await page.mouse.move(bar.x, bar.y + 260, { steps: 20 });
      check((await page.$('[data-call-pill-pull]')) !== null, `${label} : tiré, le bandeau prend la forme de la vignette sous le doigt`);
      await page.mouse.up();
      check(await appears(page, '[data-call-bubble]'), `${label} : tiré avec force, le bandeau redevient la vignette`);
      const forms = await page.evaluate(() => { window.__callForms.on = false; return window.__callForms; });
      check(forms.both === 0, `${label} : aucune image ne montre le bandeau ET la vignette (${forms.both}/${forms.frames})`);
      check(forms.worst <= FRAME_BUDGET_MS, `${label} : aucune image tenue plus de ${FRAME_BUDGET_MS} ms pendant les gestes (${Math.round(forms.worst)} ms sur ${forms.frames} images)`);
      /* Le clavier : tout en haut, flèche haut range en bandeau ; « Réduire en bulle » ramène la vignette. */
      await page.focus('[data-call-bubble-body]');
      for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowUp');
      check(await appears(page, '[data-call-pill-bar]'), `${label} : au clavier, flèche haut depuis le haut rend le bandeau`);
      await page.click('[data-call-pill-collapse]');
      check(await appears(page, '[data-call-bubble]'), `${label} : « Réduire en bulle » rend la bulle`);

      // ------------------------------------------------ 4. naviguer et écrire sous la bulle
      await page.goBack();
      /* La liste est virtualisée (#11228) : à 320 × 568, la conversation où l’on écrit est plus
         bas que la première fenêtre. On y défile, comme le doigt. */
      await page.waitForSelector('[data-row] a');
      check(await revealRow(page, WRITE_TO), `${label} : la liste amène « ${WRITE_TO} » à l'écran`);
      await page.waitForSelector(`[data-row="${WRITE_TO}"] a`);
      await page.click(`[data-row="${WRITE_TO}"] a`);
      await page.waitForURL(`**/c/${WRITE_TO}`);
      await page.waitForSelector('[data-composer] textarea');
      check((await page.$('[data-call-bubble]')) !== null, `${label} : la bulle survit à la navigation`);
      check(await hitsItself(page, '[data-composer] textarea'), `${label} : la bulle ne recouvre pas le champ d'écriture`);
      await page.fill('[data-composer] textarea', SENT);
      check(await hitsItself(page, '[data-composer] button[aria-label="Envoyer"]'), `${label} : la bulle ne recouvre pas « Envoyer »`);
      await page.click('[data-composer] button[aria-label="Envoyer"]');
      const sent = await page
        .waitForFunction((text) => [...document.querySelectorAll('[data-message]')].some((el) => (el.textContent ?? '').includes(text)), SENT, { timeout: 5000 })
        .then(() => true, () => false);
      check(sent, `${label} : un message part pendant l'appel`);
      check((await page.$('[data-call-bubble]')) !== null, `${label} : l'appel continue après l'envoi`);
      await capture(page, `bulle-fil-${slug}`);

      // ------------------------------------------------ 4 bis. trois tailles, jamais sur l'en-tête ni le champ d'écriture (#8145)
      const tier = () => page.getAttribute('[data-call-bubble]', 'data-call-bubble-size');
      /* La bulle est posée quand sa boîte ne bouge plus et qu'aucune animation n'y court — un fait, pas une durée (#7176). */
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((resolve) => {
              const deadline = performance.now() + 3000;
              let last = '';
              let still = 0;
              const tick = () => {
                const bubble = document.querySelector('[data-call-bubble]');
                const rect = bubble?.getBoundingClientRect();
                const at = rect === undefined ? '' : `${rect.left},${rect.top},${rect.width},${rect.height}`;
                const running = bubble?.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running') ?? false;
                still = at === last && !running ? still + 1 : 0;
                last = at;
                if (still >= 3 || performance.now() > deadline) resolve(undefined);
                else requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            }),
        );
      const clearance = () =>
        page.evaluate(() => {
          const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
          const bubble = box('[data-call-bubble]');
          const header = box('.thread-header');
          const composer = box('[data-composer]');
          if (bubble === null || header === null || composer === null) return null;
          return { header: Math.round(bubble.top - header.bottom), composer: Math.round(composer.top - bubble.bottom), inside: bubble.left >= 0 && bubble.right <= window.innerWidth, width: Math.round(bubble.width) };
        });
      const widths = [];
      await page.focus('[data-call-bubble-body]');
      for (const press of [null, '+', '+']) {
        if (press !== null) await page.keyboard.press(press);
        await settle();
        const at = await tier();
        for (const [end, key] of [
          ['haut', 'ArrowUp'],
          ['bas', 'ArrowDown'],
        ]) {
          /* En haut, on s'arrête AU bord : une flèche de plus rangerait la vignette en bandeau (#24161). */
          const atTop = () => page.evaluate(() => JSON.parse(localStorage.getItem('meeshy.call.bubble.v1') ?? '{}').fraction === 0);
          for (let step = 0; step < 10 && !(key === 'ArrowUp' && (await atTop())); step += 1) await page.keyboard.press(key);
          await settle();
          const room = await clearance();
          check(room !== null && room.header >= 0 && room.composer >= 0 && room.inside, `${label} : bulle ${at}, en ${end} — ni sur l'en-tête ni sur le champ d'écriture, entière (${JSON.stringify(room)})`);
          if (end === 'haut') widths.push(room?.width ?? 0);
        }
      }
      check(new Set(widths).size === 3 && widths[0] < widths[1] && widths[1] < widths[2], `${label} : + fait grandir la bulle par trois tailles (${JSON.stringify(widths)})`);
      check((await tier()) === 'large' && (await stored(page, BUBBLE_KEY))?.tier === 'large', `${label} : la taille est retenue avec la place`);
      await page.keyboard.press('-');
      await page.keyboard.press('-');
      check((await tier()) === 'small', `${label} : − la ramène à la plus petite`);
      const body = await page.locator('[data-call-bubble-body]').boundingBox();
      if (body !== null) await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -120);
      await page.keyboard.up('Control');
      check(await appears(page, '[data-call-bubble-size="medium"]', 2000), `${label} : Ctrl + molette vers le haut agrandit la bulle`);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, 120);
      await page.keyboard.up('Control');
      check(await appears(page, '[data-call-bubble-size="small"]', 2000), `${label} : Ctrl + molette vers le bas la rapetisse`);
      const pinchBox = await page.locator('[data-call-bubble-body]').boundingBox();
      if (pinchBox !== null) {
        const cx = pinchBox.x + pinchBox.width / 2;
        const cy = pinchBox.y + pinchBox.height / 2;
        const cdp = await context.newCDPSession(page);
        const touch = (type, spread) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [ { x: cx - spread, y: cy, id: 0 }, { x: cx + spread, y: cy, id: 1 } ] });
        await touch('touchStart', 20);
        for (const spread of [26, 32, 38, 44]) await touch('touchMove', spread);
        await touch('touchEnd', 0);
        await cdp.detach();
      }
      check(await appears(page, '[data-call-bubble-size="large"]', 2000), `${label} : écarter deux doigts sur la bulle l'agrandit (${await tier()})`);
      check((await page.$('[data-call-screen]')) === null, `${label} : changer la taille ne rouvre pas l'écran d'appel`);
      await page.focus('[data-call-bubble-body]');
      await page.keyboard.press('-');
      await page.keyboard.press('-');
      await settle();


      // ------------------------------------------------ 5. déplacer la bulle
      const box = await page.locator('[data-call-bubble-body]').boundingBox();
      if (box !== null) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        /* Posée sans dépasser le bord ni jeter (#24348) : le doigt s'arrête avant de lâcher. */
        await page.mouse.move(90, box.y + box.height / 2 + 30, { steps: 8 });
        await page.waitForTimeout(160);
        await page.mouse.up();
      }
      const left = await page.waitForSelector('[data-call-bubble="left"]', { timeout: 3000 }).then(() => true, () => false);
      check(left && (await stored(page, BUBBLE_KEY))?.edge === 'left', `${label} : lâchée à gauche, la bulle s'y clipse et y reste`);
      check((await page.$('[data-call-bubble]')) !== null && (await page.$('[data-call-screen]')) === null, `${label} : déplacer la bulle ne rouvre pas l'écran d'appel`);
      await page.focus('[data-call-bubble-body]');
      await page.keyboard.press('ArrowRight');
      check(await appears(page, '[data-call-bubble="right"]', 3000), `${label} : la flèche droite ramène la bulle à droite`);

      // ------------------------------------------------ 5 bis. la pilule de bord (#24348)
      const formBox = () => page.$eval('[data-call-bubble]', (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(window.innerWidth - r.right), top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; });
      const rest = () => page.waitForFunction(() => document.querySelector('[data-call-bubble]')?.getAnimations().every((animation) => animation.playState !== 'running') ?? false, undefined, { timeout: 3000 }).catch(() => undefined);
      const grab = async () => {
        const at = await page.locator('[data-call-bubble-body]').boundingBox();
        return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      };
      const vignette = await grab();
      await page.mouse.move(vignette.x, vignette.y);
      await page.mouse.down();
      await page.mouse.move(width - 40, vignette.y, { steps: 12 });
      check((await page.$('[data-call-edge-morph]')) !== null, `${label} : poussée contre le bord droit, la forme change sous le doigt`);
      await page.mouse.move(width - 2, vignette.y, { steps: 6 });
      await page.mouse.up();
      check(await appears(page, '[data-call-edge-pill="right"]', 3000), `${label} : forcée au-delà du bord, la vignette devient la pilule`);
      await rest();
      const pill = await formBox();
      check(pill.width === 104 && pill.height === 36 && pill.right === 0, `${label} : la pilule fait 104 × 36, collée au bord (${JSON.stringify(pill)})`);
      const face = await page.$eval('[data-call-bubble]', (el) => ({ signal: el.querySelector('[data-call-signal]') !== null, clock: el.querySelector('[data-call-edge-clock]')?.textContent ?? '', radius: getComputedStyle(el).borderTopRightRadius, inner: getComputedStyle(el).borderTopLeftRadius }));
      check(face.signal && /^\d+:\d\d$/.test(face.clock) && face.radius === '0px' && face.inner === '18px', `${label} : le réseau et la durée, angle droit côté bord (${JSON.stringify(face)})`);
      check(await hitsItself(page, '[data-call-bubble-body]'), `${label} : la pilule reçoit le toucher`);
      await capture(page, `pilule-${slug}`);
      const stuck = await grab();
      await page.mouse.move(stuck.x, stuck.y);
      await page.mouse.down();
      await page.mouse.move(stuck.x, height + 40, { steps: 10 });
      await page.waitForTimeout(160);
      await page.mouse.up();
      await rest();
      const low = await formBox();
      check(low.height === 36 && low.right === 0 && low.bottom === 0, `${label} : glissée le long du bord, elle s'arrête en bas de la zone sûre (${JSON.stringify(low)})`);
      const down = await grab();
      await page.mouse.move(down.x, down.y);
      await page.mouse.down();
      await page.mouse.move(down.x - 120, down.y - 80, { steps: 12 });
      await page.waitForTimeout(160);
      await page.mouse.up();
      check(await page.waitForSelector('[data-call-bubble]:not([data-call-edge-pill])', { timeout: 3000 }).then(() => true, () => false), `${label} : tirée hors du bord, la pilule redevient la vignette`);
      await rest();
      await page.focus('[data-call-bubble-body]');
      await page.keyboard.press('ArrowRight');
      check(await appears(page, '[data-call-edge-pill="right"]', 3000), `${label} : au clavier, la flèche vers son bord la range en pilule`);
      await page.keyboard.press('ArrowLeft');
      check(await page.waitForSelector('[data-call-bubble]:not([data-call-edge-pill])', { timeout: 3000 }).then(() => true, () => false), `${label} : la flèche vers l'intérieur rend la vignette`);
      await rest();

      // ------------------------------------------------ 6. revenir en un geste, raccrocher
      /* #24334 — la bulle reste à sa place, sous l'écran qui grandit depuis elle, jusqu'à ce qu'il soit posé : relevé à
         la mutation même qui insère l'écran, sans quoi un trou d'une image passerait entre deux sondages. */
      await page.evaluate(() => {
        window.__callHandoff = null;
        const observer = new MutationObserver(() => {
          if (window.__callHandoff !== null || document.querySelector('[data-call-screen]') === null) return;
          const bubble = document.querySelector('[data-call-bubble]');
          window.__callHandoff = { bubble: bubble !== null, lifted: bubble === null ? null : bubble.matches(':popover-open') };
          observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      });
      await page.click('[data-call-bubble-body]');
      check(await appears(page, '[data-call-screen]'), `${label} : toucher la bulle rend l'écran d'appel`);
      const handoff = await page.evaluate(() => window.__callHandoff);
      check(handoff?.bubble === true, `${label} : l'écran d'appel arrive, la bulle est encore là dessous (aucune image de liste nue)`);
      check(handoff?.lifted === false, `${label} : la bulle qui tient sa place a quitté la couche supérieure (l'écran la recouvre)`);
      const landed = await page.waitForSelector('[data-call-bubble]', { state: 'detached', timeout: 3000 }).then(() => true, () => false);
      check(landed, `${label} : l'écran d'appel posé, la bulle est partie`);

      // ------------------------------------------------ 7. l'image dans l'image (bouton de l'en-tête, entre Réduire et Conversation, #17329)
      const pipButton = await page.$('[data-call-pip]');
      const support = await page.evaluate(() => ('documentPictureInPicture' in window ? 'document' : document.pictureInPictureEnabled ? 'video' : 'none'));
      if (support === 'none') {
        check(pipButton === null, `${label} : sans image dans l'image, aucun bouton ne la promet`);
      } else {
        check(pipButton !== null, `${label} : l'image dans l'image est offerte (${support})`);
        await pipButton?.click();
        const floating = await page
          .waitForFunction(() => (window.documentPictureInPicture?.window ?? null) !== null || document.pictureInPictureElement !== null, null, { timeout: 3000 })
          .then(() => true, () => false);
        check(floating, `${label} : le bouton ouvre l'image dans l'image (${support})`);
        if (support === 'document') {
          const drawn = await page
            .waitForFunction(() => window.documentPictureInPicture?.window?.document.querySelector('[data-call-pip-window] button[aria-label="Raccrocher"]') != null, null, { timeout: 3000 })
            .then(() => true, () => false);
          check(drawn, `${label} : la fenêtre flottante porte l'appel et ses commandes`);
        }
      }

      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
      if ((await page.$('[data-call-screen]')) !== null) await page.click('[data-call-screen] button[aria-label="Fermer"]').catch(() => undefined);
      const gone = await page.waitForSelector('[data-call-screen]', { state: 'detached', timeout: 8000 }).then(() => true, () => false);
      check(gone && (await page.$('[data-call-bubble]')) === null, `${label} : raccrocher ferme l'appel et la bulle`);
      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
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
console.log('\n  Pendant l’appel, on navigue, on écrit, on déplace la bulle et on revient en un geste.\n');
