#!/usr/bin/env node
/**
 * EFFETS, ZOOM, CONVERSATION, MICRO, MONTAGE — LA VUE D'APPEL DANS UN
 * NAVIGATEUR RÉEL (#8442, #8441, #8436, #8434, #8432, #8550, #8551, #8552,
 * #8576, #8578, #8580, #8625).
 *
 * Les témoins `bun test` prouvent les règles avec des doublures de WebRTC et
 * de caméra. Aucun ne prouve qu'un effet posé dans Chromium arrive au PAIR
 * sans couper son image, que le micro coupé le reste quand la piste vidéo
 * change sous lui, ni qu'une caméra SANS zoom recadre l'image qu'elle envoie. Ce gate le
 * mesure sur le `dist` construit (source fixtures), avec le pair qui décroche
 * (`fixtures-call-peer.ts`) et la caméra simulée de Chromium, en clair et en
 * sombre et aux deux gabarits (390 × 844, 320 × 568) :
 *
 *  1. un appel vocal se connecte, la caméra s'allume ;
 *  2. l'en-tête porte Réduire · Image dans l'image (là où elle est offerte) ·
 *     « Conversation » (verre isolé, 44 px, #17329), et
 *     « Messages » a quitté les actions (#8436) ;
 *  3. les commandes de ma caméra, dans ma vignette : Caméra, (Retourner),
 *     Effets, Écran — chaque bouton fait 44, porte son disque de verre sans flou à lui, et le (…) ne
 *     les double pas (#8432, #8550, #8626) ;
 *  4. « Effets » entre dans le MODE Effets (#8578) : l'en-tête, la pilule et
 *     ses rangées partent, ma vidéo prend tout l’écran ; « Visage · Couleur · Cadres » (#17915)
 *     au-dessus d'UN carrousel centré en bas ; « Doré » remplace la piste
 *     envoyée par la piste traitée, et le pair continue de DÉCODER des images
 *     (aucune image perdue) ; plus de déclencheur : l'indice « Deux tapes :
 *     photo · Appui long : vidéo » se montre, et deux tapes sur « Doré »
 *     téléchargent MON image (#8625) ; l'autre reste à l'écran, dans un
 *     bloc en haut, hors de l'aperçu capturé, qui ne couvre pas le carrousel
 *     et se glisse d'un coin du haut à l'autre (#8737) ;
 *  4 bis. l'effet de visage « Éruption » teint l'image ENVOYÉE : le rouge y
 *     domine le bleu nettement plus qu'avant (lave, braises, étalonnage
 *     orangé), et le pair décode toujours (#8551) ;
 *  4 ter. « Bébé » (#19779), au bout des effets de visage, change l'image
 *     ENVOYÉE : l'orangé de l'éruption la quitte pour l'étalonnage doux du
 *     bébé, et le pair décode toujours (la caméra simulée n'a pas de visage :
 *     la loupe des yeux, qui n'en pose que sur un visage VU, est prouvée par
 *     `face-effects-draw.test.ts` et `face-rig.test.ts`) ; l'éruption est
 *     reposée pour la suite ;
 *  5. micro coupé AVANT le mode, un effet de plus : la piste audio reste
 *     coupée et le pair l'a appris (#8434) ; « Réglages » ouvre la luminosité ;
 *  6. Valider garde les effets et rend l'écran d'appel ; Échap (✕) quitte le
 *     mode en rendant les effets d'avant, sans réduire l'appel ;
 *  7. la caméra simulée n'offre pas de zoom : pas de capsule, mais le cran
 *     de ma vignette règle le zoom NUMÉRIQUE, qui recadre l'image envoyée —
 *     mon aperçu n'est pas agrandi à part —, puis revient à 1× (#8441) ;
 *     une caméra qui l'offre (capacité injectée) ne montre la capsule « 1× »
 *     que quand MON image est en plein écran (#8576), et « Zoomer » la règle ;
 *  8. « Capturer » entre dans le MODE Montage (#8578, #8580) : l'aperçu plein
 *     écran et les TREIZE montages du carrousel, dans l'ordre (Écran,
 *     Couverture, Doré, Tapis rouge, Grille, Bande, Polaroid, Magazine,
 *     Pellicule, Néon, Noir et blanc, BD, Cœur), se PEIGNENT en direct ;
 *     « Couverture » passe l'aperçu, et DEUX TAPES dessus téléchargent un
 *     JPEG développé de 1080 × 1920 (#8695) ; un APPUI LONG la filme : le stop rond, au centre du
 *     gabarit, sous un chrono, télécharge une vidéo WebM/MP4 non vide
 *     (#8625) ; « Chaque visage » en télécharge un par tuile affichée ;
 *  8 bis. les CADRES de capture (#8742, #8743) : les puces d'ambiance
 *     (« Classiques » d'abord et choisie, 44 au moins) ; toucher une ambiance
 *     change le carrousel — à deux, ses seuls cadres de duo —, leurs
 *     vignettes et l'aperçu se peignent, deux tapes photographient le cadre
 *     (JPEG 1080 × 1920) ; une troisième personne arrive (caméra coupée) et
 *     plus AUCUNE ambiance n'offre de cadre de duo ;
 *  8 ter. HAUTEUR COMPACTE (#17927) : fenêtre couchée (568 × 320, 640 × 260 ; 568 × 200 en Effets), un cadre
 *     choisi ou deux couches posées, la barre ‹ · Réglages · (+) reste entière, à 44 au moins, atteinte par le doigt ;
 *     ce qui est au-dessus défile et se range contre elle ; l'appui long sur (+) ouvre une liste qui ne sort pas de l'écran ;
 *  9. aucune erreur de page ;
 * 10. à 1 280 px, colonne du journal ouverte, la surface du cadre en direct se
 *     borne à la scène réduite et suit son glissé (transform seul), en LTR et en
 *     RTL ; la colonne repartie, elle couvre de nouveau la fenêtre (#17929, W1).
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';
import { waitForValueSettled } from './lib/settle-value.mjs';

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

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const appears = (page, selector, timeout = 8000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
const until = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
/** Un toucher CENTRE son élément en défilant : le geste suivant vise l'élément arrêté, comme un doigt. */
/** Le carrousel rouvert a fini de monter (#18186) : une double tape le vise à sa place, pas pendant sa montée. */
const risen = (page, selector) => page.waitForFunction((target) => {
  const element = document.querySelector(target);
  return element !== null && element.getAnimations().every((animation) => animation.playState !== 'running');
}, selector, { timeout: 4000 }).catch(() => undefined);

const centered = (page, id) =>
  until(
    page,
    (target) => {
      const item = document.querySelector(`[data-carousel-item="${target}"]`);
      const row = item?.closest('[data-call-row-scroll]');
      if (item == null || row == null) return false;
      const a = item.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      return Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)) <= 2;
    },
    id,
  );
const vanishes = (page, selector, timeout = 4000) => page.waitForSelector(selector, { state: 'detached', timeout }).then(() => true, () => false);

/** L'appui long sur (+) : la liste des effets appliqués (#17903, #16979). */
const holdAddLook = async (page) => {
  const box = await page.locator('[data-call-effects-add-look]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  return appears(page, '[data-call-effect-layers] [data-call-effect-layer]');
};

const ARM_PEER = () => localStorage.setItem('meeshy.fixtures.callPeer', '1');

/* Une caméra qui OFFRE le zoom (Chrome sur Android) : la capacité est injectée, le réglage retenu. */
const ARM_PEER_AND_ZOOM = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  const capabilities = MediaStreamTrack.prototype.getCapabilities;
  const settings = MediaStreamTrack.prototype.getSettings;
  const zooms = new WeakMap();
  MediaStreamTrack.prototype.getCapabilities = function getCapabilities() {
    const base = capabilities.call(this);
    return this.kind === 'video' ? { ...base, zoom: { min: 1, max: 4, step: 0.1 } } : base;
  };
  MediaStreamTrack.prototype.getSettings = function getSettings() {
    const base = settings.call(this);
    return this.kind === 'video' ? { ...base, zoom: zooms.get(this) ?? 1 } : base;
  };
  const apply = MediaStreamTrack.prototype.applyConstraints;
  MediaStreamTrack.prototype.applyConstraints = function applyConstraints(constraints) {
    const zoom = constraints?.advanced?.find((set) => typeof set.zoom === 'number')?.zoom;
    if (zoom === undefined) return apply.call(this, constraints);
    zooms.set(this, zoom);
    window.__gateZoom = zoom;
    return Promise.resolve();
  };
};

