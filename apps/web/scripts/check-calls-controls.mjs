#!/usr/bin/env node
/**
 * UNE CHOSE À LA FOIS — LES CONTRÔLES D'UN APPEL EN COURS DANS UN NAVIGATEUR
 * RÉEL (#8433, #8438, #8439, #8437, #8550, #8575, #8576, #8577, #8578).
 *
 * Les témoins `bun test` prouvent les règles (la machine d'état de la couche,
 * `lib/calls/call-screen-layer.ts` ; la vignette, `lib/calls/call-self-tile.ts`)
 * et chaque bouton avec des doublures. Aucun ne prouve que, dans Chromium, sur
 * le `dist` construit, un appui part bien sur le fil de la passerelle, qu'un
 * DOIGT fait défiler les rangées, ni qu'un PINCEMENT à deux doigts change la
 * taille de ma vignette. Ce gate le mesure avec le pair qui décroche
 * (`fixtures-call-peer.ts`), en clair et en sombre (390 × 844) puis au doigt
 * (320 × 568, écran tactile émulé, gestes envoyés par CDP) :
 *
 *  1. un appel vocal se connecte ; un toucher sur le fond range les commandes,
 *     un second les rend (#17945) ; le `(…)` sort DEUX RAILS (#17327) : « Mon
 *     image » sur le bord de début, « L'appel » sur le bord de fin, en
 *     colonnes de verre de boutons de 44 px (chacun son disque, sans flou à
 *     lui — #17345), au milieu de l'écran ; la pilule ne grandit pas ;
 *     « L'appel » : Sous-titres, Enregistrer, Ajouter, Journal, Réagir ;
 *     caméra éteinte, « Mon image » : Caméra et Écran seuls ;
 *  2. « Réagir » : la palette REMPLACE les rangées (#8578), avec ‹ Retour et
 *     ✕ Fermer ; 🎉 part (`call:reaction`) et monte aussitôt ; la réaction du
 *     pair monte sous son nom ; sous `prefers-reduced-motion`, elle s'efface
 *     sur place ; ‹ rend les rangées et le focus à « Réagir » ; Échap ferme
 *     tout (repos) et rend le focus au `(…)`, sans réduire l'appel ;
 *  3. « Enregistrer » demande « Audio seul » ou « Audio et vidéo », à la place
 *     des rangées ;
 *  4. « Ajouter » ouvre la liste, à la place des rangées : le pair dans
 *     l'appel, Bruno (contact accepté) à inviter ; « Inviter » part
 *     (`call:invite-participant`) et Bruno sonne AUSSITÔT ; l'appel passe en
 *     grille ;
 *  5. sur la tuile du pair, le menu de modération : « Couper le micro » part
 *     (`call:mute-participant`) ; « Retirer de l'appel » demande confirmation,
 *     Annuler ne retire personne ;
 *  6. à plusieurs, les deux familles reviennent en RANGÉES titrées DANS la
 *     pilule, qui grandit, et aucun rail ne sort ; la grille s'arrête au-dessus
 *     de la pilule, au repos comme agrandie (#17949) ; le pair coupe mon micro : il est coupé, et « Nadia Benali a coupé votre
 *     micro » s'affiche ; je peux le rouvrir ;
 *  7. aucun verre dans un verre, aucune erreur de page ;
 *  8. en vidéo : ma vignette en coin est à ×2, SANS capsule de zoom (#8576) et
 *     SANS commande autour d'elle (seul le cran du zoom, #8441, se pose dans
 *     son coin) ; « Capturer » suit « Réagir » dans le rail de l'appel ; les
 *     commandes de MA caméra (Caméra · Effets · Écran) sont dans le rail de
 *     « Mon image », et le (…) ne les double pas (#8626) ; un toucher sur la
 *     scène efface l'en-tête et la pilule et fait glisser les rails hors de
 *     l'écran, un second les rend ; rien ne s'efface tout seul, pas même un
 *     panneau ouvert (#8988) ; toucher ma vignette met MON image en plein
 *     écran : plus de rangée en haut, la capsule du zoom se pose sur le
 *     bord ; « Effets » du rail entre dans le MODE : en-tête, pilule et rails
 *     partent, le carrousel se centre en bas ; ✕ en sort ;
 *  9. au DOIGT (320 × 568) : sans geste, rien ne s'efface (#8988) ; un
 *     toucher sur la scène range les commandes, le suivant les rend — même
 *     posé là où était `(…)`, qui, rangé, n'agit pas ; en portrait comme en
 *     paysage, aucun rail ne recouvre ma vignette (P2, #17429) ; en paysage, un
 *     glissé fait défiler CHAQUE rail débordant sans rien ranger (#8736), ce qui
 *     y défile s'estompant à ses deux bords (facture #17406), et les carrousels
 *     des deux modes (`scrollLeft` mesuré) — celui du Montage même quand
 *     l'atelier des cadres, retenu, arrive pendant le glissé : le même nœud
 *     reste sous le doigt et continue de défiler (#25708) ; un pincement à
 *     deux doigts sur ma vignette la passe à ×3, un pincement serré à ×1 ; la
 *     taille est retenue pour l'appel.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette (`controles-*.png`).
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { FACT_CEILING_MS } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { readChunkManifest } from './lib/chunk-manifest.mjs';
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
/** Le disque d'un bouton posé DANS un verre : le `soft` du kit (#21990), ou le disque d'appel dessiné d'un bouton qui n'y est pas encore passé. */
const DISC = '.glass-call-disc, .kit-btn[data-kit-btn-kind="soft"]';
const PEER_ID = 'u-fixture-call-peer';
const PEER_NAME = 'Nadia Benali';

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const appears = (page, selector, timeout = FACT_CEILING_MS) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
const gone = (page, selector, timeout = FACT_CEILING_MS) => page.waitForSelector(selector, { state: 'detached', timeout }).then(() => true, () => false);
const until = (page, fn, arg, timeout = FACT_CEILING_MS) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);

/** Une ABSENCE ne s'attend pas : on la guette, plus longtemps que l'ancien effacement automatique (5 s). */
const HIDING_WATCH_MS = 5200;

const ARM_PEER = () => localStorage.setItem('meeshy.fixtures.callPeer', '1');

/* Une caméra qui OFFRE le zoom (Chrome sur Android) : la capsule n'apparaît qu'en plein écran. */
const ARM_PEER_AND_ZOOM = () => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  const capabilities = MediaStreamTrack.prototype.getCapabilities;
  const settings = MediaStreamTrack.prototype.getSettings;
  MediaStreamTrack.prototype.getCapabilities = function getCapabilities() {
    const base = capabilities.call(this);
    return this.kind === 'video' ? { ...base, zoom: { min: 1, max: 4, step: 0.1 } } : base;
  };
  MediaStreamTrack.prototype.getSettings = function getSettings() {
    const base = settings.call(this);
    return this.kind === 'video' ? { ...base, zoom: 1 } : base;
  };
};