const peerToggles = (page) => page.evaluate(() => window.__meeshyFixtureCallPeer?.toggles ?? []);
const peerFrames = (page) => page.evaluate(() => window.__meeshyFixtureCallPeer?.videoFrames() ?? 0);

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

const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await railsSettled(page);
};

/**
 * Ma vignette a reçu sa PREMIÈRE image : la caméra est allumée quand on SE
 * VOIT, pas quand le bouton le dit. Au premier passage d'un navigateur neuf,
 * la caméra simulée rend son image après le basculement du bouton ; ce qui la
 * lit avant (sa couleur, son cran de zoom) ne lit rien (#9009).
 */
const selfFramed = (page) => until(page, () => (document.querySelector('[data-call-corner] video, [data-call-tile-self] video')?.videoWidth ?? 0) > 0);

const startConnectedVideoCall = async (page) => {
  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row] a');
  const first = await page.$eval('[data-row]', (el) => el.getAttribute('data-row'));
  await page.click(`[data-row="${first}"] a`);
  await page.waitForURL(`**/c/${first}`);
  await page.click('[data-thread-call="menu"]');
  await page.getByRole('menuitem', { name: 'Appel vocal' }).click();
  if (!(await appears(page, '[data-call-screen="connected"]', 15_000))) return false;
  await openActions(page);
  await page.click('button[aria-label="Activer la caméra"]');
  return (await appears(page, 'button[aria-label="Couper la caméra"]')) && selfFramed(page);
};

/** La piste vidéo que ma vignette montre — celle qui part. */
const sentVideo = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('[data-call-corner] video, [data-call-tile-self] video');
    const track = video?.srcObject?.getVideoTracks?.()[0];
    return track === undefined ? null : { id: track.id, state: track.readyState };
  });

const localAudioEnabled = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('[data-call-corner] video, [data-call-tile-self] video');
    return video?.srcObject?.getAudioTracks?.().map((track) => track.enabled) ?? null;
  });

/** La couleur moyenne de l'image que ma vignette montre — celle qui PART. */
/** L'écart rouge − bleu moyen de l'aperçu du mode (l'image envoyée), ou `null` sans image. */
const previewWarmth = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('[data-call-mode-preview] video');
    if (video === null || video.videoWidth === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, 64, 64);
    const data = context.getImageData(0, 0, 64, 64).data;
    let warmth = 0;
    for (let index = 0; index < data.length; index += 4) warmth += data[index] - data[index + 2];
    return warmth / (data.length / 4);
  });

const sentColor = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('[data-call-corner] video, [data-call-tile-self] video');
    if (video === null || video.videoWidth === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, 64, 64);
    const data = context.getImageData(0, 0, 64, 64).data;
    const sum = [0, 0, 0];
    for (let index = 0; index < data.length; index += 4) {
      sum[0] += data[index];
      sum[1] += data[index + 1];
      sum[2] += data[index + 2];
    }
    const count = data.length / 4;
    return { r: sum[0] / count, g: sum[1] / count, b: sum[2] / count };
  });

/** Un canevas PEINT : assez de pixels non transparents, et plus d'une couleur. */
const painted = (page, selector) =>
  page.$$eval(selector, (canvases) =>
    canvases.map((canvas) => {
      const context = canvas.getContext('2d');
      if (context === null || canvas.width === 0) return false;
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      let opaque = 0;
      for (let index = 0; index < data.length; index += 16) {
        if (data[index + 3] > 0) opaque += 1;
        colors.add(`${data[index] >> 4}-${data[index + 1] >> 4}-${data[index + 2] >> 4}`);
      }
      return opaque > data.length / 16 / 2 && colors.size > 3;
    }),
  );

/** La taille d'un JPEG, lue dans son en-tête de trame (SOF0 à SOF2). */
const jpegSize = async (path) => {
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(path);
  const frame = (offset) => {
    if (offset + 9 > bytes.length || bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    return frame(offset + 2 + bytes.readUInt16BE(offset + 2));
  };
  const size = bytes[0] === 0xff && bytes[1] === 0xd8 ? frame(2) : null;
  return { jpeg: size !== null, width: size?.width ?? 0, height: size?.height ?? 0 };
};

const nestedGlass = (page) =>
  page.evaluate(() => {
    const blurs = (node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none';
    const glasses = [...document.querySelectorAll('*')].filter((node) => blurs(node) && (node.closest('[data-call-screen]') !== null || node.matches('.glass-call, .glass-call-prominent, .glass-call-danger')));
    return glasses.filter((glass) => glasses.some((other) => other !== glass && other.contains(glass))).map((glass) => glass.outerHTML.slice(0, 160));
  });

// <compact>
/**
 * 7 ter. HAUTEUR COMPACTE (#17927) : un cadre choisi, ou deux couches posées, la barre ‹ · Réglages · (+) reste
 * ENTIÈREMENT dans la fenêtre et touchable (44 au moins, rien ne la recouvre), l'appui long sur (+) ouvre la liste, qui
 * ne monte pas au-dessus de l'écran. Ce qui est au-dessus (carrousel, ambiances, option « Cadre », compte rendu) défile :
 * jamais la barre. On entre dans le mode à hauteur d'écran d'accueil, PUIS la fenêtre se resserre — un téléphone qu'on
 * couche, comme en recette.
 */
const COMPACT_CASES = [
  { mode: 'montage', width: 568, height: 320 },
  { mode: 'montage', width: 640, height: 260 },
  { mode: 'effects', width: 568, height: 320 },
  { mode: 'effects', width: 568, height: 200 },
];

const barReach = async (page) => {
  await auRepos(page);
  return page.evaluate(() => {
    const bar = document.querySelector('[data-call-mode-bar]')?.getBoundingClientRect();
    const buttons = [...document.querySelectorAll('[data-call-mode-quit], [data-call-effects-settings-toggle], [data-call-effects-add-look]')].map((button) => {
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return { name: button.getAttribute('aria-label'), width: box.width, height: box.height, top: box.top, bottom: box.bottom, left: box.left, right: box.right, reached: hit !== null && button.contains(hit) };
    });
    return { height: window.innerHeight, width: window.innerWidth, bar: bar === undefined ? null : { top: bar.top, bottom: bar.bottom }, buttons };
  });
};

const compactCase = async (browser, { mode, width, height }) => {
  const label = `hauteur compacte ${width}×${height}, ${mode === 'montage' ? 'Montage, cadre choisi' : 'Effets, deux couches'}`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
  await context.addInitScript(ARM_PEER);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    check(await startConnectedVideoCall(page), `${label} : l'appel se connecte et la caméra s'allume`);
    await openActions(page);
    if (mode === 'montage') {
      await page.click('[data-call-control="capture"]');
      check(await appears(page, '[data-call-mode="montage"] [data-call-frame-moods] [data-call-frame-mood]:nth-child(2)', 15_000), `${label} : le Montage s'ouvre sur ses ambiances`);
      await risen(page, '[data-call-montage-looks]');
      const mood = (await page.$$eval('[data-call-frame-moods] [data-call-frame-mood]', (buttons) => buttons.map((button) => button.getAttribute('data-call-frame-mood'))))[1];
      await page.click(`[data-call-frame-mood="${mood}"]`);
      check(await appears(page, '[data-call-montage-options]'), `${label} : un cadre choisi, l'option « Cadre » s'ajoute au-dessus des ambiances`);
    } else {
      await page.click('[data-call-control="effects"]');
      check(await appears(page, '[data-call-mode="effects"] [data-call-mode-carousel]'), `${label} : le mode Effets s'ouvre`);
      await risen(page, '[data-call-effects-looks]');
      await page.click('[data-carousel-item="toad"]');
      await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]');
      await page.click('[data-call-effects-category="color"]');
      await risen(page, '[data-call-effects-looks]');
      await page.click('[data-carousel-item="golden"]');
      await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]');
    }
    await page.setViewportSize({ width, height });
    await until(page, (target) => window.innerHeight === target, height);
    await page.waitForTimeout(700);
    const reach = await barReach(page);
    check(reach.buttons.length === 3 && reach.bar !== null && reach.bar.top >= 0 && reach.bar.bottom <= reach.height + 0.5, `${label} : la barre ‹ · Réglages · (+) est entièrement dans la fenêtre (${JSON.stringify(reach.bar)} sur ${reach.height})`);
    check(reach.buttons.every((button) => button.width >= TAP_FLOOR - 0.5 && button.height >= TAP_FLOOR - 0.5 && button.top >= 0 && button.bottom <= reach.height + 0.5 && button.left >= 0 && button.right <= reach.width + 0.5), `${label} : ses trois boutons font ${TAP_FLOOR} au moins et tiennent dans l'écran`);
    check(reach.buttons.every((button) => button.reached), `${label} : rien ne recouvre ses boutons — le doigt les atteint (${reach.buttons.map((button) => `${button.name}:${button.reached}`).join(' · ')})`);
    const above = await page.evaluate(() => {
      const rider = document.querySelector('[data-call-mode-rider]');
      const bar = document.querySelector('[data-call-mode-bar]')?.getBoundingClientRect();
      const box = rider?.getBoundingClientRect();
      return { scrolls: rider !== null && getComputedStyle(rider).overflowY === 'auto', clear: box !== undefined && bar !== undefined && box.bottom <= bar.top + 1, scrollable: rider !== null && rider.scrollHeight > rider.clientHeight, pinned: rider !== null && rider.scrollHeight - rider.clientHeight - rider.scrollTop < 2 };
    });
    check(above.scrolls && above.clear, `${label} : ce qui est au-dessus défile et s'arrête à la barre (${JSON.stringify(above)})`);
    check(!above.scrollable || above.pinned, `${label} : le dessus se range contre la barre — le carrousel se voit d'abord, les ambiances se remontent`);
    await capture(page, `barre-compacte-${mode}-${width}x${height}`);
    check(await holdAddLook(page), `${label} : l'appui long sur (+) ouvre la liste des effets appliqués`);
    const list = await page.evaluate(() => {
      const box = document.querySelector('[data-call-effect-layers]');
      const area = box?.getBoundingClientRect();
      const undo = box?.querySelector('[data-call-effect-layer-undo]')?.getBoundingClientRect();
      const hit = undo === undefined ? null : document.elementFromPoint(undo.left + undo.width / 2, undo.top + undo.height / 2);
      return { top: area?.top ?? -1, bottom: area?.bottom ?? -1, scrolls: box !== null && getComputedStyle(box).overflowY === 'auto', reached: hit !== null && (box?.contains(hit) ?? false) };
    });
    check(list.top >= 0 && list.bottom <= height + 0.5 && list.reached, `${label} : la liste reste dans l'écran et sa première ligne se touche (${JSON.stringify(list)})`);
    const again = await barReach(page);
    check(again.bar !== null && again.bar.bottom <= again.height + 0.5 && again.buttons.every((button) => button.reached && button.bottom <= again.height + 0.5), `${label} : la liste ouverte, la barre reste entière et touchable`);
    await page.keyboard.press('Escape');
    check(await vanishes(page, '[data-call-effect-layers]'), `${label} : Échap referme la liste`);
  } catch (error) {
    failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
  }
  check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
  await context.close();
};
// </compact>

const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const [scheme, width, height] of [
    ['light', 390, 844],
    ['dark', 390, 844],
    ['dark', 320, 568],
  ]) {
    const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
    const slug = `${scheme}-${width}x${height}`;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    try {
      // ------------------------------------------------ 1. un appel, caméra allumée
      check(await startConnectedVideoCall(page), `${label} : l'appel se connecte et la caméra s'allume`);

      // ------------------------------------------------ 2. l'en-tête
      await auRepos(page);
      const header = await page.$$eval('[data-call-header] button', (buttons) => buttons.map((button) => ({ label: button.getAttribute('aria-label'), glass: [button, ...button.querySelectorAll('*')].some((node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none'), w: button.getBoundingClientRect().width, h: button.getBoundingClientRect().height })));
      const conversationAt = header.findIndex((button) => button.label === 'Conversation');
      const between = header.slice(1, Math.max(conversationAt, 1)).map((button) => button.label);
      check(header[0]?.label === 'Réduire' && conversationAt > 0 && between.length <= 1 && between.every((name) => name === 'Image dans l’image'), `${label} : l'en-tête porte Réduire · (Image dans l’image, là où elle est offerte) · « Conversation » (${header.map((b) => b.label).join(' · ')})`);
      const conversation = header[conversationAt];
      check(conversation !== undefined && conversation.glass && conversation.w >= TAP_FLOOR && conversation.h >= TAP_FLOOR, `${label} : « Conversation » est un verre isolé de ${TAP_FLOOR} au moins`);
      await openActions(page);
      check((await page.$('[data-call-control="messages"]')) === null, `${label} : « Messages » a quitté les actions`);

      // ------------------------------------------------ 3. le rail de mon image
      check((await page.$('[data-call-row="mine"]')) === null && (await page.$('[data-call-self-controls], [data-call-self-row]')) === null, `${label} : le (…) ne double pas les commandes de ma caméra, et rien ne les pose autour de ma vignette`);
      await auRepos(page);
      const mine = await page.$$eval('[data-call-rail="mine"] button', (buttons) => buttons.map((button) => ({ label: button.getAttribute('aria-label'), blur: [button, ...button.querySelectorAll('*')].some((node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none'), disc: button.querySelector('.glass-call-disc, .kit-btn[data-kit-btn-kind="soft"]') !== null || button.matches('.glass-call-disc'), solid: button.querySelector('.kit-btn[data-kit-btn-kind="active"], .kit-btn[data-kit-btn-kind="destructive"]') !== null || (button.getAttribute('style') ?? '').includes('background'), w: button.getBoundingClientRect().width, h: button.getBoundingClientRect().height })));
      const labels = mine.map((button) => button.label).filter((name) => name !== 'Retourner la caméra');
      check(JSON.stringify(labels) === JSON.stringify(['Couper la caméra', 'Effets de ma caméra', 'Partager l’écran']), `${label} : le rail de mon image : Caméra · Effets · Écran — ${mine.map((b) => b.label).join(' · ')}`);
      check(mine.every((button) => (button.disc || button.solid) && !button.blur && button.w >= TAP_FLOOR && button.h >= TAP_FLOOR), `${label} : les boutons du rail font ${TAP_FLOOR}, portent leur disque de verre (ou leur plein, enclenchés) et n'ont pas de flou à eux (#17345)`);
      await auRepos(page);
      const zoomStep = await page.$$eval('[data-call-corner-frame] [data-call-self-zoom] [data-call-self-control="zoom"]', (buttons) => buttons.map((button) => ({ label: button.getAttribute('aria-label'), w: button.getBoundingClientRect().width, h: button.getBoundingClientRect().height })));
      check(zoomStep.length === 1 && zoomStep[0].label === 'Zoom de ma caméra, 1×' && zoomStep[0].w >= TAP_FLOOR && zoomStep[0].h >= TAP_FLOOR, `${label} : le cran du zoom (#8441) reste dans le coin de ma vignette, ${TAP_FLOOR} px (${JSON.stringify(zoomStep)})`);

      // ------------------------------------------------ 5 (avant le mode). le micro coupé
      await page.click('[data-call-screen] button[aria-label="Couper le micro"]');
      await appears(page, '[data-call-screen] button[aria-label="Réactiver le micro"]');

      // ------------------------------------------------ 4. le mode Effets
      const before = await sentVideo(page);
      const natural = await sentColor(page);
      check(natural !== null, `${label} : la couleur de départ se mesure sur ma vignette`);
      await openActions(page);
      await page.click('[data-call-control="effects"]');
      check(await appears(page, '[data-call-mode="effects"]'), `${label} : « Effets » entre dans le mode Effets`);
      // L'en-tête et la pilule repartent par leur bord (C1.12) : ils quittent le DOM à la FIN de leur mouvement.
      await until(page, () => ['[data-call-header]', '[data-call-control-pill]', '[data-call-rails]'].every((selector) => document.querySelector(selector) === null));
      const left = await page.evaluate(() => ['[data-call-header]', '[data-call-control-pill]', '[data-call-rails]'].filter((selector) => document.querySelector(selector) !== null));
      check(left.length === 0, `${label} : l'en-tête, la pilule et les rails partent (${JSON.stringify(left)})`);
      check(await appears(page, '[data-call-mode-preview="effects"] video'), `${label} : ma vidéo prend tout l'écran`);
      check((await page.$('[data-call-capture-shoot], [data-call-mode-bar] .size-\\[72px\\]')) === null, `${label} : plus de déclencheur dans la barre`);
      check(await appears(page, '[data-call-capture-hint]', 2000) && (await page.textContent('[data-call-capture-hint]')) === 'Deux tapes : photo · Appui long : vidéo', `${label} : l'indice du geste se montre`);
      await capture(page, `effets-indice-${slug}`);
      check(await appears(page, '[data-call-effects-companions] [data-call-effects-companion]'), `${label} : l'autre reste à l'écran, dans le bloc du haut (#8737)`);
      const companions = await page.$eval('[data-call-effects-companions]', (block) => {
        const box = block.getBoundingClientRect();
        const bar = document.querySelector('[data-call-mode-bar]')?.getBoundingClientRect();
        const carousel = document.querySelector('[data-call-mode-carousel]')?.getBoundingClientRect();
        const clear = (other) => other === undefined || box.bottom <= other.top;
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { top: Math.round(box.top), left: Math.round(box.left), right: Math.round(box.right), bottom: Math.round(box.bottom), clear: clear(bar) && clear(carousel), inPreview: block.closest('[data-call-mode-preview]') !== null, reached: hit !== null && block.contains(hit) };
      });
      check(companions.top >= 0 && companions.bottom < height / 2 && companions.left >= 0 && companions.right <= width, `${label} : le bloc des autres tient en haut de l'écran (${JSON.stringify(companions)})`);
      check(companions.clear && !companions.inPreview, `${label} : il ne couvre ni le carrousel ni la barre, et vit hors de l'aperçu capturé`);
      check(companions.reached, `${label} : il reçoit le doigt`);
      const startCorner = await page.getAttribute('[data-call-effects-companions]', 'data-call-effects-companions-corner');
      await page.mouse.move((companions.left + companions.right) / 2, (companions.top + companions.bottom) / 2);
      await page.mouse.down();
      await page.mouse.move(width - (companions.left + companions.right) / 2, (companions.top + companions.bottom) / 2, { steps: 8 });
      await page.mouse.up();
      check(await until(page, (from) => document.querySelector('[data-call-effects-companions]')?.getAttribute('data-call-effects-companions-corner') !== from, startCorner), `${label} : glissé de l'autre côté, il y reste (${startCorner} → l'autre coin)`);
      const categories = await page.$$eval('[data-call-effects-category]', (tabs) => tabs.map((tab) => [tab.getAttribute('data-call-effects-category'), tab.getAttribute('aria-pressed'), tab.textContent]));
      check(JSON.stringify(categories) === JSON.stringify([['face', 'true', 'Visage'], ['color', 'false', 'Couleur'], ['frames', 'false', 'Cadres']]), `${label} : la rangée commune « Visage · Couleur · Cadres », Visage d'abord (#17915) (${JSON.stringify(categories)})`);
      const carousel = await page.$eval('[data-call-mode-carousel]', (element) => {
        const box = element.getBoundingClientRect();
        return { center: Math.round(box.left + box.width / 2), bottom: Math.round(box.bottom), overflowX: getComputedStyle(element.querySelector('[data-call-row-scroll]')).overflowX };
      });
      check(Math.abs(carousel.center - width / 2) <= 2 && carousel.bottom > height * 0.6 && carousel.overflowX === 'auto', `${label} : UN carrousel, centré en bas, qui défile (${JSON.stringify(carousel)})`);
      await auRepos(page);
      const faces = await page.$$eval('[data-call-mode="effects"] [data-carousel-item]', (chips) => chips.map((chip) => ({ id: chip.getAttribute('data-carousel-item'), h: chip.getBoundingClientRect().height, glyph: chip.querySelector('svg') !== null })));
      check(JSON.stringify(faces.map((chip) => chip.id)) === JSON.stringify(['none', 'smoothing', 'toad', 'angel', 'demon', 'volcano', 'baby']) && faces.every((chip) => chip.h >= TAP_FLOOR && chip.glyph), `${label} : sept effets de visage de ${TAP_FLOOR}, « Bébé » au bout (#19779), chacun son aperçu`);
      {
        const nested = await nestedGlass(page);
        check(nested.length === 0, `${label} : aucun verre posé dans un verre, mode ouvert${nested.length === 0 ? '' : ` — ${nested.join(' | ')}`}`);
      }
      await page.click('[data-call-effects-category="color"]');
      const presets = await page.$$eval('[data-call-mode="effects"] [data-carousel-item]', (chips) => chips.map((chip) => chip.getAttribute('data-carousel-item')));
      check(JSON.stringify(presets) === JSON.stringify(['natural', 'golden', 'film', 'softNight', 'bright', 'velvet', 'sky', 'monochrome']), `${label} : « Couleur » : huit ambiances (${presets.join(' · ')})`);
      const edgeFade = await page.$eval('[data-call-mode="effects"] [data-call-mode-carousel] [data-call-row-scroll]', (row) => {
        const computed = getComputedStyle(row);
        return computed.maskImage || computed.webkitMaskImage || 'none';
      });
      check(/^linear-gradient\(/.test(edgeFade) && (edgeFade.match(/transparent|rgba\(0, 0, 0, 0\)/g) ?? []).length === 2, `${label} : le carrousel s'efface en fondu à ses deux bords (#17409) — ${edgeFade}`);
      await page.click('[data-carousel-item="golden"]');
      check(await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]'), `${label} : « Doré » choisi, le carrousel se referme (#18186)`);
      check((await page.$$eval('[data-call-mode-bar] [data-call-effects-category][aria-pressed="true"]', (tabs) => tabs.length)) === 0 && (await page.$('[data-call-mode-bar] [data-call-effects-add-look]')) !== null, `${label} : la barre revient à son menu de base — Visage · Couleur · Cadres sur ‹ · Réglages · (+)`);
      await page.click('[data-call-effects-category="color"]');
      check((await page.getAttribute('[data-carousel-item="golden"]', 'aria-checked')) === 'true', `${label} : « Couleur » rouvre le carrousel, « Doré » coché`);
      await risen(page, '[data-call-effects-looks]');
      await centered(page, 'golden');
      const selfShot = page.waitForEvent('download', { timeout: 8000 });
      await page.dblclick('[data-carousel-item="golden"]');
      const selfDownload = await selfShot.catch(() => null);
      check(selfDownload !== null && /^meeshy-appel-golden-\d{8}-\d{6}\.jpg$/.test(selfDownload.suggestedFilename()), `${label} : deux tapes sur « Doré » téléchargent mon image (${selfDownload?.suggestedFilename() ?? 'rien'})`);
      check(await until(page, (id) => {
        const video = document.querySelector('[data-call-corner] video, [data-call-tile-self] video, [data-call-mode-preview] video');
        const track = video?.srcObject?.getVideoTracks?.()[0];
        return track !== undefined && track.id !== id && track.readyState === 'live';
      }, before?.id ?? ''), `${label} : la piste envoyée est désormais la piste traitée`);
      check(await peerReceives(page), `${label} : le pair décode toujours des images (aucune perdue)`);
      await capture(page, `effets-mode-${slug}`);

      // ------------------------------------------------ 4 bis. l'éruption
      await page.click('[data-call-effects-category="face"]');
      await page.click('[data-carousel-item="volcano"]');
      check(await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]'), `${label} : « Éruption » choisie, le carrousel se referme`);
      const warmth = (color) => (color === null ? 0 : color.r - color.b);
      const tinted = await until(page, (base) => {
        const video = document.querySelector('[data-call-mode-preview] video');
        if (video === null || video.videoWidth === 0) return false;
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(video, 0, 0, 64, 64);
        const data = context.getImageData(0, 0, 64, 64).data;
        let red = 0;
        let blue = 0;
        for (let index = 0; index < data.length; index += 4) {
          red += data[index];
          blue += data[index + 2];
        }
        return (red - blue) / (data.length / 4) > base + 25 && red > blue;
      }, warmth(natural), 4000);
      check(tinted, `${label} : l'éruption teint l'image envoyée d'orangé (r−b au départ ${Math.round(warmth(natural))})`);
      check(await peerReceives(page), `${label} : le pair décode toujours des images, éruption posée`);
      await capture(page, `effets-eruption-${slug}`);

      // ------------------------------------------------ 4 ter. le bébé (#19779)
      const eruption = await previewWarmth(page);
      await page.click('[data-call-effects-category="face"]');
      await page.click('[data-carousel-item="baby"]');
      check(await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]'), `${label} : « Bébé » choisi, le carrousel se referme`);
      const softened = await until(page, (base) => {
        const video = document.querySelector('[data-call-mode-preview] video');
        if (video === null || video.videoWidth === 0) return false;
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(video, 0, 0, 64, 64);
        const data = context.getImageData(0, 0, 64, 64).data;
        let warmth = 0;
        for (let index = 0; index < data.length; index += 4) warmth += data[index] - data[index + 2];
        return warmth / (data.length / 4) < base - 15;
      }, eruption ?? 0, 4000);
      check(eruption !== null && softened, `${label} : « Bébé » change l'image envoyée — l'orangé de l'éruption la quitte pour l'étalonnage doux du bébé (r−b ${Math.round(eruption ?? 0)} → ${Math.round((await previewWarmth(page)) ?? 0)})`);
      check(await peerReceives(page), `${label} : le pair décode toujours des images, bébé posé`);
      await capture(page, `effets-bebe-${slug}`);
      await page.click('[data-call-effects-category="face"]');
      await page.click('[data-carousel-item="volcano"]');
      await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]');

      // ------------------------------------------------ 5. le micro coupé le reste ; les réglages
      check(JSON.stringify(await localAudioEnabled(page)) === '[false]', `${label} : micro coupé, poser un effet ne le rouvre pas`);
      const toggles = await peerToggles(page);
      check(toggles.filter((t) => t.event === 'call:toggle-audio').at(-1)?.enabled === false, `${label} : le pair sait le micro coupé`);
      await page.click('[data-call-effects-settings-toggle]');
      check(await appears(page, '[data-call-effects-settings] input[type="range"]'), `${label} : « Réglages » ouvre la luminosité`);
      await until(page, () => document.querySelector('[data-call-effects-categories]') === null);
      const settingsLayout = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
        const panel = rect('[data-call-effects-settings]');
        const bar = rect('[data-call-mode-bar]');
        const titles = [...document.querySelectorAll('[data-call-effects-settings] label span, [data-call-effects-blur] > span:first-child')].map((node) => node.textContent);
        const titleAbove = (rect('[data-call-effects-settings] label span')?.bottom ?? 1e9) <= (rect('[data-call-effects-settings] input[type="range"]')?.top ?? 0) + 1;
        return { panel, bar, titles, titleAbove, glass: document.querySelector('[data-call-effects-settings]')?.className.includes('glass-call') === true, white: document.querySelector('[data-call-effects-settings-toggle] > span')?.className.includes('bg-on-media') === true };
      });
      check(settingsLayout.panel !== null && settingsLayout.bar !== null && settingsLayout.panel.bottom <= settingsLayout.bar.top + 1, `${label} : le panneau est un verre SÉPARÉ, posé au-dessus de la barre (P8b.2)`);
      check(settingsLayout.glass && settingsLayout.white, `${label} : le panneau est de verre, et Réglages passe en disque blanc (P8b.4)`);
      check((await page.$('[data-call-mode-bar] [data-call-effects-categories]')) === null, `${label} : la barre a perdu ses puces et se resserre sur ‹ · Réglages · (+)`);
      check(settingsLayout.titles[0] === 'Luminosité' && settingsLayout.titleAbove, `${label} : « Luminosité » au-dessus de son curseur (P8b.3)`);
      await capture(page, `effets-reglages-${slug}`);
      await page.click('[data-call-effects-settings-toggle]');
      check((await vanishes(page, '[data-call-effects-settings]')) && (await appears(page, '[data-call-mode-bar] [data-call-effects-categories]')) && (await page.$('[data-call-mode="effects"] [data-call-mode-carousel]')) === null, `${label} : un second appui rend le menu de base, ses puces revenues`);
      await page.click('[data-call-effects-settings-toggle]');
      await appears(page, '[data-call-effects-settings]');
      check((await page.getAttribute('[data-call-mode-quit]', 'aria-label')) === 'Fermer les réglages', `${label} : panneau ouvert, ‹ se nomme « Fermer les réglages »`);
      await page.click('[data-call-mode-quit]');
      check((await vanishes(page, '[data-call-effects-settings]')) && (await page.$('[data-call-mode="effects"]')) !== null, `${label} : ‹ referme le panneau sans quitter le mode (#17947)`);

      // ------------------------------------------------ 5 bis. la pile d'effets : l'appui long sur (+) liste ce qui est appliqué (#17903)
      check(await holdAddLook(page), `${label} : l'appui long sur (+) liste les effets appliqués`);
      const layers = await page.$$eval('[data-call-effect-layers] [data-call-effect-layer]', (items) => items.map((item) => item.getAttribute('data-call-effect-layer')));
      check(layers.length >= 1 && layers.length <= 3 && layers[0] === 'face' && layers.includes('color'), `${label} : du dessus au dessous, trois couches au plus — « Éruption », posée après « Doré », est au-dessus (${layers.join(' > ')})`);
      await auRepos(page);
      const undoHeights = await page.$$eval('[data-call-effect-layer-undo]', (buttons) => buttons.map((button) => button.getBoundingClientRect().height));
      check(undoHeights.length > 0 && undoHeights.every((height) => height >= TAP_FLOOR - 0.5), `${label} : chaque ligne de la liste fait ${TAP_FLOOR} au moins`);
      check((await page.getAttribute('[data-call-effects-add-look]', 'aria-keyshortcuts')) === 'Shift+Enter', `${label} : le clavier a sa voie : Maj + Entrée sur (+)`);
      await capture(page, `effets-pile-${slug}`);
      await page.keyboard.press('Escape');
      check((await vanishes(page, '[data-call-effect-layers]')) && (await page.$('[data-call-mode="effects"]')) !== null, `${label} : Échap referme la liste sans quitter le mode`);

      // ------------------------------------------------ 6. ‹ garde le look et rend l'appel ; Échap aussi
      check((await page.$('[data-call-effects-validate]')) === null, `${label} : ni Valider ni ✕ (P8b.5)`);
      await page.click('[data-call-mode-quit]');
      check(await vanishes(page, '[data-call-mode]'), `${label} : ‹ quitte le mode`);
      check(await appears(page, '[data-call-control-pill]'), `${label} : la pilule revient`);
      check(await until(page, () => document.activeElement?.hasAttribute('data-call-more') === true), `${label} : le focus revient au (…)`);
      await openActions(page);
      await page.click('[data-call-control="effects"]');
      await appears(page, '[data-call-mode="effects"]');
      check((await page.getAttribute('[data-carousel-item="volcano"]', 'aria-checked')) === 'true', `${label} : l'effet validé est gardé`);
      await page.click('[data-call-effects-category="color"]');
      await page.click('[data-carousel-item="sky"]');
      await vanishes(page, '[data-call-mode="effects"] [data-call-mode-carousel]');
      check(await until(page, () => document.activeElement?.getAttribute('data-call-effects-category') === 'color'), `${label} : le carrousel refermé, le focus rejoint la puce « Couleur »`);
      await page.keyboard.press('Escape');
      check(await vanishes(page, '[data-call-mode]') && (await page.$('[data-call-screen="connected"]')) !== null, `${label} : Échap quitte le mode sans réduire l'appel`);
      await openActions(page);
      await page.click('[data-call-control="effects"]');
      await appears(page, '[data-call-mode="effects"]');
      await page.click('[data-call-effects-category="color"]');
      const restored = await page.getAttribute('[data-call-mode="effects"] [data-carousel-item][aria-checked="true"]', 'data-carousel-item');
      check(restored === 'sky', `${label} : Échap garde le look posé (« Ciel » : ${restored}), rien n'est restauré (P8b.5)`);
      await page.click('[data-call-mode-quit]');
      await vanishes(page, '[data-call-mode]');

      // ------------------------------------------------ 7. pas de zoom de caméra : le zoom numérique recadre l'image ENVOYÉE
      check((await page.$('[data-call-zoom]')) === null, `${label} : une caméra sans zoom n'affiche pas de capsule sur ma vignette`);
      const step = '[data-call-corner-frame] [data-call-self-zoom] [data-call-self-control="zoom"]';
      check((await page.getAttribute(step, 'data-call-zoom-mode').catch(() => null)) === 'local', `${label} : le cran de ma vignette règle le zoom numérique (#8441)`);
      await page.$eval(step, (button) => button.click());
      check(await until(page, () => document.querySelector('[data-call-self-control="zoom"]')?.getAttribute('aria-label')?.endsWith('2×') === true), `${label} : un cran passe à 2×`);
      check(!((await page.$eval('[data-call-corner] video', (video) => video.style.transform).catch(() => '')) ?? '').includes('scale('), `${label} : mon aperçu n'est pas agrandi à l'écran — c'est l'image envoyée qui est recadrée`);
      check(await peerReceives(page), `${label} : le pair décode toujours des images, zoom posé`);
      await page.$eval(step, (button) => button.click());
      await page.$eval(step, (button) => button.click());
      check(await until(page, () => document.querySelector('[data-call-self-control="zoom"]')?.getAttribute('aria-label')?.endsWith('1×') === true), `${label} : après le dernier cran, retour à 1×`);

      // ------------------------------------------------ 8. le mode Montage
      await openActions(page);
      await page.click('[data-call-screen] button[aria-label="Réactiver le micro"]').catch(() => undefined);
      await page.click('[data-call-control="capture"]');
      check(await appears(page, '[data-call-mode="montage"]'), `${label} : « Capturer » entre dans le mode Montage`);
      check(await vanishes(page, '[data-call-control-pill]'), `${label} : la pilule part`);
      const order = await page.$$eval('[data-call-mode="montage"] [data-carousel-item]', (items) => items.map((item) => item.getAttribute('data-carousel-item')));
      check(JSON.stringify(order) === JSON.stringify(['screen', 'cover', 'gold', 'redcarpet', 'grid', 'strip', 'polaroid', 'magazine', 'film', 'neon', 'noir', 'comic', 'heart']), `${label} : treize montages, dans l'ordre (${order.join(' · ')})`);
      const paintedAll = (selector) =>
        until(
          page,
          (target) =>
            [...document.querySelectorAll(target)].every((canvas) => {
              const context = canvas.getContext('2d');
              if (context === null || canvas.width === 0) return false;
              const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
              const colors = new Set();
              let opaque = 0;
              for (let index = 0; index < data.length; index += 16) {
                if (data[index + 3] > 0) opaque += 1;
                colors.add(`${data[index] >> 4}-${data[index + 1] >> 4}-${data[index + 2] >> 4}`);
              }
              return opaque > data.length / 16 / 2 && colors.size > 3;
            }) && document.querySelectorAll(target).length > 0,
          selector,
        );
      check(await paintedAll('[data-call-capture-preview]'), `${label} : l'aperçu plein écran se peint en direct`);
      check(await paintedAll('[data-call-capture-thumb]'), `${label} : les treize vignettes se peignent (${(await painted(page, '[data-call-capture-thumb]')).filter(Boolean).length}/13)`);
      await page.click('[data-carousel-item="cover"]');
      check((await page.getAttribute('[data-call-capture-preview]', 'data-call-capture-preview')) === 'cover', `${label} : l'aperçu passe en Couverture`);
      check(await vanishes(page, '[data-call-mode="montage"] [data-call-mode-carousel]'), `${label} : « Couverture » choisie, le carrousel se referme (#18186)`);
      check(await paintedAll('[data-call-capture-preview]'), `${label} : la couverture se peint`);
      await capture(page, `montage-couverture-${slug}`);
      // ------------------------------------------------ 8 ter. la barre du Montage est celle d'Effets (#17903, #16979)
      await auRepos(page);
      const montageBar = await page.evaluate(() => {
        const bar = document.querySelector('[data-call-mode="montage"] [data-call-mode-bar]');
        const sizes = [...(bar?.querySelectorAll('[data-call-mode-quit], [data-call-effects-settings-toggle], [data-call-effects-add-look]') ?? [])].map((button) => button.getBoundingClientRect().height);
        return {
          glass: bar?.querySelector('[data-call-mode-bar-skin]')?.className.includes('glass-call') === true,
          back: bar?.querySelector('[data-call-mode-quit]')?.getAttribute('aria-label') ?? null,
          settings: bar?.querySelector('[data-call-effects-settings-toggle]') !== null,
          add: bar?.querySelector('[data-call-effects-add-look]') !== null,
          frames: bar?.querySelector('[data-call-effects-category="frames"]')?.getAttribute('aria-pressed') ?? null,
          sizes,
          validate: document.querySelector('[data-call-effects-validate]') !== null,
          faces: document.querySelector('[data-call-mode-bar] [data-call-capture-faces]') === null,
          keyboard: document.querySelector('[data-call-record-key]') !== null,
        };
      });
      check(montageBar.glass && montageBar.back === 'Retour à l’appel' && montageBar.settings && montageBar.add && !montageBar.validate, `${label} : la barre du Montage est celle d'Effets — verre, ‹ · Réglages · (+), ni Quitter ni Valider (${JSON.stringify(montageBar.back)})`);
      check(montageBar.frames === 'false', `${label} : menu de base — la puce « Cadres » n'est pas pressée, rien n'est ouvert`);
      check(montageBar.sizes.length === 3 && montageBar.sizes.every((size) => size >= TAP_FLOOR - 0.5), `${label} : les trois boutons de la barre font ${TAP_FLOOR} au moins`);
      check(montageBar.faces && montageBar.keyboard, `${label} : « Chaque visage » (dans Réglages) et la vidéo au clavier restent atteignables`);

      await page.click('[data-call-effects-category="frames"]');
      check((await appears(page, '[data-call-mode="montage"] [data-call-mode-carousel]')) && (await page.getAttribute('[data-call-effects-category="frames"]', 'aria-pressed')) === 'true', `${label} : « Cadres » rouvre le carrousel, pressée`);
      await risen(page, '[data-call-montage-looks]');
      await centered(page, 'cover');
      const shot = page.waitForEvent('download', { timeout: 8000 });
      await page.dblclick('[data-carousel-item="cover"]');
      const download = await shot.catch(() => null);
      check(download !== null && /^meeshy-appel-cover-\d{8}-\d{6}\.jpg$/.test(download.suggestedFilename()), `${label} : deux tapes sur « Couverture » téléchargent le montage (${download?.suggestedFilename() ?? 'rien'})`);
      if (download !== null) {
        const path = join(CAPTURE_DIR ?? '/tmp', `capture-montage-${slug}.jpg`);
        await download.saveAs(path);
        const size = await jpegSize(path);
        check(size.jpeg && size.width === 1080 && size.height === 1920, `${label} : un JPEG développé de 1080 × 1920, #8695 (${size.width} × ${size.height})`);
      }
      check(await until(page, () => document.querySelector('[data-call-capture-status]')?.textContent === 'Capture enregistrée'), `${label} : « Capture enregistrée »`);
      check(await centered(page, 'cover'), `${label} : « Couverture » reste choisie, au centre`);
      const cover = await page.locator('[data-carousel-item="cover"]').boundingBox();
      await page.mouse.move(cover.x + cover.width / 2, cover.y + cover.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(700);
      await page.mouse.up();
      check(await appears(page, '[data-call-recording] [data-call-record-stop]'), `${label} : un appui long sur « Couverture » lance la vidéo`);
      const stop = await page.locator('[data-call-record-stop]').boundingBox();
      check(stop !== null && Math.abs(stop.x + stop.width / 2 - width / 2) <= 2 && Math.abs(stop.y + stop.height / 2 - height / 2) <= height * 0.1 && stop.width >= TAP_FLOOR, `${label} : le stop rond est au centre du gabarit (${JSON.stringify(stop)})`);
      check(/^0:0\d$/.test((await page.textContent('[data-call-record-clock]')) ?? ''), `${label} : un chrono discret (${await page.textContent('[data-call-record-clock]')})`);
      await page.waitForTimeout(1500);
      await capture(page, `montage-video-${slug}`);
      const clip = page.waitForEvent('download', { timeout: 8000 });
      await page.click('[data-call-record-stop]');
      const clipDownload = await clip.catch(() => null);
      const clipName = clipDownload?.suggestedFilename() ?? 'rien';
      const clipBytes = clipDownload === null ? 0 : (await stat(await clipDownload.path())).size;
      check(/^meeshy-appel-cover-\d{8}-\d{6}\.(webm|mp4)$/.test(clipName) && clipBytes > 1000, `${label} : stop télécharge la vidéo (${clipName}, ${clipBytes} octets)`);
      check(await until(page, () => document.querySelector('[data-call-capture-status]')?.textContent === 'Vidéo enregistrée') && (await page.$('[data-call-recording]')) === null, `${label} : « Vidéo enregistrée », le stop part`);
      await auRepos(page);
      const tiles = await page.$$eval('video[data-call-stream]', (videos) => videos.filter((video) => video.videoWidth > 0).length);
      const downloads = [];
      page.on('download', (item) => downloads.push(item.suggestedFilename()));
      await page.click('[data-call-effects-settings-toggle]');
      await appears(page, '[data-call-effects-settings] [data-call-capture-faces]');
      await page.click('[data-call-capture-faces]');
      check(await vanishes(page, '[data-call-effects-settings]'), `${label} : « Chaque visage », dans Réglages, rend le menu de base`);
      check(await until(page, () => /visages? enregistrés?/.test(document.querySelector('[data-call-capture-status]')?.textContent ?? '')), `${label} : « Chaque visage » le dit (${await page.textContent('[data-call-capture-status]')})`);
      const deadline = Date.now() + 3000;
      while (downloads.length < tiles && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      check(tiles > 0 && downloads.length === tiles && downloads.every((name) => /^meeshy-appel-visage-/.test(name)), `${label} : un portrait par tuile affichée (${downloads.length}/${tiles})`);

      // ------------------------------------------------ 8 bis. les cadres de capture (#8742, #8743)
      await page.click('[data-call-effects-category="frames"]');
      check(await appears(page, '[data-call-frame-moods] [data-call-frame-mood]:nth-child(2)'), `${label} : les puces d'ambiance se montrent`);
      /* Mesurées AU REPOS : la rangée arrive par le moteur des modes (fondu et montée) — une lecture prise
         pendant l'entrée lit une boîte transitoire, et le témoin rougissait au hasard des runs. */
      const chips =
        (await waitForValueSettled(page, () => [...document.querySelectorAll('[data-call-frame-moods] [data-call-frame-mood]')].map((button) => { const box = button.getBoundingClientRect(); return { id: button.getAttribute('data-call-frame-mood'), label: button.textContent, pressed: button.getAttribute('aria-pressed'), width: box.width, height: box.height }; }))) ?? [];
      check(chips[0]?.id === 'classics' && chips[0]?.label === 'Classiques' && chips[0]?.pressed === 'true' && chips.length > 2, `${label} : « Classiques » d'abord et choisie, puis ${chips.length - 1} ambiances (${chips.map((chip) => chip.label).join(' · ')})`);
      // `TAP_FLOOR - 0.5`, comme aux lignes de la barre et de la liste : `CHIP`
      // porte `min-h-11`, soit 2,75 rem — exactement 44 px —, et la boîte rendue
      // tombe à ±0,00003 px de 44 selon la passe (mesuré : 44.000030517578125 en
      // clair, 43.999969482421875 en sombre, sur le MÊME arbre). Comparer `>= 44`
      // nu faisait donc rougir cette garde une passe sur deux, en accusant tantôt
      // le clair tantôt le sombre (#18607). Une cible réellement trop petite l'est
      // de plusieurs pixels, jamais de trois cent-millièmes.
      check(chips.every((chip) => chip.height >= TAP_FLOOR - 0.5 && chip.width >= TAP_FLOOR - 0.5), `${label} : chaque puce fait ${TAP_FLOOR} au moins`);
      const classics = await page.$$eval('[data-call-mode="montage"] [data-carousel-item]', (items) => items.map((item) => item.getAttribute('data-carousel-item')));
      const mood = chips[1]?.id ?? '';
      await page.click(`[data-call-frame-mood="${mood}"]`);
      const framesOf = () => page.$$eval('[data-call-mode="montage"] [data-carousel-item]', (items) => items.map((item) => item.getAttribute('data-carousel-item') ?? ''));
      const duoFrames = await framesOf();
      check((await page.getAttribute(`[data-call-frame-mood="${mood}"]`, 'aria-pressed')) === 'true' && JSON.stringify(duoFrames) !== JSON.stringify(classics) && duoFrames.length > 0 && duoFrames.every((id) => id.startsWith(`${mood}.`) && id.endsWith('.duo')), `${label} : toucher « ${chips[1]?.label} » change le carrousel — ses cadres de duo (${duoFrames.join(' · ')})`);
      check((await page.getAttribute('[data-call-capture-preview]', 'data-call-capture-preview')) === duoFrames[0], `${label} : le premier cadre passe à l'aperçu`);
      check(await paintedAll('[data-call-frame-thumb]'), `${label} : les vignettes de cadre se peignent (${(await painted(page, '[data-call-frame-thumb]')).filter(Boolean).length})`);
      check(await paintedAll('[data-call-capture-preview]'), `${label} : l'aperçu du cadre se peint en direct`);
      await capture(page, `montage-cadre-${slug}`);
      check(await holdAddLook(page), `${label} : l'appui long sur (+), au Montage, liste le cadre choisi`);
      check((await page.$$eval('[data-call-effect-layers] [data-call-effect-layer]', (items) => items.map((item) => item.getAttribute('data-call-effect-layer')))).includes('frame'), `${label} : le cadre est une couche de la pile`);
      await capture(page, `montage-pile-${slug}`);
      await page.click('[data-call-effect-layer-undo="frame"]');
      check(await vanishes(page, '[data-call-effect-layers]'), `${label} : annuler le cadre referme la liste et rend le menu de base`);
      await page.click('[data-call-effects-category="frames"]');
      check((await page.getAttribute('[data-call-frame-mood="classics"]', 'aria-pressed')) === 'true', `${label} : le cadre annulé, « Cadres » rouvre les classiques`);
      await page.click(`[data-call-frame-mood="${mood}"]`);
      await centered(page, duoFrames[0]);
      const framed = page.waitForEvent('download', { timeout: 8000 });
      await page.dblclick(`[data-carousel-item="${duoFrames[0]}"]`);
      const framedDownload = await framed.catch(() => null);
      check(framedDownload !== null && /^meeshy-appel-cadre-[a-z0-9-]+-duo-\d{8}-\d{6}\.jpg$/.test(framedDownload.suggestedFilename()), `${label} : deux tapes sur le cadre le photographient (${framedDownload?.suggestedFilename() ?? 'rien'})`);
      if (framedDownload !== null) {
        const path = join(CAPTURE_DIR ?? '/tmp', `capture-cadre-${slug}.jpg`);
        await framedDownload.saveAs(path);
        const size = await jpegSize(path);
        check(size.jpeg && size.width === 1080 && size.height === 1920, `${label} : le cadre part en JPEG de 1080 × 1920 (${size.width} × ${size.height})`);
      }
      await page.evaluate(() => window.__meeshyFixtureCallPeer?.join({ userId: 'u-fixture-call-lina', name: 'Lina Moreau' }));
      check(await until(page, () => [...document.querySelectorAll('[data-call-mode="montage"] [data-carousel-item]')].every((item) => !(item.getAttribute('data-carousel-item') ?? '').endsWith('.duo'))), `${label} : une troisième personne arrive — le cadre de duo passe à sa variante, ou aux classiques`);
      const trioChips = await page.$$eval('[data-call-frame-moods] [data-call-frame-mood]', (buttons) => buttons.map((button) => button.getAttribute('data-call-frame-mood') ?? ''));
      const offeredAtThree = [];
      for (const id of trioChips.slice(1)) {
        await page.click(`[data-call-frame-mood="${id}"]`);
        offeredAtThree.push(...(await framesOf()));
      }
      check(trioChips.length > 1 && offeredAtThree.length > 0 && offeredAtThree.every((id) => !id.endsWith('.duo')), `${label} : à trois, aucune ambiance n'offre un cadre de duo (${offeredAtThree.length} cadres, ${offeredAtThree.filter((id) => id.endsWith('.duo')).length} de duo)`);
      await page.click('[data-call-frame-mood="classics"]');
      check(JSON.stringify(await framesOf()) === JSON.stringify(classics), `${label} : « Classiques » rend les treize montages`);
      await page.keyboard.press('Escape');
      check(await vanishes(page, '[data-call-mode]'), `${label} : Échap quitte le mode Montage`);

      await page.click('[data-call-screen] button[aria-label="Réactiver le micro"]').catch(() => undefined);
      await openActions(page);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }

  // ------------------------------------------------ 10. le cadre en direct suit la scène quand la colonne du journal s'ouvre (W1, #17929)
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const label = 'sombre 1280×800 (W1)';
    const geometry = () =>
      page.evaluate(() => {
        const box = (selector) => {
          const node = document.querySelector(selector);
          if (node === null) return null;
          const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
          return { left, right, top, bottom, width, height };
        };
        const canvas = document.querySelector('canvas[data-call-live-frame-surface]');
        return { bounds: box('[data-call-live-frame-bounds]'), stage: box('[data-call-stage-surface]'), column: box('[data-call-journal-column]:not([data-leaving])'), canvas: canvas === null ? null : { cw: canvas.clientWidth, ch: canvas.clientHeight, w: canvas.width, h: canvas.height }, viewport: window.innerWidth };
      });
    const settled = () => auRepos(page, { selecteur: '[data-call-live-frame-bounds]', timeout: 4000 });
    /** La toile redimensionnée est repeinte à sa place : sa matrice a le rapport de sa case (aucune attente à durée fixe). */
    const repainted = () => until(page, () => { const canvas = document.querySelector('canvas[data-call-live-frame-surface]'); return canvas !== null && canvas.clientWidth > 0 && Math.abs(canvas.width / canvas.height - canvas.clientWidth / canvas.clientHeight) < 0.02; });
    const near = (a, b) => a !== undefined && b !== undefined && Math.abs(a - b) <= 1.5;
    /* #19670 : la seule porte du journal est « Journal » au pied des sous-titres ; colonne ouverte, le même bouton la referme. */
    const toggleJournal = async () =>
      page.evaluate(() => {
        document.querySelector('[data-call-control-pill] [data-call-captions-journal]')?.click();
        const moved = document.querySelector('[data-call-live-frame-bounds]')?.getAnimations() ?? [];
        return moved.flatMap((animation) => (animation.effect?.getKeyframes() ?? []).flatMap((frame) => Object.keys(frame))).filter((key) => !['offset', 'computedOffset', 'easing', 'composite', 'transform'].includes(key));
      });
    const bounded = async (rtl) => {
      const g = await geometry();
      const side = rtl ? 'à gauche' : 'à droite';
      check(g.column !== null && g.bounds !== null && g.stage !== null, `${label}${rtl ? ' RTL' : ''} : la colonne est ouverte et la surface du cadre est posée`);
      if (g.column === null || g.bounds === null || g.stage === null) return;
      check(rtl ? g.bounds.left >= g.column.right - 1.5 : g.bounds.right <= g.column.left + 1.5, `${label}${rtl ? ' RTL' : ''} : la surface du cadre s'arrête avant la colonne, ${side} (${Math.round(g.bounds.left)}–${Math.round(g.bounds.right)} px, colonne ${Math.round(g.column.left)}–${Math.round(g.column.right)})`);
      check(near(g.bounds.left, g.stage.left) && near(g.bounds.right, g.stage.right), `${label}${rtl ? ' RTL' : ''} : la surface du cadre a la place de la scène réduite (${Math.round(g.bounds.width)} px pour ${Math.round(g.stage.width)})`);
      check(g.canvas !== null && g.canvas.cw > 0 && Math.abs(g.canvas.w / g.canvas.h - g.canvas.cw / g.canvas.ch) < 0.02, `${label}${rtl ? ' RTL' : ''} : la toile est peinte à la taille de cette place, sans déformation (${JSON.stringify(g.canvas)})`);
    };
    try {
      check(await startConnectedVideoCall(page), `${label} : l'appel se connecte et la caméra s'allume`);
      await openActions(page);
      await page.click('[data-call-control="capture"]');
      check(await appears(page, '[data-call-mode="montage"]'), `${label} : « Capturer » entre dans le mode Montage`);
      await page.click('[data-call-effects-category="frames"]');
      check(await until(page, () => document.querySelectorAll('[data-call-frame-moods] [data-call-frame-mood]').length > 2), `${label} : les ambiances de cadre se montrent`);
      await page.evaluate(() => document.querySelectorAll('[data-call-frame-moods] [data-call-frame-mood]')[1]?.click());
      check(await until(page, () => document.querySelector('[data-call-mode="montage"] [data-carousel-item]')?.getAttribute('data-carousel-item')?.endsWith('.duo') === true), `${label} : une ambiance offre des cadres de duo, le premier passe à l'aperçu`);
      check(await appears(page, '[data-call-live-frame-hold]'), `${label} : un cadre de duo offre « Cadre en direct »`);
      await page.click('[data-call-live-frame-hold]');
      await page.keyboard.press('Escape');
      check(await vanishes(page, '[data-call-mode]'), `${label} : Échap quitte le mode Montage`);
      check(await appears(page, 'canvas[data-call-live-frame-surface]'), `${label} : le cadre gardé se peint autour des deux vidéos`);
      await openActions(page);
      await page.click('[data-call-rail="call"] [data-call-captions]');
      await page.click('[data-call-more]');
      check(await appears(page, '[data-call-control-pill] [data-call-captions-journal]'), `${label} : les sous-titres allumés portent « Journal » à leur pied`);
      await settled();
      const before = await geometry();
      check(before.bounds !== null && near(before.bounds.width, before.viewport), `${label} : colonne fermée, la surface couvre la fenêtre (${Math.round(before.bounds?.width ?? 0)} px sur ${before.viewport})`);

      const impure = await toggleJournal();
      check(impure.length === 0, `${label} : la surface rejoint la scène par la transformation seule (propriétés animées hors transform : ${JSON.stringify(impure)})`);
      check(await appears(page, '[data-call-journal-column]:not([data-leaving])'), `${label} : « Journal » ouvre la colonne`);
      await settled();
      await repainted();
      await bounded(false);
      await capture(page, 'cadre-colonne-dark-1280x800');

      await toggleJournal();
      check(await vanishes(page, '[data-call-journal-column]'), `${label} : « Journal » referme la colonne`);
      await settled();
      await repainted();
      const after = await geometry();
      check(after.bounds !== null && near(after.bounds.width, after.viewport) && after.canvas !== null && Math.abs(after.canvas.w / after.canvas.h - after.canvas.cw / after.canvas.ch) < 0.02, `${label} : la colonne repartie, la surface couvre de nouveau la fenêtre (${Math.round(after.bounds?.width ?? 0)} px)`);

      await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
      await toggleJournal();
      check(await appears(page, '[data-call-journal-column]:not([data-leaving])'), `${label} RTL : « Journal » ouvre la colonne`);
      await settled();
      await repainted();
      await bounded(true);
      await capture(page, 'cadre-colonne-rtl-dark-1280x800');
      await page.evaluate(() => document.documentElement.setAttribute('dir', 'ltr'));
      await openActions(page);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }

  // ------------------------------------------------ 7 bis. une caméra qui offre le zoom
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
  await context.addInitScript(ARM_PEER_AND_ZOOM);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    check(await startConnectedVideoCall(page), 'zoom : l’appel se connecte et la caméra s’allume');
    check((await page.$('[data-call-zoom]')) === null, 'zoom : pas de capsule sur ma vignette en coin');
    await page.click('[data-call-corner]');
    check(await appears(page, '[data-call-zoom]'), 'zoom : mon image en plein écran montre la capsule, sur le bord');
    const value = () => page.$eval('[data-call-zoom-value]', (el) => el.textContent ?? '');
    check((await value()) === '1×', `zoom : l’indicateur dit « ${await value()} »`);
    await auRepos(page);
    const plus = await page.locator('[data-call-zoom-in]').boundingBox();
    check(plus !== null && plus.width >= TAP_FLOOR && plus.height >= TAP_FLOOR, `zoom : « Zoomer » fait ${TAP_FLOOR} au moins`);
    await page.click('[data-call-zoom-in]');
    check(await until(page, () => window.__gateZoom === 1.3), 'zoom : « Zoomer » règle la caméra (zoom 1,3)');
    check((await value()) === '1,3×', `zoom : l’indicateur suit (« ${await value()} »)`);
    await capture(page, 'zoom-capsule-dark-390x844');
    await openActions(page);
    await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
  } catch (error) {
    failures.push(`zoom : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
  }
  check(errors.length === 0, `zoom : aucune erreur de page — ${JSON.stringify(errors)}`);
  await context.close();

  // ------------------------------------------------ 7 ter. la barre garde sa hauteur à hauteur compacte (#17927)
  for (const compact of COMPACT_CASES) await compactCase(browser, compact);
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`    · ${f}`);
  process.exit(1);
}
console.log('\n  Les effets de couleur et de visage partent chez le pair sans perdre une image, dans un mode qui libère l’écran ; le micro coupé le reste ; les treize montages se peignent en direct, se photographient en deux tapes et se filment en appui long ; les cadres s’offrent par ambiance selon le nombre de personnes, jamais un cadre de duo à trois ; la capsule du zoom n’apparaît que sur mon image en plein écran, un cran « 1× » sur ma vignette.\n');