const sizes = async (page, selector) => {
  await auRepos(page);
  return page.$$eval(selector, (elements, disc) => {
    const blurs = (node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none';
    return elements.map((element) => ({ w: element.getBoundingClientRect().width, h: element.getBoundingClientRect().height, blur: blurs(element) || [...element.querySelectorAll('*')].some(blurs), disc: element.matches(disc) || element.querySelector(disc) !== null }));
  }, DISC);
};

const nestedGlass = (page) =>
  page.evaluate(() => {
    const blurs = (node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none';
    const glasses = [...document.querySelectorAll('*')].filter((node) => blurs(node) && (node.closest('[data-call-screen]') !== null || node.matches('.glass-call, .glass-call-prominent, .glass-call-danger')));
    return glasses.filter((glass) => glasses.some((other) => other !== glass && other.contains(glass))).map((glass) => glass.outerHTML.slice(0, 160));
  });

/** Chaque rangée : sa légende, son défilement horizontal, ses boutons sur UNE ligne, au-dessus de la ligne de base. */
const rowsOf = (page) =>
  page.evaluate(() => {
    const more = document.querySelector('[data-call-more]')?.getBoundingClientRect();
    const pill = document.querySelector('[data-call-control-pill]')?.getBoundingClientRect();
    return [...document.querySelectorAll('[data-call-row]')].map((row) => {
      const scroller = row.querySelector('[data-call-row-scroll]');
      const style = scroller === null ? null : getComputedStyle(scroller);
      const box = row.getBoundingClientRect();
      const tops = [...(scroller?.children ?? [])].map((child) => Math.round(child.getBoundingClientRect().top));
      return {
        side: row.getAttribute('data-call-row'),
        title: row.querySelector('[data-call-row-title]')?.textContent ?? '',
        role: scroller?.getAttribute('role'),
        overflowX: style?.overflowX,
        snap: style?.scrollSnapType ?? '',
        fade: ((style?.maskImage || style?.webkitMaskImage || 'none').match(/transparent|rgba\(0, 0, 0, 0\)/g) ?? []).length,
        wrap: style?.flexWrap,
        oneLine: new Set(tops).size <= 1,
        above: more !== undefined && box.bottom <= more.top + 1,
        inside: pill !== undefined && box.left >= pill.left - 1 && box.right <= pill.right + 1 && box.top >= pill.top - 1,
      };
    });
  });

/** Un panneau : dans le cadre de la pilule, et SEUL — rangées et rails sont partis (#8578, #17327). */
const replacesRows = (page, selector) =>
  until(
    page,
    (target) => {
      const panel = document.querySelector(target);
      const pill = panel?.closest('[data-call-control-pill]');
      if (panel == null || pill == null) return false;
      const a = panel.getBoundingClientRect();
      const b = pill.getBoundingClientRect();
      return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1 && document.querySelector('[data-call-row], [data-call-rail]') === null;
    },
    selector,
  );

/** Chaque rail : sa famille, son bord, ses boutons, sa place au milieu de l'écran (#17327). */
const railsOf = async (page) => {
  await auRepos(page, { selecteur: '[data-call-rail]' });
  return page.evaluate((DISC) => {
    const keyOfButton = (button) => button.getAttribute('data-call-control') ?? (button.hasAttribute('data-call-record') ? 'record' : button.hasAttribute('data-call-captions') ? 'captions' : button.hasAttribute('data-call-screen-share') ? 'screen' : (button.getAttribute('aria-label') ?? '?'));
    const pill = document.querySelector('[data-call-control-pill]')?.getBoundingClientRect();
    const width = window.innerWidth;
    const height = window.innerHeight;
    return [...document.querySelectorAll('[data-call-rail]')].map((rail) => {
      const box = rail.getBoundingClientRect();
      const buttons = [...rail.querySelectorAll('button')];
      const boxes = buttons.map((button) => button.getBoundingClientRect());
      return {
        family: rail.getAttribute('data-call-rail'),
        label: rail.getAttribute('aria-label') ?? '',
        role: rail.getAttribute('role'),
        orientation: rail.getAttribute('aria-orientation'),
        overflowY: getComputedStyle(rail.querySelector('[data-call-rail-scroll]') ?? rail).overflowY,
        fade: /^linear-gradient\(.*rgba\(0, 0, 0, 0\).*rgba\(0, 0, 0, 0\)\)$/.test(getComputedStyle(rail.querySelector('[data-call-rail-scroll]') ?? rail).maskImage ?? ''),
        tile: document.querySelector('[data-call-corner-frame], [data-call-shared-screen] [data-call-corner]')?.getBoundingClientRect().toJSON() ?? null,
        clearOfTile: (() => {
          const tile = document.querySelector('[data-call-corner-frame], [data-call-shared-screen] [data-call-corner]')?.getBoundingClientRect();
          return tile === undefined || box.right <= tile.left || box.left >= tile.right || box.bottom <= tile.top || box.top >= tile.bottom;
        })(),
        keys: buttons.map(keyOfButton),
        sizes: boxes.map((b) => Math.round(Math.min(b.width, b.height))),
        disc: buttons.every((button) => button.matches(DISC) || button.querySelector(DISC) !== null),
        blur: buttons.some((button) => [button, ...button.querySelectorAll('*')].some((node) => (getComputedStyle(node).backdropFilter || 'none') !== 'none')),
        onStart: box.right <= width / 2,
        onEnd: box.left >= width / 2,
        edge: Math.round(Math.min(box.left, width - box.right)),
        middle: (box.top + box.bottom) / 2 > height * 0.3 && (box.top + box.bottom) / 2 < height * 0.7,
        onScreen: box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height,
        abovePill: pill === undefined || box.bottom <= pill.top + 1,
        box: { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), bottom: Math.round(box.bottom) },
      };
    });
  }, DISC);
};

const panelFrame = async (page, label) => {
  const back = await sizes(page, '[data-panel-back]');
  const close = await sizes(page, '[data-panel-close]');
  check(back.length === 1 && close.length === 1 && [...back, ...close].every((button) => button.w >= TAP_FLOOR && button.h >= TAP_FLOOR), `${label} : ‹ Retour et ✕ Fermer, ${TAP_FLOOR} au moins`);
};

const focused = (page, selector) => page.evaluate((target) => document.activeElement?.matches(target) === true, selector);

/** Les rails et la capsule du zoom glissent (300 ms) : on les mesure posés, jamais en route. */
const railsSettled = (page) => auRepos(page, { selecteur: '[data-call-screen]' });

const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await railsSettled(page);
};

const startConnectedCall = async (page) => {
  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row] a');
  const first = await page.$eval('[data-row]', (el) => el.getAttribute('data-row'));
  await page.click(`[data-row="${first}"] a`);
  await page.waitForURL(`**/c/${first}`);
  await page.click('[data-thread-call="menu"]');
  await page.getByRole('menuitem', { name: 'Appel vocal' }).click();
  if (!(await appears(page, '[data-call-screen="connected"]', 15_000))) return false;
  return appears(page, `[data-call-screen] [aria-label*="${PEER_NAME}"], [data-call-status]`);
};

const startVideo = async (page) => {
  if (!(await startConnectedCall(page))) return false;
  await openActions(page);
  await page.click('button[aria-label="Activer la caméra"]');
  return appears(page, '[data-call-self-tile]');
};

/** Visible = rendu, et ni lui ni un ancêtre n'est transparent ou invisible. */
const visibility = (page, selectors) =>
  page.evaluate((list) =>
    list.map((selector) => {
      const element = document.querySelector(selector);
      if (element === null) return [selector, 'absent'];
      const chain = [];
      for (let node = element; node !== null; node = node.parentElement) chain.push(node);
      const hidden = chain.some((node) => {
        const style = getComputedStyle(node);
        return style.opacity === '0' || style.visibility === 'hidden';
      });
      return [selector, hidden ? 'effacé' : 'visible'];
    }),
  selectors);

/** Attend que chaque sélecteur soit effacé (opacité 0 atteinte, transition finie) — ou rende l'état lu. */
const fadedAll = async (page, selectors) => {
  const done = await until(
    page,
    (list) =>
      list.every((selector) => {
        const element = document.querySelector(selector);
        if (element === null) return false;
        for (let node = element; node !== null; node = node.parentElement) if (getComputedStyle(node).opacity === '0') return true;
        return false;
      }),
    selectors,
  );
  return { done, seen: await visibility(page, selectors) };
};

/** Le focus rendu par une fermeture se pose après le rendu : on l'attend avant de toucher la scène. */
const focusSettled = (page, selector) => until(page, (target) => document.activeElement?.matches(target) === true, selector);

const tapStage = async (page, shown) => {
  const { width, height } = page.viewportSize();
  await page.mouse.click(width * 0.3, height * 0.55);
  return appears(page, `[data-call-chrome="${shown ? 'shown' : 'hidden'}"]`);
};

/** #17949 : chaque vignette de la grille s'arrête au-dessus de la pilule, au repos comme agrandie — ses plaques de nom restent visibles. Mesuré une fois le mouvement fini (les boucles, halo et sonnerie, ne finissent jamais). */
const gridClearOfPill = async (page) => {
  await until(page, () => document.querySelector('[data-call-screen]')?.getAnimations({ subtree: true }).every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity) ?? true);
  return page.evaluate(() => {
    const pill = document.querySelector('[data-call-control-pill]');
    const box = pill?.getBoundingClientRect();
    const tiles = [...document.querySelectorAll('[data-call-slot]')].map((slot) => slot.getBoundingClientRect());
    return { pill: pill?.getAttribute('data-call-control-pill') ?? null, clear: box !== undefined && tiles.length > 0 && tiles.every((tile) => tile.bottom <= box.top + 1), pillTop: Math.round(box?.top ?? -1), bottoms: tiles.map((tile) => Math.round(tile.bottom)) };
  });
};

/* ------------------------------------------------ les gestes au doigt (CDP) */

const touch = (cdp, type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, id) => ({ x: point.x, y: point.y, id, radiusX: 4, radiusY: 4, force: 1 })) });

/** Un doigt glisse de `from` à `to`, en `steps` mouvements. */
const drag = async (cdp, from, to, steps = 14) => {
  await touch(cdp, 'touchStart', [from]);
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    await touch(cdp, 'touchMove', [{ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio }]);
  }
  await touch(cdp, 'touchEnd', []);
};

/** Deux doigts, écartés de `fromGap` à `toGap` autour de `center`. */
const pinch = async (cdp, center, fromGap, toGap, steps = 12) => {
  const at = (gap) => [
    { x: center.x - gap / 2, y: center.y },
    { x: center.x + gap / 2, y: center.y },
  ];
  await touch(cdp, 'touchStart', at(fromGap));
  for (let step = 1; step <= steps; step += 1) await touch(cdp, 'touchMove', at(fromGap + ((toGap - fromGap) * step) / steps));
  await touch(cdp, 'touchEnd', []);
};

/**
 * LE CENTRE D'UNE CIBLE QUI LUI APPARTIENT (#20035, #20040, #20108, #20151).
 *
 * `boundingBox()` dit où la cible EST ; il ne dit pas qu'un toucher à cet
 * endroit LUI parvient. Entre les deux, il y a tout ce qui s'en va.
 *
 * Mesuré image par image sur le gabarit 568 × 320, après la fermeture des
 * rails : `data-call-layer` passe à `idle` dès la PREMIÈRE image, alors que
 * quatre transitions CSS courent encore ~320 ms. Pendant les deux premières,
 * le centre du bouton « Journal » du pied des sous-titres est occupé par la
 * COLONNE DE RAIL QUI SORT — `document.elementFromPoint` y rend
 * `DIV.flex min-h-0 flex-col items-center`, que le bouton ne contient pas.
 * Un toucher qui tombe dans cette fenêtre part au rail sortant : le panneau
 * ne s'ouvre jamais, et la lecture suivante de `[data-call-journal]` échoue.
 * À l'image 3, le bouton possède son centre et le journal s'ouvre : 0 rouge
 * sur 20 depuis.
 *
 * C'est le défaut que quatre issues ont décrit sans le nommer, et sa forme
 * explique ce qu'aucune hypothèse de dérive n'expliquait : **une seule pose
 * rougit** parce que 568 × 320 est la seule qui touche un contrôle DANS la
 * pilule juste après avoir refermé les rails — les autres redimensionnent la
 * fenêtre et ne touchent plus rien.
 *
 * L'attente est donc celle de la POSSESSION, pas celle des animations. Un
 * `railsSettled` de plus refermerait cette fenêtre-ci (les transitions la
 * couvrent) et manquerait la suivante : un recouvrement n'a pas besoin
 * d'animer pour avaler un toucher. On attend que la cible possède son centre
 * sur deux images consécutives, rect stable — jamais un délai arbitraire, qui
 * ne mesure rien et se périme au premier coureur plus lent.
 *
 * Une cible qui ne possède JAMAIS son centre fait LEVER, en nommant ce qui
 * l'occupe : ce n'est pas un flottement, c'est la loi 4 du dépôt — un
 * contrôle existe s'il a un effet — et le `try/catch` de la pose en fait une
 * ligne d'invariant rompu au lieu d'un toucher perdu en silence.
 */
const OWNS_LIMIT = FACT_CEILING_MS;
const centerOfSelector = async (page, selector) => {
  const posed = await page.evaluate(
    ([target, limit]) =>
      new Promise((resolve) => {
        const started = performance.now();
        let previous = null;
        const read = () => {
          const element = document.querySelector(target);
          if (element === null) {
            if (performance.now() - started > limit) resolve({ found: false });
            else requestAnimationFrame(read);
            return;
          }
          const box = element.getBoundingClientRect();
          const rect = { x: box.left + box.width / 2, y: box.top + box.height / 2, w: box.width, h: box.height };
          const hit = document.elementFromPoint(rect.x, rect.y);
          const owns = hit !== null && element.contains(hit);
          const still = previous !== null && Math.abs(rect.x - previous.x) < 0.5 && Math.abs(rect.y - previous.y) < 0.5 && Math.abs(rect.w - previous.w) < 0.5 && Math.abs(rect.h - previous.h) < 0.5;
          if (owns && previous !== null && previous.owns && still) {
            resolve({ found: true, owns: true, center: [rect.x, rect.y] });
            return;
          }
          if (performance.now() - started > limit) {
            resolve({ found: true, owns: false, center: [rect.x, rect.y], occupant: hit === null ? 'rien' : `${hit.tagName}${hit.className === '' ? '' : `.${String(hit.className).slice(0, 48)}`}`, rect: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } });
            return;
          }
          previous = { ...rect, owns };
          requestAnimationFrame(read);
        };
        requestAnimationFrame(read);
      }),
    [selector, OWNS_LIMIT],
  );
  if (!posed.found) return [0, 0];
  if (!posed.owns) throw new Error(`la cible \`${selector}\` n'a jamais possédé son centre en ${OWNS_LIMIT} ms — rect ${JSON.stringify(posed.rect)}, le centre appartient à ${posed.occupant}`);
  return posed.center;
};

/**
 * LA PISTE QUE LE DOIGT VA TOUCHER, POSÉE (#25697) : la `index`-ième `selector`
 * de la page À CET INSTANT — connectée, qui déborde, même nœud et même boîte
 * sur deux images, et qui possède le point où le doigt se posera (`edge` px
 * avant son bord de fin). Rend sa boîte et sa marge, et marque le nœud pour
 * que la lecture d'après sache si c'est encore lui.
 *
 * Mesuré sous charge (#25697, 3 rouges sur 15) : le Montage REMONTAIT son
 * carrousel quand l'atelier des cadres arrivait (clé `classics:all` puis
 * `classics:spotlight`, corrigé par #25708). L'ancienne attente tenait le nœud
 * résolu AVANT ce remontage : détaché dès la première image (`isConnected`
 * faux, `scrollWidth` 0), elle tournait ses 3 s puis rendait « rien à faire
 * défiler » (`room: 0`), ou une boîte nulle. On relit donc la piste dans la
 * page à chaque image, et une piste qui ne se pose jamais fait LEVER en disant
 * ce qu'on a vu, au lieu de passer pour vide.
 *
 * Deux images identiques ne suffisent pas (#26737) : le Montage MONTE du bas à
 * son ouverture, et sous charge ses premières images sont encore au départ de
 * la montée. Le doigt visait alors 90 px sous la piste, à côté d'elle (5 rouges
 * sur 45). On attend donc que rien n'anime plus la piste ni ce qui la porte.
 */
const POSE_LIMIT = FACT_CEILING_MS;
const poseTrack = async (page, selector, index, edge) => {
  const posed = await page.evaluate(
    ([target, at, inset, limit]) =>
      new Promise((resolve) => {
        const started = performance.now();
        let previous = null;
        const read = () => {
          const element = document.querySelectorAll(target)[at] ?? null;
          const box = element?.getBoundingClientRect() ?? null;
          const room = element === null ? 0 : element.scrollWidth - element.clientWidth;
          const point = box === null ? null : { x: box.right - inset, y: box.top + box.height / 2 };
          const hit = point === null ? null : document.elementFromPoint(point.x, point.y);
          const owns = element !== null && element.isConnected && room > 1 && hit !== null && element.contains(hit);
          const still = element !== null && previous !== null && previous.element === element && Math.abs(box.left - previous.box.left) < 0.5 && Math.abs(box.top - previous.box.top) < 0.5 && Math.abs(box.width - previous.box.width) < 0.5 && Math.abs(box.height - previous.box.height) < 0.5;
          const carried = element !== null && document.getAnimations().some((animation) => animation.playState === 'running' && animation.effect?.target?.contains(element));
          if (owns && previous?.owns && still && !carried) {
            element.dataset.gateDragged = String(started);
            resolve({ posed: true, token: String(started), room, box: { x: box.left, y: box.top, width: box.width, height: box.height } });
            return;
          }
          if (performance.now() - started > limit) {
            resolve({ posed: false, seen: element === null ? 'aucune piste' : { connected: element.isConnected, carried, room: Math.round(room), box: box && [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)], occupant: hit === null ? 'rien' : `${hit.tagName}${hit.className === '' ? '' : `.${String(hit.className).slice(0, 48)}`}` } });
            return;
          }
          previous = { element, box, owns };
          requestAnimationFrame(read);
        };
        read();
      }),
    [selector, index, edge, POSE_LIMIT],
  );
  if (!posed.posed) throw new Error(`la piste \`${selector}\`#${index} ne s'est jamais posée en ${POSE_LIMIT} ms — ${JSON.stringify(posed.seen)}`);
  return posed;
};

/**
 * Glisse chaque piste qui déborde, de droite à gauche, et rend son `scrollLeft` avant/après.
 *
 * Le glissé ne dépasse pas ce que la piste peut défiler (#8619) : un doigt qui
 * tire au-delà du bout lance l'élasticité de Chromium sur macOS, et la fin de
 * cette animation TERMINE le défilement alors en cours — celui de la piste
 * suivante, glissée une seconde plus tard (mesuré : `ClearCurrentlyScrollingNode`
 * en plein glissé, 7 glissés sur 10 perdus après la rangée de 54 px tirée de
 * 296 px, 0 sur 10 sans elle). Chaque invariant ne dépend ainsi que de sa piste.
 *
 * La lecture se fait sur le nœud glissé (#25697) : remplacé en route, il est
 * dit (`replaced`) au lieu d'être lu sur son successeur.
 */
const EDGE = 12;
const readDragged = (page, selector, token, floor = 4) =>
  page.evaluate(
    ([target, mark, past, limit]) =>
      new Promise((resolve) => {
        const element = document.querySelector(`[data-gate-dragged="${mark}"]`);
        if (element === null || !element.isConnected) {
          resolve({ replaced: true, now: document.querySelectorAll(target).length });
          return;
        }
        const started = performance.now();
        const read = () => (element.scrollLeft > past || performance.now() - started > limit ? resolve({ moved: Math.round(element.scrollLeft) }) : requestAnimationFrame(read));
        read();
      }),
    [selector, token, floor, FACT_CEILING_MS],
  );
const dragEach = async (page, cdp, selector) => {
  const count = await page.locator(selector).count();
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const { token, room, box } = await poseTrack(page, selector, index, EDGE);
    await page.evaluate(([target, at]) => void (document.querySelectorAll(target)[at].scrollLeft = 0), [selector, index]);
    const y = box.y + box.height / 2;
    const start = box.x + box.width - EDGE;
    const span = Math.min(box.width - 2 * EDGE, room * 0.8);
    await drag(cdp, { x: start, y }, { x: start - span, y });
    const read = await readDragged(page, selector, token);
    results.push({ index, room: Math.round(room), moved: read.replaced ? null : read.moved, ...(read.replaced ? { replaced: true } : {}) });
  }
  return results;
};

/**
 * UN GLISSÉ QUE L'ARRIVÉE D'UN CHUNK TRAVERSE (#25708) : le doigt se pose sur
 * la première `selector`, parcourt la moitié du chemin, puis `meanwhile`
 * s'exécute le doigt POSÉ (libérer un chunk retenu et attendre qu'il ait
 * habillé la page) ; le doigt finit son chemin et se lève. Rend le défilement
 * lu sur le nœud glissé au milieu (`atArrival`) et à la fin (`moved`), ou
 * `replaced` si la page a remplacé la piste sous le doigt.
 */
const dragThrough = async (page, cdp, selector, meanwhile, steps = 14) => {
  const { token, room, box } = await poseTrack(page, selector, 0, EDGE);
  const rested = await page.evaluate(
    (target) =>
      new Promise((resolve) => {
        const element = document.querySelector(target);
        const started = performance.now();
        let still = 0;
        const read = () => {
          element.scrollLeft = 0;
          still = element.scrollLeft === 0 ? still + 1 : 0;
          if (still >= 3 || performance.now() - started > 2000) resolve(still >= 3);
          else requestAnimationFrame(read);
        };
        read();
      }),
    selector,
  );
  if (!rested) throw new Error(`\`${selector}\` ne se pose pas au début de sa piste`);
  const y = box.y + box.height / 2;
  const start = box.x + box.width - EDGE;
  const span = Math.min(box.width - 2 * EDGE, room * 0.8);
  const at = (step) => ({ x: start - (span * step) / steps, y });
  await touch(cdp, 'touchStart', [at(0)]);
  for (let step = 1; step <= steps / 2; step += 1) await touch(cdp, 'touchMove', [at(step)]);
  const arrived = await meanwhile();
  const middle = await page.evaluate((mark) => {
    const element = document.querySelector(`[data-gate-dragged="${mark}"]`);
    return element === null || !element.isConnected ? null : Math.round(element.scrollLeft);
  }, token);
  for (let step = steps / 2 + 1; step <= steps; step += 1) await touch(cdp, 'touchMove', [at(step)]);
  await touch(cdp, 'touchEnd', []);
  const read = await readDragged(page, selector, token, (middle ?? 0) + 4);
  return { room: Math.round(room), arrived, atArrival: middle, moved: read.replaced ? null : read.moved, ...(read.replaced ? { replaced: true } : {}) };
};

/* L'atelier des cadres, chunk chargé par `import()` à l'ouverture du Montage (`call-screen-relay.ts`) — reconnu par son nom,
   lu dans le manifeste de construction : l'URL n'en porte que l'empreinte (#25747). */
const FRAME_STUDIO_NAME = /\/assets\/frame-studio-[^/]*\.js(\?|$)/;
const manifest = readChunkManifest(DIST);
const FRAME_STUDIO_CHUNK = (url) => FRAME_STUDIO_NAME.test(manifest.designateUrl(String(url)));

const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const scheme of ['light', 'dark']) {
    const label = scheme === 'light' ? 'clair' : 'sombre';
    const slug = scheme;
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    try {
      // ------------------------------------------------ 1. les actions de l'appel
      check(await startConnectedCall(page), `${label} : l'appel se connecte`);
      await until(page, () => window.__meeshyFixtureCallPeer?.callId() != null);
      check(await tapStage(page, false), `${label} : #17945 — en duo audio, un toucher sur le fond range les commandes`);
      const audioStowed = await fadedAll(page, ['[data-call-header]']);
      check(audioStowed.done && (await visibility(page, ['[data-call-incoming-portrait]']))[0][1] === 'visible', `${label} : #17945 — l'en-tête s'efface, l'avatar reste (${JSON.stringify(audioStowed.seen)})`);
      check(await tapStage(page, true), `${label} : #17945 — un nouveau toucher les rend`);
      await openActions(page);
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) === 'menu', `${label} : le (…) passe l'écran au menu`);
      const rails = await railsOf(page);
      const mineRail = rails.find((rail) => rail.family === 'mine');
      const callRail = rails.find((rail) => rail.family === 'call');
      check(rails.length === 2 && mineRail !== undefined && callRail !== undefined && rails.every((rail) => rail.label.length > 0), `${label} : à deux, le (…) sort DEUX rails titrés, « ${rails.map((rail) => rail.label).join(' » et « ')} »`);
      check(mineRail?.onStart === true && callRail?.onEnd === true, `${label} : « mon image » à gauche, « l'appel » à droite (${JSON.stringify(rails.map((rail) => [rail.family, rail.box.left, rail.box.right]))})`);
      check(rails.every((rail) => rail.role === 'toolbar' && rail.orientation === 'vertical' && rail.overflowY === 'auto' && rail.middle && rail.onScreen && rail.edge >= 8), `${label} : chaque rail est une colonne verticale qui défile si l'écran est court, au milieu, hors des bords (${JSON.stringify(rails.map((rail) => [rail.role, rail.orientation, rail.overflowY, rail.middle, rail.edge]))})`);
      check((await page.$('[data-call-control-pill="pill"]')) !== null && (await page.$('[data-call-control-pill="grown"]')) === null && (await page.$('[data-call-row]')) === null, `${label} : la pilule ne grandit pas, aucune rangée dedans`);
      check(JSON.stringify(callRail?.keys.filter((key) => key !== 'pip')) === JSON.stringify(['captions', 'record', 'invite', 'react']), `${label} : « l'appel » : Sous-titres, Enregistrer, Ajouter, Réagir — le Journal vit au pied des sous-titres, #19670 (${callRail?.keys.join(' · ')})`);
      check(mineRail !== undefined && mineRail.keys.includes('camera') && mineRail.keys.every((key) => ['camera', 'screen'].includes(key)), `${label} : caméra éteinte, « mon image » : Caméra et Écran seuls (${mineRail?.keys.join(' · ')})`);
      check((await page.$('[data-call-control="capture"]')) === null, `${label} : en audio, pas de « Capturer »`);
      check(rails.every((rail) => rail.sizes.length > 0 && rail.sizes.every((size) => size >= TAP_FLOOR) && rail.disc && !rail.blur), `${label} : boutons de ${TAP_FLOOR}, chacun son disque de verre et pas de flou à lui (#17345)`);
      {
        const nested = await nestedGlass(page);
        check(nested.length === 0, `${label} : aucun verre posé dans un verre, rails ouverts${nested.length === 0 ? '' : ` — ${nested.join(' | ')}`}`);
      }
      await capture(page, `controles-actions-${slug}`);

      // ------------------------------------------------ 2. réagir
      await page.click('[data-call-control="react"]');
      check(await appears(page, '[data-call-react-panel]'), `${label} : « Réagir » ouvre la palette`);
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) === 'panel', `${label} : l'écran passe au panneau`);
      check(await replacesRows(page, '[data-call-react-panel]'), `${label} : la palette REMPLACE les rangées, dans le cadre de la pilule`);
      await panelFrame(page, label);
      check((await page.$eval('[data-call-react-panel] [data-call-row-scroll]', (row) => getComputedStyle(row).overflowX)) === 'auto', `${label} : ses réactions défilent à l'horizontale`);
      const emojis = await sizes(page, '[data-call-react]');
      check(emojis.length === 8 && emojis.every((button) => button.w >= TAP_FLOOR && button.h >= TAP_FLOOR), `${label} : huit réactions de ${TAP_FLOOR} au moins (${emojis.length})`);
      {
        const nested = await nestedGlass(page);
        check(nested.length === 0, `${label} : aucun verre posé dans un verre, palette ouverte${nested.length === 0 ? '' : ` — ${nested.join(' | ')}`}`);
      }
      await page.click('[data-call-react="🎉"]');
      check(await appears(page, '[data-call-reaction="🎉"]'), `${label} : ma réaction monte aussitôt`);
      check(await until(page, () => (window.__meeshyFixtureCallPeer?.controls ?? []).some((control) => control.event === 'call:reaction' && control.payload?.emoji === '🎉')), `${label} : 🎉 part sur le fil (call:reaction)`);
      await page.evaluate(() => window.__meeshyFixtureCallPeer?.react('❤️'));
      check(await appears(page, '[data-call-reaction="❤️"]'), `${label} : la réaction du pair monte`);
      check((await page.textContent('[data-call-reaction="❤️"]'))?.includes(PEER_NAME) === true, `${label} : sous le nom de qui l'a envoyée`);
      check((await page.textContent('[data-call-reactions] [role="status"]')) === `${PEER_NAME} a réagi ❤️`, `${label} : et se dit au lecteur d'écran`);
      await until(page, () => (document.querySelector('[data-call-reaction="❤️"]')?.getAnimations()[0]?.currentTime ?? 0) >= 400);
      await capture(page, `controles-reaction-${slug}`);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.evaluate(() => window.__meeshyFixtureCallPeer?.react('👏'));
      await appears(page, '[data-call-reaction="👏"]');
      const animation = await page.$eval('[data-call-reaction="👏"]', (element) => `${getComputedStyle(element).animationName} ${getComputedStyle(element).animationDuration}`);
      check(animation === 'call-reaction-fade 2.5s', `${label} : sous prefers-reduced-motion, elle s'efface sur place, le temps de sa vie — la règle générale ne la ramène plus à 0,01 ms (loi 17.10, ${animation})`);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      check(await gone(page, '[data-call-reaction="🎉"]', 4000), `${label} : elle s'efface en 2,5 s`);
      await page.click('[data-panel-back]');
      check(await gone(page, '[data-call-react-panel]'), `${label} : ‹ ferme la palette`);
      check(await appears(page, '[data-call-rails="shown"] [data-call-rail="call"]'), `${label} : ‹ rend les rails`);
      check(await until(page, () => document.activeElement?.getAttribute('data-call-control') === 'react'), `${label} : le focus revient à « Réagir »`);
      await page.click('[data-call-control="react"]');
      await appears(page, '[data-call-react-panel]');
      await page.focus('[data-call-react="👍"]');
      await page.keyboard.press('Escape');
      check(await gone(page, '[data-call-react-panel]'), `${label} : Échap ferme la palette`);
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) === 'idle', `${label} : Échap ferme TOUT — l'écran revient au repos`);
      check(await gone(page, '[data-call-rails]'), `${label} : et les rails, partis, ne sont plus dans l'écran`);
      check(await until(page, () => document.activeElement?.hasAttribute('data-call-more') === true), `${label} : le focus revient au (…)`);
      check((await page.$('[data-call-screen="connected"]')) !== null, `${label} : sans réduire l'appel`);

      // ------------------------------------------------ 3. enregistrer
      await openActions(page);
      await page.click('[data-call-record]');
      check(await appears(page, '[data-call-record-choice]'), `${label} : « Enregistrer » ouvre « Enregistrer l'appel »`);
      check(await replacesRows(page, '[data-call-record-choice]'), `${label} : à la place des rangées, dans le cadre de la pilule`);
      const kinds = await page.$$eval('[data-call-record-kind]', (buttons) => buttons.map((button) => [button.getAttribute('data-call-record-kind'), button.hasAttribute('disabled')]));
      check(JSON.stringify(kinds) === JSON.stringify([['audio', false], ['video', false]]), `${label} : deux puces larges Audio | Vidéo (${JSON.stringify(kinds)})`);
      await capture(page, `controles-enregistrement-${slug}`);
      await page.keyboard.press('Escape');
      check(await gone(page, '[data-call-record-choice]'), `${label} : Échap ferme le choix`);
      check((await page.$('[data-call-screen="connected"]')) !== null, `${label} : Échap ferme le choix sans réduire l'appel`);

      // ------------------------------------------------ 4. ajouter
      await openActions(page);
      await page.click('[data-call-control="invite"]');
      check(await appears(page, '[data-call-people-sheet]'), `${label} : « Ajouter » ouvre la liste des participants`);
      check(
        await until(page, () => {
          const sheet = document.querySelector('[data-call-people-sheet]');
          return sheet !== null && sheet.closest('[data-call-control-pill]') === null && sheet.closest('[role="dialog"][data-call-people-host]') !== null && document.querySelector('[data-call-row], [data-call-rail]') !== null;
        }),
        `${label} : G3.5 — « Ajouter » s'ouvre en FEUILLE, hors de la pilule, et les rangées restent dessous`,
      );
      check(await appears(page, `[data-call-person="${PEER_ID}"]`), `${label} : le pair y est, dans l'appel`);
      check(await appears(page, '[data-call-invitable="u-bruno"]'), `${label} : Bruno, contact accepté, est proposé`);
      check((await page.$(`[data-call-invitable="${PEER_ID}"]`)) === null, `${label} : personne déjà dans l'appel n'est proposé`);
      await page.fill('[data-call-people-search]', 'bru');
      check((await page.$$('[data-call-invitable]')).length === 1, `${label} : la recherche filtre`);
      await capture(page, `controles-ajouter-${slug}`);
      await page.click('[data-call-invite="u-bruno"]');
      check(await appears(page, '[data-call-person="u-bruno"][data-call-person-ringing]'), `${label} : Bruno sonne aussitôt`);
      check(await until(page, () => (window.__meeshyFixtureCallPeer?.controls ?? []).some((control) => control.event === 'call:invite-participant' && control.payload?.userId === 'u-bruno')), `${label} : l'invitation part (call:invite-participant)`);
      await page.keyboard.press('Escape');
      check(await gone(page, '[data-call-people-sheet]'), `${label} : Échap ferme la liste`);
      check(await appears(page, '[data-call-tile="u-bruno"][data-call-ringing]'), `${label} : l'appel passe en grille, Bruno y sonne`);

      // ------------------------------------------------ 5. modérer
      check(await appears(page, `[data-call-moderate="${PEER_ID}"]`), `${label} : la tuile du pair porte le menu de modération`);
      check((await page.$('[data-call-moderate="u-bruno"]')) === null, `${label} : une invitée qui sonne n'a pas de menu`);
      const trigger = (await sizes(page, `[data-call-moderate="${PEER_ID}"]`))[0];
      check(trigger !== undefined && trigger.w >= TAP_FLOOR && trigger.h >= TAP_FLOOR, `${label} : le menu s'ouvre d'un bouton de ${TAP_FLOOR}`);
      await page.click(`[data-call-moderate="${PEER_ID}"]`);
      check(await appears(page, '[data-call-moderation-menu]'), `${label} : le menu s'ouvre`);
      await capture(page, `controles-moderation-${slug}`);
      await page.click(`[data-call-mute="${PEER_ID}"]`);
      check(await until(page, (id) => (window.__meeshyFixtureCallPeer?.controls ?? []).some((control) => control.event === 'call:mute-participant' && control.payload?.targetUserId === id), PEER_ID), `${label} : « Couper le micro » part (call:mute-participant)`);
      await page.click(`[data-call-moderate="${PEER_ID}"]`);
      check((await page.textContent('[data-call-moderation-menu]'))?.includes('Micro coupé') === true, `${label} : son micro se dit coupé`);
      await page.click(`[data-call-remove="${PEER_ID}"]`);
      check(await appears(page, '[role="alertdialog"]'), `${label} : « Retirer de l'appel » demande confirmation`);
      await capture(page, `controles-retirer-${slug}`);
      await page.click('[data-call-remove-cancel]');
      check(await gone(page, '[role="alertdialog"]'), `${label} : Annuler ferme la confirmation`);
      check((await page.$(`[data-call-tile="${PEER_ID}"]`)) !== null, `${label} : et ne retire personne`);

      // ------------------------------------------------ 6. le pair coupe mon micro
      if ((await page.getAttribute('[data-call-more]', 'aria-expanded')) === 'true') await page.click('[data-call-more]');
      await appears(page, '[data-call-control-pill="pill"]');
      const restGrid = await gridClearOfPill(page);
      check(restGrid.pill === 'pill' && restGrid.clear, `${label} : #17949 — au repos, la grille s'arrête au-dessus de la pilule, les plaques du bas visibles (${JSON.stringify(restGrid)})`);
      await openActions(page);
      await appears(page, '[data-call-control-pill="grown"] [data-call-row]');
      const grownGrid = await gridClearOfPill(page);
      check(grownGrid.pill === 'grown' && grownGrid.clear && grownGrid.pillTop < restGrid.pillTop, `${label} : #17949 — la pilule agrandie, la grille se resserre au-dessus d'elle (${JSON.stringify(grownGrid)})`);
      const groupRows = await rowsOf(page);
      check(JSON.stringify(groupRows.map((row) => row.side)) === JSON.stringify(['mine', 'call']) && groupRows.every((row) => row.title.length > 0 && row.role === 'toolbar' && row.overflowX === 'auto' && row.wrap === 'nowrap' && row.oneLine && row.above && row.inside), `${label} : à plusieurs, deux rangées titrées DANS la pilule, qui défilent sur une ligne (${JSON.stringify(groupRows.map((row) => [row.side, row.title]))})`);
      check(groupRows.every((row) => row.fade === 2), `${label} : chaque rangée s'efface en fondu à ses deux bords (#17700)`);
      check((await page.$('[data-call-control-pill="grown"]')) !== null && (await page.$('[data-call-rail]')) === null, `${label} : la pilule grandit et aucun rail ne sort`);
      check((await page.$('[data-call-screen] button[aria-label="Couper le micro"]')) !== null, `${label} : mon micro est ouvert`);
      await page.evaluate(() => window.__meeshyFixtureCallPeer?.muteMe());
      check(await appears(page, '[data-call-screen] button[aria-label="Réactiver le micro"]'), `${label} : le pair coupe mon micro`);
      check((await page.textContent('[data-call-control-pill] [data-call-plaque="controls.notice"] [data-call-plaque-words]').catch(() => null)) === `${PEER_NAME} a coupé votre micro`, `${label} : « ${PEER_NAME} a coupé votre micro »`);
      await page.click('[data-call-screen] button[aria-label="Réactiver le micro"]');
      check(await appears(page, '[data-call-screen] button[aria-label="Couper le micro"]'), `${label} : je peux le rouvrir`);

      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }

  // ------------------------------------------------ 8. en vidéo : la vignette, le toucher, mon image en plein écran
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER_AND_ZOOM);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      check(await startVideo(page), 'vidéo : l’appel se connecte, la caméra s’allume, ma vignette apparaît');
      check((await page.getAttribute('[data-call-corner]', 'data-call-self-tile')) === '2', 'vidéo : ma vignette est à ×2 par défaut');
      const corner = await page.locator('[data-call-corner]').boundingBox();
      check(corner !== null && Math.round(corner.width) === 112 && Math.round(corner.height) === 160, `vidéo : ×2 mesure 112 × 160 (${corner && [Math.round(corner.width), Math.round(corner.height)]})`);
      check((await page.$('[data-call-zoom]')) === null, 'vidéo : aucune capsule de zoom sur la vignette en coin');
      await auRepos(page);
      const tileControls = await page.$eval('[data-call-corner-frame]', (frame) => {
        const tile = frame.querySelector('[data-call-corner]')?.getBoundingClientRect();
        const corner = frame.querySelector('[data-call-corner]');
        const buttons = [...frame.querySelectorAll('button')].filter((button) => button !== corner);
        return {
          rows: frame.querySelectorAll('[data-call-self-row], [data-call-self-controls]').length,
          actions: buttons.map((button) => button.getAttribute('data-call-self-control') ?? button.getAttribute('aria-label')),
          zoom: buttons
            .filter((button) => button.getAttribute('data-call-self-control') === 'zoom')
            .map((button) => {
              const box = button.getBoundingClientRect();
              return { size: Math.round(Math.min(box.width, box.height)), inside: tile !== undefined && box.left >= tile.left && box.right <= tile.right && box.top >= tile.top && box.bottom <= tile.bottom };
            }),
        };
      });
      check(tileControls.rows === 0 && tileControls.actions.every((action) => action === 'zoom'), `vignette : aucune commande autour de ma vignette — seul le cran du zoom (#17327) (${JSON.stringify(tileControls)})`);
      check(tileControls.zoom.length === 1 && tileControls.zoom[0].inside && tileControls.zoom[0].size >= TAP_FLOOR, `vignette : le cran du zoom (#8441) se pose dans son coin, ${TAP_FLOOR} px (${JSON.stringify(tileControls.zoom)})`);
      const videoRails = await railsOf(page);
      const videoMine = videoRails.find((rail) => rail.family === 'mine');
      const videoCall = videoRails.find((rail) => rail.family === 'call');
      check(videoMine?.onStart === true && videoCall?.onEnd === true, `vidéo : « mon image » à gauche, « l'appel » à droite (${JSON.stringify(videoRails.map((rail) => [rail.family, rail.box.left, rail.box.right]))})`);
      check(JSON.stringify(videoMine?.keys.filter((key) => !['flip', 'camera-picker'].includes(key))) === JSON.stringify(['camera', 'effects', 'screen']) && (videoMine.keys[1] === 'flip' || videoMine.keys[1] === 'camera-picker' || !videoMine.keys.some((key) => ['flip', 'camera-picker'].includes(key))), `vidéo : « mon image » : Caméra · (Retourner) · Effets · Écran (${videoMine?.keys.join(' · ')})`);
      check(JSON.stringify(videoCall?.keys.filter((key) => key !== 'pip')) === JSON.stringify(['captions', 'record', 'invite', 'react', 'capture']), `vidéo : « l'appel » : Sous-titres, Enregistrer, Ajouter, Réagir, Capture (${videoCall?.keys.join(' · ')})`);
      check(videoRails.every((rail) => rail.sizes.every((size) => size >= TAP_FLOOR) && rail.onScreen), `vidéo : ${TAP_FLOOR} px chacun, à l'écran (${JSON.stringify(videoRails.map((rail) => [rail.family, rail.sizes, rail.box]))})`);
      check((await page.$('[data-call-row="mine"]')) === null && (await page.locator('[data-call-control="camera"]').count()) === 1, 'vignette : le (…) ne double pas les commandes de ma caméra');
      await capture(page, 'controles-rails-video-dark');

      check(await tapStage(page, false), 'vidéo : un toucher sur la scène range les commandes, menu ouvert');
      check(await gone(page, '[data-call-rails]'), 'vidéo : les rails glissent hors de l’écran avec le reste');
      check(await tapStage(page, true), 'vidéo : un second toucher rend tout');
      await openActions(page);

      await page.click('[data-call-control="react"]');
      await appears(page, '[data-call-react-panel]');
      check(!(await appears(page, '[data-call-chrome="hidden"]', HIDING_WATCH_MS)), 'vidéo : rien ne s’efface tout seul, pas même un panneau ouvert (#8988)');
      await page.click('[data-panel-close]');
      check(await gone(page, '[data-call-react-panel]'), 'vidéo : ✕ ferme le panneau');

      await focusSettled(page, '[data-call-more]');
      check(await tapStage(page, false), 'vidéo : un toucher sur la scène efface les commandes');
      const faded = await fadedAll(page, ['[data-call-header]', '[data-call-controls]', '[data-call-self-zoom]']);
      check(faded.done, `vidéo : l’en-tête, la pilule et le cran du zoom de ma vignette s’effacent (${JSON.stringify(faded.seen)})`);
      await capture(page, 'controles-toucher-efface-dark');
      check(await tapStage(page, true), 'vidéo : un second toucher rend tout');
      check(await tapStage(page, false), 'vidéo : un clic sur la scène les range à nouveau');
      check(await until(page, () => !document.querySelector('[data-call-screen]')?.contains(document.activeElement)), 'vidéo : le clic sur la scène, qui n’est pas focalisable, emporte le focus HORS de l’écran d’appel');
      await page.keyboard.press('Shift');
      check(await appears(page, '[data-call-chrome="shown"]'), 'vidéo : rangées, une touche les rend — même pressée hors de l’écran d’appel (#8988)');

      await page.click('[data-call-corner]');
      check(await appears(page, '[data-call-zoom]'), 'plein écran : toucher ma vignette met mon image en plein écran, la capsule du zoom apparaît sur le bord');
      check((await page.$('[data-call-self-controls], [data-call-self-row]')) === null, 'plein écran : plus aucune rangée de commandes en haut — elles sont dans le rail de « mon image »');
      await capture(page, 'controles-plein-ecran-dark');
      check(await tapStage(page, false), 'plein écran : un toucher efface tout');
      const railFaded = await fadedAll(page, ['[data-call-zoom]', '[data-call-header]']);
      check(railFaded.done, `plein écran : la capsule s’efface avec le reste (${JSON.stringify(railFaded.seen)})`);
      check(
        await until(page, () => document.querySelector('[data-call-self-column]') !== null && getComputedStyle(document.querySelector('[data-call-self-column]')).visibility === 'hidden'),
        'plein écran : la capsule, d’un toucher, ne capte plus le toucher une fois son fondu fini (invisible, #8735)',
      );
      check(await tapStage(page, true), 'plein écran : un second toucher les rend');

      await openActions(page);
      const fullRails = await railsOf(page);
      const fullMine = fullRails.find((rail) => rail.family === 'mine');
      check(fullMine?.onStart === true && fullMine.keys.includes('effects') && fullMine.sizes.every((size) => size >= TAP_FLOOR), `plein écran : le rail de « mon image » porte ses commandes (${fullMine?.keys.join(' · ')})`);
      const clearOfRail = await page.evaluate(() => {
        const rail = document.querySelector('[data-call-rail="mine"]')?.getBoundingClientRect();
        const column = document.querySelector('[data-call-zoom]')?.getBoundingClientRect();
        const apart = rail === undefined || column === undefined || rail.right <= column.left || column.right <= rail.left || rail.bottom <= column.top || column.bottom <= rail.top;
        return { apart, rail: rail?.toJSON(), column: column?.toJSON() };
      });
      check(clearOfRail.apart, `plein écran : la capsule du zoom ne passe pas sous le rail (${JSON.stringify(clearOfRail)})`);
      const second = fullMine?.keys[1];
      await page.focus('[data-call-rail="mine"] [data-call-control="camera"]');
      await page.keyboard.press('ArrowDown');
      check(second !== undefined && (await focused(page, `[data-call-rail="mine"] [data-call-control="${second}"]`)), `plein écran : ↓ passe au bouton suivant du rail (${second})`);

      await page.click('[data-call-rail="mine"] [data-call-control="effects"]');
      check(await appears(page, '[data-call-mode="effects"]'), 'mode : « Effets » du rail entre dans le mode Effets');
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) === 'mode', 'mode : l’écran passe au mode');
      // L'en-tête et la pilule repartent par leur bord (C1.12) : ils quittent le DOM à la fin de leur mouvement.
      await until(page, () => ['[data-call-header]', '[data-call-control-pill]', '[data-call-rails]', '[data-call-zoom]'].every((selector) => document.querySelector(selector) === null));
      const modeChrome = await page.evaluate(() => ['[data-call-header]', '[data-call-control-pill]', '[data-call-rails]', '[data-call-zoom]'].filter((selector) => document.querySelector(selector) !== null));
      check(modeChrome.length === 0, `mode : en-tête, pilule, rails et zoom partent (${JSON.stringify(modeChrome)})`);
      const carousel = await page.$eval('[data-call-mode-carousel]', (element) => {
        const box = element.getBoundingClientRect();
        return { center: box.left + box.width / 2, bottom: box.bottom };
      });
      check(Math.abs(carousel.center - 195) <= 2 && carousel.bottom > 844 * 0.6, `mode : le carrousel se centre en bas (${Math.round(carousel.center)}, ${Math.round(carousel.bottom)})`);
      check(!(await appears(page, '[data-call-chrome="hidden"]', HIDING_WATCH_MS)), 'mode : rien ne s’efface tout seul pendant qu’on choisit');
      await page.click('[data-call-mode-quit]');
      check(await gone(page, '[data-call-mode]'), 'mode : ✕ en sort');
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) === 'idle' && (await page.$('[data-call-control-pill]')) !== null, 'mode : l’écran revient au repos, la pilule revient');
      check(await until(page, () => document.activeElement?.hasAttribute('data-call-more') === true), 'mode : le focus revient au (…)');

      await openActions(page);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`vidéo : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `vidéo : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }

  // ------------------------------------------------ 9. au doigt : glisser les rangées, pincer la vignette
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    /* L'atelier des cadres est RETENU jusqu'au milieu d'un glissé du Montage (#25708). */
    const studio = { released: false, held: [] };
    await page.route(FRAME_STUDIO_CHUNK, (route) => (studio.released ? route.continue() : void studio.held.push(route)));
    const releaseStudio = async () => {
      studio.released = true;
      await Promise.all(studio.held.splice(0).map((route) => route.continue()));
    };
    try {
      check(await startVideo(page), 'doigt : l’appel vidéo se connecte à 320 × 568');
      check(!(await appears(page, '[data-call-chrome="hidden"]', HIDING_WATCH_MS)), 'doigt : sans geste, rien ne s’efface — les commandes restent (#8988)');
      await page.tap('[data-call-more]');
      check(await until(page, () => document.querySelector('[data-call-screen]')?.getAttribute('data-call-layer') === 'idle'), 'doigt : (…) replie les actions');
      const more = await page.locator('[data-call-more]').boundingBox();
      const { width: narrow, height: tall } = page.viewportSize();
      await page.touchscreen.tap(narrow * 0.3, tall * 0.45);
      check(await appears(page, '[data-call-chrome="hidden"]'), 'doigt : un toucher sur la scène range les commandes (#8988)');
      check(await until(page, () => getComputedStyle(document.querySelector('[data-call-controls]')).visibility === 'hidden'), 'doigt : rangées, les commandes ne captent plus le doigt une fois leur fondu fini (#8735)');
      await page.touchscreen.tap(more.x + more.width / 2, more.y + more.height / 2);
      const layerAfter = await page.getAttribute('[data-call-screen]', 'data-call-layer');
      check((await appears(page, '[data-call-chrome="shown"]')) && layerAfter === 'idle', `doigt : le toucher suivant les rend — même posé là où était (…), qui, rangé, n’agit pas (#8988 — ${layerAfter})`);
      await openActions(page);
      const portrait = await railsOf(page);
      check(portrait.length === 2 && portrait.every((rail) => rail.onScreen && rail.sizes.every((size) => size >= TAP_FLOOR)) && portrait.find((rail) => rail.family === 'mine')?.onStart === true && portrait.find((rail) => rail.family === 'call')?.onEnd === true, `doigt : à 320 × 568, deux rails à l’écran, un par bord, ${TAP_FLOOR} px chacun (${JSON.stringify(portrait.map((rail) => [rail.family, rail.box]))})`);
      await page.setViewportSize({ width: 568, height: 320 });
      check(portrait.every((rail) => rail.clearOfTile), `doigt : à 320 × 568, aucun rail ne recouvre ma vignette (P2, #17429 — ${JSON.stringify(portrait.map((rail) => [rail.family, rail.box]))})`);
      await page.setViewportSize({ width: 568, height: 320 });
      check(await until(page, () => document.querySelector('[data-call-rails="shown"]') !== null && [...document.querySelectorAll('[data-call-rail-scroll]')].some((rail) => rail.scrollHeight - rail.clientHeight > 1)), 'doigt : en paysage (568 × 320), un rail déborde et défile sur place');
      /* Ma vignette rejoint son coin de paysage en glissant (`useFlip`, une animation Web) : on la mesure posée. */
      await until(page, () => (document.querySelector('[data-call-corner-frame]')?.getAnimations().length ?? 0) === 0);
      /* Le glissé ne démarre qu'à l'image suivant le changement de taille : « aucune animation » peut être lu AVANT qu'elle parte. On attend donc aussi que le coin ne bouge plus pendant douze images de suite. */
      await until(page, () => new Promise((resolve) => {
        const corner = document.querySelector('[data-call-corner-frame]');
        const key = () => { const box = corner?.getBoundingClientRect(); return box ? [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10)).join(',') : ''; };
        let last = key();
        let still = 0;
        const started = performance.now();
        const step = () => {
          const now = key();
          still = now === last && (corner?.getAnimations().length ?? 0) === 0 ? still + 1 : 0;
          last = now;
          if (still >= 12 || performance.now() - started > 4000) resolve(true);
          else requestAnimationFrame(step);
        };
        step();
      }), undefined, 6000);
      const landscape = await railsOf(page);
      check(landscape.length === 2 && landscape.every((rail) => rail.clearOfTile && rail.fade), `doigt : en paysage, aucun rail ne recouvre ma vignette, et ce qui y défile s’estompe à ses deux bords (${JSON.stringify(landscape.map((rail) => [rail.family, rail.clearOfTile, rail.fade, rail.box, rail.tile]))})`);
      const slid = await page.evaluate(() => [...document.querySelectorAll('[data-call-rail]')].map((rail) => ({ family: rail.getAttribute('data-call-rail'), room: Math.round((rail.querySelector('[data-call-rail-scroll]')?.scrollHeight ?? 0) - (rail.querySelector('[data-call-rail-scroll]')?.clientHeight ?? 0)), box: rail.getBoundingClientRect().toJSON() })).filter((rail) => rail.room > 1));
      const sliding = [];
      for (const rail of slid) {
        const track = page.locator(`[data-call-rail="${rail.family}"] [data-call-rail-scroll]`);
        await track.evaluate((element) => void (element.scrollTop = 0));
        const x = rail.box.x + rail.box.width / 2;
        /* Au moins le seuil d'un glissé : sous lui, Chromium lit un toucher, qui range les commandes (#19670 : le rail « l'appel », sans Journal, ne déborde plus que de quelques pixels). */
        const span = Math.min(rail.box.height - 24, Math.max(rail.room * 0.8, 24));
        const start = rail.box.y + rail.box.height - 12;
        await drag(cdp, { x, y: start }, { x, y: start - span });
        const moved = await track
          .evaluate((element, limit) => new Promise((resolve) => {
            const started = performance.now();
            const read = () => (element.scrollTop > 4 || performance.now() - started > limit ? resolve(Math.round(element.scrollTop)) : requestAnimationFrame(read));
            read();
          }), FACT_CEILING_MS)
          .catch(() => 0);
        sliding.push({ family: rail.family, room: rail.room, moved });
      }
      check(sliding.length >= 1 && sliding.every((rail) => rail.moved > 4), `doigt : un glissé fait défiler chaque rail qui déborde (${JSON.stringify(sliding)})`);
      await page.setViewportSize({ width: 320, height: 568 });
      check(await until(page, () => document.querySelector('[data-call-rails="shown"]') !== null), 'doigt : de retour en portrait, les rails sont là');
      check((await page.getAttribute('[data-call-screen]', 'data-call-chrome')) === 'shown', 'doigt : faire défiler un rail ne les range pas (#8736)');
      await capture(page, 'controles-doigt-rangees-dark-320x568');

      await page.click('[data-call-control="effects"]');
      check(await appears(page, '[data-call-mode="effects"]'), 'doigt : le mode Effets s’ouvre');
      const effects = await dragEach(page, cdp, '[data-call-mode-carousel] [data-call-row-scroll]');
      check(effects.length === 1 && effects[0].moved !== null && effects[0].moved > 4, `doigt : un glissé fait défiler le carrousel des effets (${JSON.stringify(effects)})`);
      await page.click('[data-call-mode-quit]');
      await gone(page, '[data-call-mode]');

      await openActions(page);
      await page.click('[data-call-control="capture"]');
      check(await appears(page, '[data-call-mode="montage"]'), 'doigt : le mode Montage s’ouvre');
      const moods = () => page.evaluate(() => document.querySelectorAll('[data-call-mode="montage"] [data-call-frame-mood]').length);
      check((await moods()) <= 1, `doigt : l'atelier des cadres retenu, le Montage s'ouvre sur les seuls classiques (${await moods()} puce)`);
      const through = await dragThrough(page, cdp, '[data-call-mode-carousel] [data-call-row-scroll]', async () => {
        await releaseStudio();
        return until(page, () => document.querySelectorAll('[data-call-mode="montage"] [data-call-frame-mood]').length > 1);
      });
      check(through.atArrival !== null && through.atArrival > 4, `doigt : un glissé fait défiler le carrousel des montages avant l'arrivée de l'atelier des cadres (${JSON.stringify(through)})`);
      check(through.arrived && !through.replaced && through.atArrival !== null && through.moved !== null && through.moved > through.atArrival + 4, `doigt : l'atelier des cadres arrive pendant un glissé — le même carrousel reste sous le doigt et continue de défiler (#25708 — ${JSON.stringify(through)})`);
      const montage = await dragEach(page, cdp, '[data-call-mode-carousel] [data-call-row-scroll]');
      check(montage.length === 1 && montage[0].moved !== null && montage[0].moved > 4, `doigt : l'atelier arrivé, un glissé fait toujours défiler le carrousel des montages (${JSON.stringify(montage)})`);
      await page.click('[data-call-mode-quit]');
      await gone(page, '[data-call-mode]');

      const tile = async () => ({ scale: await page.getAttribute('[data-call-corner]', 'data-call-self-tile'), box: await page.locator('[data-call-corner]').boundingBox() });
      const before = await tile();
      check(before.scale === '2', `pincer : ma vignette part de ×2 (${before.scale})`);
      const centerOf = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await pinch(cdp, centerOf(before.box), 30, 110);
      check(await until(page, () => document.querySelector('[data-call-corner]')?.getAttribute('data-call-self-tile') === '3'), 'pincer : deux doigts qui s’écartent la passent à ×3');
      const grown = await until(page, () => {
        const box = document.querySelector('[data-call-corner]')?.getBoundingClientRect();
        return box !== undefined && Math.round(box.width) === 144 && Math.round(box.height) === 206;
      });
      const bigger = await tile();
      check(grown, `pincer : ×3 tient dans 320 × 568 — 144 × 206 (${bigger.box && [Math.round(bigger.box.width), Math.round(bigger.box.height)]})`);
      check((await page.getAttribute('[data-call-screen]', 'data-call-layer')) !== 'mode' && (await page.getAttribute('[data-call-corner]', 'data-call-self-tile')) !== null, 'pincer : un pincement n’est pas un toucher — mon image reste en coin');
      check((await page.textContent('[data-call-self-tile-status]'))?.length > 0, `pincer : la taille se dit au lecteur d’écran (« ${await page.textContent('[data-call-self-tile-status]')} »)`);
      await capture(page, 'controles-vignette-x3-dark-320x568');
      await page.click('[data-call-corner]');
      await until(page, () => document.querySelector('[data-call-corner]')?.getAttribute('data-call-self-tile') == null);
      await page.click('[data-call-corner]');
      check(await until(page, () => document.querySelector('[data-call-corner]')?.getAttribute('data-call-self-tile') === '3'), 'pincer : la taille est retenue pour l’appel (plein écran puis retour)');
      const again = await tile();
      await pinch(cdp, centerOf(again.box), 140, 30);
      check(await until(page, () => document.querySelector('[data-call-corner]')?.getAttribute('data-call-self-tile') === '1'), 'pincer : deux doigts qui se serrent fort la passent à ×1');

      await openActions(page);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`doigt : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `doigt : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }

  // ------------------------------------------------ 10. appel VOCAL à hauteur compacte : la pilule ENTIÈRE reste dans l'écran (#18488)
  /* À 568 × 320 l'avatar, le nom et la durée poussaient la pilule sous le bord : (…) tombait à 326 px dans 320. La scène audio prend la
     forme compacte de P9b (avatar de 56, de 40 sous 340 px de haut, nom et durée à côté) et la marge sous la pilule se resserre. */
  const pillFit = (page) =>
    page.evaluate((floor) => {
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const pill = document.querySelector('[data-call-control-pill]')?.getBoundingClientRect();
      const buttons = [...document.querySelectorAll('[data-call-control-pill] > div:last-child button')].map((button) => {
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { label: button.getAttribute('aria-label'), size: Math.round(Math.min(box.width, box.height)), inside: box.top >= 0 && box.bottom <= vh && box.left >= 0 && box.right <= vw, touchable: hit !== null && button.contains(hit) };
      });
      const portrait = document.querySelector('[data-call-incoming-portrait]')?.getBoundingClientRect();
      const name = document.querySelector('[data-call-audio-stage] h2')?.getBoundingClientRect();
      const status = document.querySelector('[data-call-audio-stage] [data-call-status]')?.getBoundingClientRect();
      const header = document.querySelector('[data-call-header]')?.getBoundingClientRect();
      return {
        vh,
        stage: document.querySelector('[data-call-audio-stage]')?.getAttribute('data-call-audio-stage') ?? null,
        pillInside: pill !== undefined && pill.top >= 0 && pill.bottom <= vh && pill.left >= 0 && pill.right <= vw,
        pill: pill && { top: Math.round(pill.top), bottom: Math.round(pill.bottom) },
        buttons,
        floor,
        avatar: portrait && Math.round(portrait.height),
        besideAvatar: portrait !== undefined && name !== undefined && name.left >= portrait.right - 1 && name.top < portrait.bottom && name.bottom > portrait.top,
        durationBeside: portrait !== undefined && status !== undefined && status.left >= portrait.right - 1,
        clearOfPill: portrait !== undefined && pill !== undefined && portrait.bottom <= pill.top + 1 && (status === undefined || status.bottom <= pill.top + 1),
        belowHeader: portrait !== undefined && header !== undefined && portrait.top >= header.bottom - 1,
      };
    }, TAP_FLOOR);
  /* L'avatar glisse vers sa nouvelle place (morphisme, loi 17) : on le mesure posé. Une pulsation sans fin ne se termine jamais, elle n'est pas attendue. */
  const stageSettled = (page) => until(page, () => document.querySelector('[data-call-audio-stage]') !== null && document.getAnimations().every((animation) => animation instanceof CSSTransition || animation.playState !== 'running' || animation.effect?.getComputedTiming().endTime === Infinity));
  const fits = (fit) => fit.pillInside && fit.buttons.length === 4 && fit.buttons.every((button) => button.inside && button.touchable && button.size >= TAP_FLOOR);
  for (const [width, height, avatar] of [
    [568, 320, 64],
    [480, 300, 64],
    [640, 260, 64],
    [568, 400, 80],
  ]) {
    const label = `vocal ${width} × ${height}`;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme: 'dark', locale: 'fr-FR', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      check(await startConnectedCall(page), `${label} : l'appel se connecte`);
      await until(page, () => window.__meeshyFixtureCallPeer?.callId() != null);
      await stageSettled(page);
      const rest = await pillFit(page);
      check(fits(rest), `${label} : la pilule ENTIÈRE est dans l'écran, ses quatre boutons d'au moins ${TAP_FLOOR} touchables (${JSON.stringify([rest.pill, rest.buttons])})`);
      check(rest.stage === 'compact', `${label} : la scène audio prend la forme compacte de P9b (${rest.stage})`);
      check(rest.avatar !== null && rest.avatar <= avatar, `${label} : l'avatar se resserre, ${avatar} au plus avec son anneau (${rest.avatar})`);
      check(rest.besideAvatar && rest.durationBeside, `${label} : le nom et la durée sont à côté de l'avatar (${JSON.stringify([rest.besideAvatar, rest.durationBeside])})`);
      check(rest.clearOfPill && rest.belowHeader, `${label} : ni l'avatar ni la durée ne touchent la pilule ou l'en-tête (${JSON.stringify([rest.clearOfPill, rest.belowHeader])})`);
      await capture(page, `controles-vocal-${width}x${height}`);

      await page.touchscreen.tap(...(await centerOfSelector(page, '[data-call-more]')));
      check(await appears(page, '[data-call-rails="shown"]'), `${label} : un toucher sur (…) ouvre les actions`);
      await railsSettled(page);
      check(fits(await pillFit(page)), `${label} : (…) ouvert, la pilule reste entière dans l'écran`);
      await page.touchscreen.tap(...(await centerOfSelector(page, '[data-call-more]')));
      await until(page, () => document.querySelector('[data-call-screen]')?.getAttribute('data-call-layer') === 'idle');

      if (width === 568 && height === 320) {
        await page.evaluate(() => {
          for (const [id, text] of [['j-1', 'Bonjour'], ['j-2', 'On se voit demain'], ['j-3', 'À tout à l’heure']]) window.__meeshyFixtureCallPeer?.speak?.({ id, text, translatedText: text });
        });
        /* #19670 : le journal n'a de porte qu'au pied des sous-titres — on les allume, puis on touche « Journal ». */
        await openActions(page);
        await page.touchscreen.tap(...(await centerOfSelector(page, '[data-call-rail="call"] [data-call-captions]')));
        await page.touchscreen.tap(...(await centerOfSelector(page, '[data-call-more]')));
        await until(page, () => document.querySelector('[data-call-screen]')?.getAttribute('data-call-layer') === 'idle');
        check(await appears(page, '[data-call-control-pill] [data-call-captions-journal]'), `${label} : les sous-titres allumés portent « Journal » à leur pied`);
        await page.touchscreen.tap(...(await centerOfSelector(page, '[data-call-control-pill] [data-call-captions-journal]')));
        check(await appears(page, '[data-call-control-pill] [data-call-journal-panel]'), `${label} : « Journal » ouvre le journal DANS la pilule`);
        await until(page, () => document.querySelector('[data-call-audio-stage]')?.getAttribute('data-call-audio-stage') === 'compact');
        await stageSettled(page);
        const journal = await pillFit(page);
        check(fits(journal), `${label} : journal ouvert, la pilule ENTIÈRE reste dans l'écran, (…) compris (${JSON.stringify([journal.pill, journal.buttons])})`);
        const list = await page.$eval('[data-call-journal]', (element) => Math.round(element.getBoundingClientRect().height));
        check(list >= 44, `${label} : le journal garde un plancher lisible, une phrase au moins, ${list} px`);
        check(journal.avatar !== null && journal.avatar <= 64 && journal.besideAvatar && journal.clearOfPill, `${label} : l'avatar reste compact au-dessus du journal, sans le toucher (${JSON.stringify([journal.avatar, journal.besideAvatar, journal.clearOfPill])})`);
        /* Sans place pour une phrase, la tête se replie dans le pied : la bascule Traduit · Original et « Journal » (disque blanc, qui le referme) y restent, dans l'écran et touchables. */
        const foot = await page.evaluate((floor) => {
          const reach = (selector) => {
            const element = document.querySelector(selector);
            const box = element?.getBoundingClientRect();
            const hit = box === undefined ? null : document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return { size: box === undefined ? 0 : Math.round(Math.min(box.width, box.height)), inside: box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight, touchable: hit !== null && element !== null && element.contains(hit) };
          };
          const toggle = reach('[data-call-journal-foot] [data-call-journal-toggle]');
          const views = reach('[data-call-journal-foot] [data-call-journal-view] button');
          return { toggle, views, floor, head: document.querySelector('[data-call-journal-panel] h2')?.className ?? null };
        }, TAP_FLOOR);
        check([foot.toggle, foot.views].every((control) => control.inside && control.touchable && control.size >= TAP_FLOOR) && foot.head === 'sr-only', `${label} : la tête se replie dans le pied — bascule et « Journal » dans l'écran, touchables, titre gardé pour le lecteur d'écran (${JSON.stringify(foot)})`);
        await capture(page, `controles-vocal-journal-${width}x${height}`);
        await page.click('[data-call-control-pill] [data-call-journal-toggle]');
        await gone(page, '[data-call-journal-panel]');
      }

      await page.setViewportSize({ width: 390, height: 844 });
      check(await until(page, () => document.querySelector('[data-call-audio-stage]')?.getAttribute('data-call-audio-stage') === 'full'), `${label} : la fenêtre redevenue haute, la scène reprend sa forme pleine`);
      await stageSettled(page);
      const tall = await pillFit(page);
      check(fits(tall) && tall.avatar > 100, `${label} : et l'avatar retrouve sa taille (${tall.avatar})`);
      await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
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
console.log('\n  Pendant un appel, une chose à la fois : les rangées défilent au doigt, un panneau les remplace, un mode libère l’écran ; ma vignette se pince et porte les commandes de ma caméra, qui montent en haut au centre quand mon image remplit l’écran ; on ajoute, on modère, on réagit, on choisit ce qu’on enregistre.\n');
