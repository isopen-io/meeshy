/**
 * LE LECTEUR DE STORY REND SES SCÈNES v3 (#6899) — dans un VRAI navigateur, sur
 * le document PRODUIT (`dist/`). Les témoins unitaires prouvent les lois (image
 * seule, bandes, plateau, son de fond élu) ; ce gate prouve que le lecteur les
 * PEINT, et mesure l'EFFET, jamais la présence d'une balise :
 *
 *  1. `/story/st-scene` (verdict `canvas`) — le texte de l'objet est servi au
 *     Prisme, RANG 2 (`en`), avec `lang` ; la carte est 9:16 (décision #6896)
 *     et CENTRÉE (±1 px) dans le plateau du lecteur (en-tête 72, bas 64,
 *     côtés 8 — `readerCanvasFraming`), aux DEUX tailles ; les bandes sont
 *     habillées.
 *  2. LE PLACEHOLDER EST PEINT AVANT LE SIGNAL « PRÊT » — le moteur (chunk
 *     `scene-player-*`) est RETENU par `page.route` : tant qu'il ne charge pas,
 *     la carte ne peut pas être prête. On lit alors les PIXELS de la carte, à
 *     la peinture (deux `requestAnimationFrame`, jamais `complete` — leçon du
 *     2026-09-12) : ils doivent porter la couleur moyenne du ThumbHash de la
 *     SLIDE (rose ambré), pas celle de la bande (brun, le hash du MÉDIA) ni le noir
 *     du lecteur. Puis on libère le moteur : `data-story-ready` arrive et le
 *     placeholder s'efface.
 *  3. LE SON DE FOND — le bouton dit l'état RÉEL de la piste (refusée par la
 *     politique de lecture automatique ⇒ `aria-pressed="true"`, jouée ⇒
 *     `"false"`), chaque toucher le change, et une fois le son rendu le
 *     `currentTime` AVANCE. L'appui long met en pause la piste ET la barre
 *     (deux lectures égales) et passe la scène en plein bord ; un tap latéral
 *     reprend sans naviguer, et le temps avance de nouveau.
 *  3 bis. LA SESSION PLEIN ÉCRAN (#21966) — glisser vers le haut masque le
 *     chrome et fait boucler la story, la scène 9:16 AJUSTÉE au viewport ;
 *     un appui long y fige sans révéler le chrome ni recarder la scène, un
 *     second relance la boucle ; glisser vers le bas en sort, lecteur ouvert.
 *  4. `/story/st-scene-image-text` (verdict `imageOnly`, texte DANS l'image) —
 *     le moteur reste monté, rogné au rectangle de l'image : le texte se LIT
 *     (rang 2, `lang`), lu story figée par Espace. Épinglée à 3 s, la barre
 *     avance d'au moins 27,5 %/s une fois relancée — la loi du contenu
 *     (plancher 6 s) la tiendrait à 17 %/s.
 *  5. `/story/st-scene-image` (une image SEULE) — l'image à son rectangle 16:9
 *     centré, AUCUN `[data-scene-player]`, aucune bande, aucun bouton son.
 *  6. CONTRE-ÉPREUVE v1 — `/story/st-amie-2` ne monte aucune carte de scène.
 *  7. LES RACCOURCIS NE VOLENT PAS LA FRAPPE D'UN CONTRÔLE (#7112, revue,
 *     D-91) — Espace ACTIVE le bouton du rail qui a le focus, « a b c » tapé
 *     dans le composeur de commentaire reste « a b c », une flèche pendant la
 *     frappe n'avance pas la story ; et sa CONTRE-ÉPREUVE, qui garde la
 *     cession FINE : une flèche alors qu'un BOUTON a le focus avance quand
 *     même. Trois symptômes, une cause, et aucun visible à un témoin de DOM :
 *     il faut un vrai clavier et un vrai focus.
 *     7 bis — ET LE MÊME DÉFAUT PAR LE DOIGT : deux taps sur la scène NUE
 *     au-dessus de la feuille ne doivent ni reprendre la lecture ni naviguer
 *     ni emporter le brouillon. « Une couche de saisie réclame le geste comme
 *     elle réclame la touche » (`screenGestureYields`, même module).
 *     7 septies — LE « … » D'UN COMMENTAIRE DE STORY (#8734) : Copier,
 *     Imager, Signaler sur celui d'autrui, posé au-dessus de la feuille ;
 *     Échap ferme le menu seul, puis les motifs de « Signaler » sans le fil.
 *  8. Aucune erreur de page ; clair et sombre rendent les MÊMES mesures (le
 *     lecteur force son canevas sombre, `story.tsx`).
 *  9. LE RAIL AUTEUR COMPLET (#7116) — sur MA story (`/story/st-mienne`,
 *     session semée) : le rail porte EXACTEMENT Marque-page, Envoyer, Vues, Imager,
 *     Enregistrer, Commentaires, Traductions, dans cet ordre, sans rien de ce qu'un lecteur ferait à la
 *     story d'autrui ; « Vues » ouvre la feuille (en-tête « 8 vues », trois
 *     lecteurs, story EN PAUSE, rail hors d'atteinte), Échap ferme LA FEUILLE
 *     — pas le lecteur, défaut mesuré sur le premier jet — et rend le focus
 *     à « Vues » ; « Envoyer » ouvre la feuille d'envoi commune (#8884), dont
 *     « Partager » vient en tête (#21307) et remet le FICHIER composé
 *     (#13881) ; « Enregistrer » pose l'anneau à SA place, puis LIVRE
 *     `meeshy-m4.svg` et le dit
 *     — premier jet mesuré : aucun téléchargement, aucun anneau, aucun mot.
 *     Aucun de ces gestes ne fait avancer la story.
 *
 * Les valeurs attendues (textes, couleurs) sont RECOPIÉES ici à dessein : un
 * attendu relu dans le code serait vert sur un code faux.
 */
import { join } from 'node:path';

import { readTranslated } from './lib/automatic-translation.mjs';
import { launchChromium } from './lib/browser.mjs';
import { readChunkManifest } from './lib/chunk-manifest.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';
import { confinementDe } from './lib/chrome-confinement.mjs';
import { FACT_CEILING_MS, awaitCondition, awaitFact } from './lib/await-fact.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
/** Les captures de recette (#8643), quand `CAPTURE_DIR` le demande — jamais par défaut. */
const SHOT_DIR = process.env.CAPTURE_DIR ?? null;
/* Le serveur vit dans `lib/` depuis #6988 : celui qui était écrit ici
   repliait TOUT sur `index.html`, y compris un `/assets/*.js` dont la lecture
   échouait — le navigateur rendait alors « Failed to fetch dynamically imported
   module » pour une panne transitoire, sans aucune trace au journal. */
const served = await startDistServer(DIST);
const BASE = served.base;

const failures = [];
let invariants = 0;
const check = (ok, what) => {
  invariants += 1;
  if (!ok) failures.push(what);
};

/** Les cotes du plateau iOS, RECOPIÉES (`StoryViewerView+Canvas.swift:1186-1190`). */
const HEADER_INSET = 72;
const BOTTOM_INSET = 64;
const SIDE_INSET = 8;

/**
 * La couleur MOYENNE d'un ThumbHash (spécification d'Evan Wallace, fonction
 * `thumbHashToAverageRGBA`), recopiée ici pour que l'attendu ne soit pas lu
 * dans `lib/media/thumbhash.ts` — le code mesuré.
 */
function averageRgbOfThumbHash(base64) {
  const bytes = Buffer.from(base64, 'base64');
  const header = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16);
  const l = (header & 63) / 63;
  const p = ((header >> 6) & 63) / 31.5 - 1;
  const q = ((header >> 12) & 63) / 31.5 - 1;
  const b = l - (2 / 3) * p;
  const r = (3 * l - b + q) / 2;
  const g = r - q;
  const to255 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return [to255(r), to255(g), to255(b)];
}
const SLIDE_RGB = averageRgbOfThumbHash('LHkC');
const MEDIA_RGB = averageRgbOfThumbHash('EHoC');
const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

/** La couleur DOMINANTE d'une capture, décodée par un `<canvas>` de la page. */
async function dominantRgb(page, clip) {
  const shot = await page.screenshot({ clip });
  return page.evaluate(async (data) => {
    const bitmap = new Image();
    await new Promise((ok, ko) => {
      bitmap.onload = ok;
      bitmap.onerror = ko;
      bitmap.src = `data:image/png;base64,${data}`;
    });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map();
    for (let i = 0; i < pixels.length; i += 4) {
      const key = `${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const [top] = [...counts.entries()].sort((x, y) => y[1] - x[1]);
    return top[0].split(',').map(Number);
  }, shot.toString('base64'));
}

const twoFrames = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

const readBox = async (page, selector) => {
  await auRepos(page);
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, selector);
};

const round = (v) => Math.round(v * 100) / 100;

const browser = await launchChromium();

async function runScheme(colorScheme) {
  const measures = {};
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 430, height: 932 },
  ]) {
    const tag = `[${colorScheme} ${viewport.width}×${viewport.height}]`;
    // `serviceWorkers: 'block'` : une requête servie par le service worker
    // échapperait à `page.route`, et le moteur ne serait jamais retenu.
    const context = await browser.newContext({ colorScheme, locale: 'en-US', viewport, serviceWorkers: 'block' });
    await readTranslated(context);
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    /* ── 2. le placeholder AVANT « prêt » — moteur retenu ─────────────── */
    /* La retenue se REPOSE : la section 4 en a besoin aussi, pour figer une story de 3 s avant qu'elle démarre. */
    const engine = { held: Promise.resolve() };
    const holdEngine = () => {
      const release = { now: () => {} };
      engine.held = new Promise((resolve) => {
        release.now = resolve;
      });
      return release.now;
    };
    const releaseEngine = holdEngine();
    /* Le moteur se reconnaît à son nom, lu dans le manifeste de construction : l'URL n'en porte que l'empreinte (#25747). */
    const manifest = readChunkManifest(DIST);
    await page.route((url) => /^\/assets\/scene-player-[^/]+\.js(\?|$)/.test(manifest.designateUrl(url.href)), async (route) => {
      await engine.held;
      await route.continue();
    });

    await page.goto(`${BASE}/story/st-scene`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-scene-box][data-story-verdict="canvas"] [data-story-placeholder]', { timeout: 8000 });
    await twoFrames(page);
    const box = await readBox(page, '[data-story-scene-box]');
    const avantPret = await page.evaluate(() => {
      const el = document.querySelector('[data-story-scene-box]');
      const placeholder = el?.querySelector('[data-story-placeholder]');
      return {
        pret: el?.hasAttribute('data-story-ready') ?? null,
        opacite: placeholder === null || placeholder === undefined ? null : getComputedStyle(placeholder).opacity,
        barre: document.querySelector('[aria-valuenow]')?.getAttribute('aria-valuenow') ?? null,
      };
    });
    check(avantPret.pret === false, `${tag} st-scene : la carte se dit PRÊTE alors que le moteur n'a pas chargé — ${JSON.stringify(avantPret)}`);
    check(avantPret.barre === '0', `${tag} st-scene : la barre avance (${avantPret.barre} %) avant que le contenu soit prêt`);
    if (box !== null) {
      const inner = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.3, width: box.width * 0.5, height: box.height * 0.4 };
      const peint = await dominantRgb(page, inner);
      check(
        distance(peint, SLIDE_RGB) <= 12,
        `${tag} st-scene : AVANT « prêt », la carte peint ${peint} — attendu le ThumbHash de la slide ${SLIDE_RGB} ` +
          `(bande : ${MEDIA_RGB}) ; opacité du placeholder ${avantPret.opacite}`,
      );
    } else {
      check(false, `${tag} st-scene : aucune carte [data-story-scene-box]`);
    }
    releaseEngine();
    /* Un FAIT attendu, jamais un délai (#25828) : sous charge, le fondu du placeholder dépassait les 260 ms d'avant et
       le témoin lisait une opacité de 0,0165 sur une carte saine. Son absence se conclut à l'échéance, même verdict. */
    await awaitCondition(page, () => {
      const el = document.querySelector('[data-story-scene-box][data-story-ready]');
      const placeholder = el?.querySelector('[data-story-placeholder]');
      return el !== null && (placeholder === null || placeholder === undefined || getComputedStyle(placeholder).opacity === '0');
    });
    const apresPret = await page.evaluate(() => {
      const el = document.querySelector('[data-story-scene-box]');
      const placeholder = el?.querySelector('[data-story-placeholder]');
      return {
        pret: el?.hasAttribute('data-story-ready') ?? null,
        opacite: placeholder === null || placeholder === undefined ? null : getComputedStyle(placeholder).opacity,
      };
    });
    check(apresPret.pret === true && apresPret.opacite === '0', `${tag} st-scene : moteur libéré, la carte n'est pas prête ou le placeholder reste — ${JSON.stringify(apresPret)}`);

    /* ── 1. texte au Prisme, carte 9:16 centrée dans le plateau, bandes ── */
    const scene = await page.evaluate(() => {
      const card = document.querySelector('[data-story-scene-box]');
      const text = card?.querySelector('[data-scene-text]');
      return {
        texte: text?.textContent ?? null,
        lang: text?.getAttribute('lang') ?? null,
        bande: card?.querySelector('[data-scene-letterbox]') !== null,
        fond: document.querySelector('[data-story-backdrop]') !== null,
      };
    });
    check(scene.texte === 'Golden hour, on the bands', `${tag} st-scene : texte servi « ${scene.texte} » — attendu la traduction anglaise (rang 2)`);
    check(scene.lang === 'en', `${tag} st-scene : lang "${scene.lang}" — attendu "en"`);
    check(scene.bande, `${tag} st-scene : fond ajusté + texte sur la bande, et aucune bande habillée`);
    check(scene.fond, `${tag} st-scene : aucun fond flou plein écran [data-story-backdrop]`);

    const carte = await readBox(page, '[data-story-scene-box]');
    const plateau = {
      cx: viewport.width / 2,
      cy: (HEADER_INSET + (viewport.height - BOTTOM_INSET)) / 2,
      maxWidth: viewport.width - 2 * SIDE_INSET,
      maxHeight: viewport.height - BOTTOM_INSET - HEADER_INSET,
    };
    if (carte !== null) {
      const cx = carte.x + carte.width / 2;
      const cy = carte.y + carte.height / 2;
      check(Math.abs(cx - plateau.cx) <= 1 && Math.abs(cy - plateau.cy) <= 1, `${tag} st-scene : carte centrée en (${round(cx)}, ${round(cy)}) — plateau (${plateau.cx}, ${plateau.cy})`);
      check(Math.abs(carte.width / carte.height - 9 / 16) <= 0.01, `${tag} st-scene : carte de rapport ${round(carte.width / carte.height)} — la scène est TOUJOURS 9:16 (#6896)`);
      check(
        carte.width <= plateau.maxWidth + 1 && carte.height <= plateau.maxHeight + 1,
        `${tag} st-scene : carte ${round(carte.width)}×${round(carte.height)} hors du plateau ${plateau.maxWidth}×${plateau.maxHeight}`,
      );
      measures[`${viewport.width}.carte`] = [round(carte.x), round(carte.y), round(carte.width), round(carte.height)];
    }

    /* ── 3. le son de fond : le bouton dit la VÉRITÉ, et il a un effet ─── */
    /* La politique de lecture automatique n'est PAS stable sous Chromium
       piloté : mesuré le 2026-09-17, la même page sans geste voit la piste
       REFUSÉE, et AUTORISÉE dès qu'une capture a précédé la lecture (`page.
       screenshot` suffit). Ce gate ne suppose donc aucun des deux : il exige
       que le bouton dise l'état RÉEL de la piste, puis que chaque toucher le
       fasse changer. */
    const lirePiste = () =>
      page.evaluate(() => {
        const audio = document.querySelector('[data-scene-sound-track]');
        return {
          piste: audio !== null,
          paused: audio?.paused ?? null,
          muted: audio?.muted ?? null,
          t: audio?.currentTime ?? null,
          d: audio !== null && Number.isFinite(audio.duration) ? audio.duration : null,
          loop: audio?.loop ?? null,
          bouton: document.querySelector('[data-story-sound-toggle]')?.getAttribute('aria-pressed') ?? null,
        };
      });
    const initial = await lirePiste();
    check(initial.piste, `${tag} st-scene : aucune piste de fond [data-scene-sound-track]`);
    const audible = initial.paused === false && initial.muted === false;
    check(
      initial.bouton === (audible ? 'false' : 'true'),
      `${tag} st-scene : le bouton son MENT sur la piste — ${JSON.stringify(initial)} (refusée ⇒ « muet », jouée ⇒ « son »)`,
    );
    if (audible) {
      await page.click('[data-story-sound-toggle]');
      const coupee = await lirePiste();
      check(coupee.bouton === 'true' && coupee.muted === true, `${tag} st-scene : toucher « muet » ne coupe pas la piste — ${JSON.stringify(coupee)}`);
    }
    await page.click('[data-story-sound-toggle]');
    const t0 = (await lirePiste()).t;
    await page.waitForTimeout(800);
    const apresToucher = await lirePiste();
    /* La piste de la fixture BOUCLE (~2,1 s) : partie après 1,3 s, elle repasse par 0 pendant les 800 ms et `t > t0`
       accusait une piste qui jouait (#25789). Le temps écoulé se lit donc MODULO sa durée quand elle boucle. */
    const avance =
      t0 !== null && apresToucher.t !== null && (apresToucher.loop === true && apresToucher.d !== null ? (apresToucher.t - t0 + apresToucher.d) % apresToucher.d > 0.05 : apresToucher.t > t0);
    check(
      apresToucher.bouton === 'false' && apresToucher.muted === false && apresToucher.paused === false && avance,
      `${tag} st-scene : après le toucher, la piste doit jouer, SONORE — t0=${t0}, ${JSON.stringify(apresToucher)}`,
    );

    const centre = { x: viewport.width / 2, y: viewport.height / 2 };
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    const pendantAppui = await page.evaluate(() => ({
      paused: document.querySelector('[data-scene-sound-track]')?.paused ?? null,
      barre: document.querySelector('[aria-valuenow]')?.getAttribute('aria-valuenow') ?? null,
    }));
    await page.waitForTimeout(400);
    const barrePlusTard = await page.evaluate(() => document.querySelector('[aria-valuenow]')?.getAttribute('aria-valuenow') ?? null);
    const pleinBord = await readBox(page, '[data-story-scene-box]');
    /**
     * LE CHROME MASQUÉ NE DOIT PLUS ÊTRE UNE COMMANDE (D-90) — mesuré ICI
     * parce que la souris est DÉJÀ enfoncée : c'est le seul instant où
     * `chromeHidden` est vrai dans un VRAI navigateur, et le seul endroit du
     * dépôt où l'effet de `inert` se mesure pour de bon (happy-dom l'imite,
     * un navigateur l'APPLIQUE).
     *
     * TROIS moitiés, et il les faut toutes les trois : sous le voile le
     * bouton reste MONTÉ (le démonter referait la mise en page au
     * relâchement) et n'est plus ATTEIGNABLE ; le voile levé, il REDEVIENT
     * atteignable. Un témoin qui ne mesurerait que « monté » verdirait sur un
     * démontage — la régression que l'opacité existe pour éviter ; un témoin
     * qui ne mesurerait que « inatteignable » verdirait sur un `inert`
     * PERMANENT, c'est-à-dire sur un lecteur entièrement inerte.
     *
     * Le témoin interroge l'EFFET (`focus()` puis `activeElement`), jamais
     * l'attribut : un `inert` posé sur le mauvais nœud — le défaut RÉEL de
     * `story-rail.tsx`, dont le doublon s'était reconstitué sur l'enveloppe —
     * laisserait une assertion d'attribut verte.
     */
    const reachableCloseButton = () =>
      page.evaluate(() => {
        const closeButton = document.querySelector('button[data-viewer-exit="close"]');
        if (closeButton === null) return { mounted: false, reachable: null };
        document.body.focus();
        closeButton.focus();
        return { mounted: true, reachable: document.activeElement === closeButton };
      });
    const maskedChrome = await reachableCloseButton();
    await page.mouse.up();
    check(
      maskedChrome.mounted === true && maskedChrome.reachable === false,
      `${tag} st-scene : chrome masqué, la croix doit rester MONTÉE mais devenir INATTEIGNABLE (D-90) — ${JSON.stringify(maskedChrome)}`,
    );
    check(
      pendantAppui.paused === true && pendantAppui.barre === barrePlusTard,
      `${tag} st-scene : l'appui long doit geler la piste ET la barre — ${JSON.stringify(pendantAppui)}, barre 400 ms plus tard ${barrePlusTard}`,
    );
    check(
      pleinBord !== null && Math.abs(pleinBord.width - viewport.width) <= 1,
      `${tag} st-scene : chrome masqué, la scène doit passer en plein bord — largeur ${pleinBord === null ? 'absente' : round(pleinBord.width)} pour ${viewport.width}`,
    );
    await page.mouse.click(viewport.width * 0.08, centre.y);
    const t1 = await page.evaluate(() => document.querySelector('[data-scene-sound-track]')?.currentTime ?? null);
    await page.waitForTimeout(700);
    const reprise = await page.evaluate(() => ({
      t: document.querySelector('[data-scene-sound-track]')?.currentTime ?? null,
      paused: document.querySelector('[data-scene-sound-track]')?.paused ?? null,
      scene: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
    }));
    check(
      reprise.scene === 'st-scene' && reprise.paused === false && t1 !== null && reprise.t !== null && reprise.t !== t1,
      `${tag} st-scene : le tap latéral doit reprendre sans naviguer, la piste avançant de nouveau — t1=${t1}, ${JSON.stringify(reprise)}`,
    );
    /**
     * LA MOITIÉ QUE LE PREMIER JET DE D-90 N'AVAIT PAS (revue #7112) — il ne
     * mesurait que « inatteignable sous le voile ». Un `inert` POSÉ EN
     * PERMANENCE (l'accident classique d'un runtime qui rendrait
     * `inert={false}` par une chaîne vraie) satisfait cette moitié-là et tue
     * toute la commande du lecteur : le témoin serait resté VERT sur la pire
     * régression qu'il puisse y avoir.
     *
     * Elle se mesure ICI, pas au relâchement : une pause d'appui long
     * SURVIT au `mouse.up` par dessein (`onPointerUp` sort tout de suite si
     * `holdFired`), et c'est le tap latéral ci-dessus qui rend le chrome.
     * Mesuré : placé au relâchement, ce témoin rougissait aux quatre
     * configurations en accusant le code juste.
     */
    const shownChrome = await reachableCloseButton();
    check(
      shownChrome.mounted === true && shownChrome.reachable === true,
      `${tag} st-scene : chrome RENDU, la croix doit redevenir ATTEIGNABLE — un \`inert\` permanent passerait la moitié précédente (D-90) — ${JSON.stringify(shownChrome)}`,
    );

    /* ── 3 bis. LA SESSION PLEIN ÉCRAN (#21966) ─────────────────────────
     * Directive porteur du 2026-12-05 (`docs/product/meeshy-reader-modele.md`
     * § « Les deux gestes du lecteur de stories ») : glisser vers le haut
     * masque le chrome et fait BOUCLER la story ; la scène 9:16 y est
     * AJUSTÉE au viewport, entière ; un appui long y fige SANS révéler le
     * chrome ni recarder la scène ; glisser vers le bas en sort, lecteur
     * ouvert. Mesuré sur l'EFFET : la boîte peinte, et la croix atteignable.
     */
    const glisser = async (deY, aY) => {
      await page.mouse.move(centre.x, deY);
      await page.mouse.down();
      for (let pas = 1; pas <= 6; pas += 1) await page.mouse.move(centre.x, deY + ((aY - deY) * pas) / 6);
      await page.mouse.up();
      await twoFrames(page);
    };
    const session = async () => ({
      ...(await page.evaluate(() => {
        const scene = document.querySelector('[data-story-scene]');
        return {
          scene: scene?.getAttribute('data-story-scene') ?? null,
          pleinEcran: scene?.getAttribute('data-story-fullscreen') ?? null,
          hold: scene?.getAttribute('data-story-hold') ?? null,
        };
      })),
      boite: await readBox(page, '[data-story-scene-box]'),
      croix: (await reachableCloseButton()).reachable,
    });
    const ajustee = (boite) =>
      boite !== null &&
      Math.abs(boite.width / boite.height - 9 / 16) <= 0.01 &&
      boite.x >= -1 &&
      boite.y >= -1 &&
      boite.x + boite.width <= viewport.width + 1 &&
      boite.y + boite.height <= viewport.height + 1 &&
      (Math.abs(boite.width - viewport.width) <= 1 || Math.abs(boite.height - viewport.height) <= 1);

    const cardee = await session();
    check(
      cardee.pleinEcran === null && cardee.hold === null && cardee.croix === true && cardee.boite !== null && cardee.boite.width < viewport.width - 1,
      `${tag} st-scene : avant le plein écran, la scène doit être cardée et le chrome rendu — ${JSON.stringify(cardee)}`,
    );
    await glisser(viewport.height * 0.7, viewport.height * 0.7 - 240);
    await page.waitForTimeout(450);
    const immersive = await session();
    check(
      immersive.scene === 'st-scene' && immersive.pleinEcran === 'true' && immersive.hold === 'loop' && immersive.croix === false,
      `${tag} st-scene : glisser vers le haut doit ouvrir le plein écran, chrome masqué, story en boucle — ${JSON.stringify(immersive)}`,
    );
    check(ajustee(immersive.boite), `${tag} st-scene : en plein écran, la scène 9:16 doit être AJUSTÉE au viewport, entière — ${JSON.stringify(immersive.boite)}`);

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    const figee = await session();
    await page.mouse.up();
    check(
      figee.pleinEcran === 'true' && figee.hold === 'pause' && figee.croix === false,
      `${tag} st-scene : un appui long en plein écran doit FIGER sans révéler le chrome — ${JSON.stringify(figee)}`,
    );
    check(
      ajustee(figee.boite) && immersive.boite !== null && figee.boite !== null && Math.abs(figee.boite.width - immersive.boite.width) <= 1,
      `${tag} st-scene : un appui long en plein écran ne doit pas recarder la scène — ${JSON.stringify(figee.boite)} contre ${JSON.stringify(immersive.boite)}`,
    );
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    const relancee = await session();
    check(
      relancee.pleinEcran === 'true' && relancee.hold === 'loop' && relancee.croix === false,
      `${tag} st-scene : un second appui long doit relancer la boucle, chrome toujours masqué — ${JSON.stringify(relancee)}`,
    );

    await glisser(viewport.height * 0.25, viewport.height * 0.25 + 240);
    await page.waitForTimeout(450);
    const sortie = await session();
    check(
      sortie.scene === 'st-scene' && sortie.pleinEcran === null && sortie.hold === null && sortie.croix === true,
      `${tag} st-scene : glisser vers le bas doit sortir du plein écran, lecteur ouvert et chrome rendu — ${JSON.stringify(sortie)}`,
    );
    check(
      sortie.boite !== null && cardee.boite !== null && Math.abs(sortie.boite.width - cardee.boite.width) <= 1,
      `${tag} st-scene : sortie du plein écran, la scène doit retrouver sa carte — ${JSON.stringify(sortie.boite)} contre ${JSON.stringify(cardee.boite)}`,
    );

    /* ── 4. l'image seule AVEC un texte dedans : le texte se lit ────────── */
    /* La story ne dure que TROIS secondes, et sous charge elle s'achevait avant les lectures (#25828, mesuré : « la
       barre est à 1 % après 2 s (scène st-scene-image) »). Sa minuterie ne part qu'à « prêt », qui attend le moteur :
       le moteur RETENU, Espace la FIGE avant même qu'elle démarre — le raccourci de pause du lecteur, sans rien changer
       à la scène —, puis on la relance après les lectures pour mesurer son RYTHME. */
    const releaseImageTextEngine = holdEngine();
    await page.goto(`${BASE}/story/st-scene-image-text`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-scene="st-scene-image-text"]', { timeout: 8000 }).catch(() => {});
    /* Le raccourci s'abonne APRÈS la peinture (effet passif) : deux images, et la touche trouve son gestionnaire. */
    await twoFrames(page);
    await page.focus('[role="dialog"][aria-modal="true"]');
    await page.keyboard.press(' ');
    const figeeParEspace = await awaitCondition(page, () => document.querySelector('[data-story-scene]')?.getAttribute('data-story-paused') === 'true');
    check(figeeParEspace, `${tag} st-scene-image-text : Espace sur le lecteur doit figer la story`);
    /* Même raison au retour : le gestionnaire se réabonne avec l'état « en pause » — sans ces deux images, mesuré sur
       une configuration de quatre, la relance restait figée. */
    await twoFrames(page);
    releaseImageTextEngine();
    await page.waitForSelector('[data-story-scene-box][data-story-ready] [data-scene-text]', { timeout: 8000 }).catch(() => {});
    const imageTexte = await page.evaluate(() => {
      const card = document.querySelector('[data-story-scene-box]');
      const text = card?.querySelector('[data-story-image-only-clip] [data-scene-text]');
      return {
        verdict: card?.getAttribute('data-story-verdict') ?? null,
        texte: text?.textContent ?? null,
        lang: text?.getAttribute('lang') ?? null,
        moteur: card?.querySelector('[data-scene-player]') !== null,
        bande: card?.querySelector('[data-scene-letterbox]') !== null,
      };
    });
    check(
      imageTexte.verdict === 'imageOnly' && imageTexte.moteur && !imageTexte.bande,
      `${tag} st-scene-image-text : attendu l'image seule rognée, moteur monté, sans bande — ${JSON.stringify(imageTexte)}`,
    );
    check(
      imageTexte.texte === 'Inside the picture' && imageTexte.lang === 'en',
      `${tag} st-scene-image-text : le texte posé DANS l'image doit se lire (rang 2, lang en) — ${JSON.stringify(imageTexte)}`,
    );
    /* LE RYTHME, PAS UNE LECTURE À DATE FIXE : relancée, la barre est échantillonnée à chaque image jusqu'à 1,2 s, et sa
       pente se lit sur l'horloge de la PAGE. Épinglée à 3 s, elle avance de 33 %/s ; la loi du contenu (plancher 6 s)
       la tiendrait à 17 %/s. Le seuil est celui de l'ancienne lecture — 55 % en 2 s, soit 27,5 %/s. */
    await page.keyboard.press(' ');
    const rythme = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const lire = () => ({
            t: performance.now(),
            scene: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
            barre: Number(document.querySelector('[data-story-scene] [role="slider"]')?.getAttribute('aria-valuenow') ?? '-1'),
          });
          /* La fenêtre s'ouvre à la PREMIÈRE image où la barre a quitté sa valeur figée : la relance n'est pas
             instantanée, et compter le temps où elle était encore figée sous-estimerait la pente. */
          const fige = lire();
          const suivi = { premier: null, dernier: fige };
          const suivre = () => {
            const courant = lire();
            if (suivi.premier === null) {
              if (courant.scene === fige.scene && courant.barre === fige.barre && courant.t - fige.t < 3000) {
                requestAnimationFrame(suivre);
                return;
              }
              suivi.premier = courant;
              suivi.dernier = courant;
              requestAnimationFrame(suivre);
              return;
            }
            const premier = suivi.premier;
            if (courant.scene !== premier.scene || courant.t - premier.t > 1200) {
              resolve({ premier, dernier: suivi.dernier });
              return;
            }
            suivi.dernier = courant;
            if (courant.barre >= 95) {
              resolve({ premier, dernier: courant });
              return;
            }
            requestAnimationFrame(suivre);
          };
          requestAnimationFrame(suivre);
        }),
    );
    const fenetre = rythme.dernier.t - rythme.premier.t;
    const pente = fenetre > 0 ? ((rythme.dernier.barre - rythme.premier.barre) / fenetre) * 1000 : 0;
    check(
      rythme.premier.scene === 'st-scene-image-text' && fenetre >= 400 && pente >= 27.5,
      `${tag} st-scene-image-text : épinglée à 3 s, la barre avance de ${round(pente)} %/s sur ${round(fenetre)} ms (scène ${rythme.premier.scene}, ` +
        `${rythme.premier.barre} → ${rythme.dernier.barre} %) — la loi du contenu (plancher 6 s) la tiendrait vers 17 %/s : ` +
        '`timelineDuration` n\'est pas autoritaire.',
    );

    /* ── 5. une image SEULE : aucune scène montée ───────────────────────── */
    await page.goto(`${BASE}/story/st-scene-image`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-image-only]', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    const imageSeule = await page.evaluate(() => ({
      moteur: document.querySelectorAll('[data-scene-player]').length,
      bande: document.querySelectorAll('[data-scene-letterbox]').length,
      bouton: document.querySelector('[data-story-sound-toggle]') !== null,
    }));
    const image = await readBox(page, '[data-story-image-only]');
    check(
      image !== null && imageSeule.moteur === 0 && imageSeule.bande === 0 && !imageSeule.bouton,
      `${tag} st-scene-image : l'image seule ne doit monter ni moteur, ni bande, ni bouton son — image ${JSON.stringify(image)}, ${JSON.stringify(imageSeule)}`,
    );
    if (image !== null) {
      const cx = image.x + image.width / 2;
      const cy = image.y + image.height / 2;
      check(Math.abs(image.width / image.height - 16 / 9) <= 0.01, `${tag} st-scene-image : image de rapport ${round(image.width / image.height)} — attendu 16:9`);
      check(Math.abs(cx - plateau.cx) <= 1 && Math.abs(cy - plateau.cy) <= 1, `${tag} st-scene-image : image centrée en (${round(cx)}, ${round(cy)}) — plateau (${plateau.cx}, ${plateau.cy})`);
      measures[`${viewport.width}.image`] = [round(image.x), round(image.y), round(image.width), round(image.height)];
    }

    /* ── 6. contre-épreuve : le chemin v1 ne monte aucune scène ─────────── */
    await page.goto(`${BASE}/story/st-amie-2`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-scene]', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    const v1 = await page.evaluate(() => ({
      carte: document.querySelectorAll('[data-story-scene-box]').length,
      images: document.querySelectorAll('[data-story-scene] img').length,
    }));
    check(v1.carte === 0 && v1.images >= 1, `${tag} st-amie-2 (v1) : le chemin v1 doit rester une image, sans carte de scène — ${JSON.stringify(v1)}`);

    /* ── 7. LES RACCOURCIS DU LECTEUR NE VOLENT PAS LA FRAPPE D'UN CONTRÔLE
           (revue #7112, `lib/view/shortcut-scope.ts`) ───────────────────────
       Le lecteur écoute le clavier sur `window` ; sa feuille de commentaires
       (D-89) y a posé une zone de saisie. TROIS symptômes mesurés ici, une
       seule cause — un `preventDefault` d'écran sur une touche adressée au
       nœud qui a le focus :

         a. Espace sur un BOUTON du rail ne l'activait pas : le `click` d'un
            `<button>` naît du `keyup` d'Espace, que ce `preventDefault`
            supprime. Chaque bouton du lecteur n'était activable qu'à Entrée.
         b. « a b » tapé dans le composeur rendait « ab ».
         c. une flèche pendant la frappe faisait avancer la story, ce qui
            ferme la feuille et emporte le brouillon.

       Aucun des trois n'est visible à un témoin de DOM : il faut un vrai
       clavier, sur un vrai navigateur, avec un vrai focus. */
    /* LA STORY NE DURE QUE SIX SECONDES, ET LA FEUILLE EST PARESSEUSE (#25828) : sous charge, son chunk arrivait après
       plus de trois secondes, et la story pouvait s'achever avant qu'elle ne la fasse boucler. Espace sur le lecteur la
       FIGE le temps de ce premier chargement ; la feuille refermée, Espace la relance et la feuille, déjà chargée,
       se rouvre aussitôt : la suite se mesure sur la story en BOUCLE, comme avant. */
    await twoFrames(page);
    await page.focus('[role="dialog"][aria-modal="true"]');
    await page.keyboard.press(' ');
    const figeeAvantFeuille = await awaitCondition(page, () => document.querySelector('[data-story-scene]')?.getAttribute('data-story-paused') === 'true');
    check(figeeAvantFeuille, `${tag} st-amie-2 : Espace sur le lecteur doit figer la story`);
    await twoFrames(page);
    await page.focus('[data-story-action="comments"]');
    await page.keyboard.press(' ');
    /* Un FAIT attendu, jamais un délai (#25789) : la feuille paresseuse arrivait après les 350 ms d'avant, le rail
       passait `inert` sous elle, et le clic de repli attendait trente secondes un bouton que la feuille couvrait. */
    const openedBySpace = await awaitFact(page.locator('[data-story-comments-sheet]'));
    check(
      openedBySpace,
      `${tag} st-amie-2 : ESPACE sur un bouton du rail qui a le focus doit l'ACTIVER — le raccourci de pause ne prend pas la touche d'un contrôle`,
    );
    /* LES TROIS SYMPTÔMES SE MESURENT SÉPARÉMENT — si le premier tombe, on
       ouvre la feuille au CLIC pour que les deux suivants rendent quand même
       leur verdict. Un `if` autour d'eux les aurait fait DISPARAÎTRE du
       décompte au lieu de rougir : une absence de témoin n'est pas un
       témoin vert, et c'est le compte d'invariants qui l'aurait dit tout bas. */
    if (!openedBySpace) {
      await page.click('[data-story-action="comments"]');
      await awaitFact(page.locator('[data-story-comments-sheet]'));
    }
    await page.click('[data-story-comments-close]');
    await awaitCondition(page, () => document.querySelector('[data-story-comments-sheet]') === null && document.querySelector('[data-story-action-rail]')?.inert === false);
    await page.focus('[role="dialog"][aria-modal="true"]');
    await page.keyboard.press(' ');
    const relanceeAvantFeuille = await awaitCondition(page, () => document.querySelector('[data-story-scene]')?.getAttribute('data-story-paused') === null);
    check(relanceeAvantFeuille, `${tag} st-amie-2 : Espace sur le lecteur doit relancer la story figée`);
    await page.click('[data-story-action="comments"]');
    await awaitFact(page.locator('[data-story-comments-sheet]'));
    await page.click('[data-comment-field]');
    await page.keyboard.type('a b c');
    const typed = await page.$eval('[data-comment-field]', (el) => el.value);
    check(typed === 'a b c', `${tag} st-amie-2 : « a b c » tapé dans le composeur doit rester « a b c » — obtenu ${JSON.stringify(typed)}`);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(350);
    await auRepos(page);
    const afterArrow = await page.evaluate(() => ({
      sheet: document.querySelector('[data-story-comments-sheet]') !== null,
      text: document.querySelector('[data-comment-field]')?.value ?? null,
    }));
    check(
      afterArrow.sheet === true && afterArrow.text === typed,
      `${tag} st-amie-2 : une flèche PENDANT la frappe ne doit ni avancer la story ni emporter le brouillon — ${JSON.stringify(afterArrow)}`,
    );

    /* ── 7 sexies. #9894 (jumelle de #9893) — LA ZONE DE COMMENTAIRES MONTE
           AVEC LE COMPOSEUR, LE CHEVRON ⌄ TOUT À DROITE LA FAIT REDESCENDRE ──
       Le champ a le focus (Chromium de bureau : aucun clavier virtuel) : la
       zone est HAUTE (`open`, 78 % du cadre), la liste RESTE visible et la
       scène reste floutée derrière elle — écrire ne la réduit plus (#8643 ne
       vaut plus que pour les Réels). Le ⌄ est le DERNIER contrôle de la
       rangée, à droite de l'envoi. Le replier : la zone redescend (`folded`),
       la bulle paraît, la liste et le brouillon restent. */
    const zoneSettled = (want) =>
      page
        .waitForFunction(
          (stage) => {
            const sheet = document.querySelector('[data-story-comments-sheet]');
            return sheet?.getAttribute('data-comments-zone') === stage && sheet.getAnimations().length === 0;
          },
          want,
          { timeout: FACT_CEILING_MS },
        )
        .catch(() => undefined);
    await zoneSettled('open');
    const zoneOf = () =>
      page.evaluate(() => {
        const layer = document.querySelector('[data-story-scene-yield]');
        const sheet = document.querySelector('[data-story-comments-sheet]');
        const send = document.querySelector('[data-comment-send]');
        const fold = document.querySelector('[data-comment-fold]');
        const list = document.querySelector('[data-comment-thread-list]');
        if (layer === null || !(sheet instanceof HTMLElement) || list === null) return { manque: true };
        const frame = sheet.offsetParent instanceof HTMLElement ? sheet.offsetParent.clientHeight : window.innerHeight;
        const s = send?.getBoundingClientRect() ?? null;
        const f = fold?.getBoundingClientRect() ?? null;
        return {
          zone: sheet.getAttribute('data-comments-zone'),
          etat: layer.getAttribute('data-scene-yields'),
          filtre: getComputedStyle(layer).filter,
          transform: getComputedStyle(layer).transform,
          part: Math.round((sheet.getBoundingClientRect().height / frame) * 100) / 100,
          listeCachee: list.hidden,
          foldADroite: s !== null && f !== null && f.left >= s.right - 0.5 && fold?.closest('[data-comment-plate]') === null,
          foldTaille: f === null ? null : [Math.round(f.width), Math.round(f.height)],
          bulle: document.querySelector('[data-comment-unfold]') !== null,
          brouillon: document.querySelector('[data-comment-field]')?.value ?? null,
        };
      });
    const ecriture = await zoneOf();
    check(
      ecriture.zone === 'open' && ecriture.part >= 0.75 && ecriture.listeCachee === false && ecriture.etat === 'reading' && /blur\(/.test(ecriture.filtre ?? '') && ecriture.transform === 'none',
      `${tag} st-amie-2 : champ pris, la zone de commentaires doit être HAUTE (≥ 75 % du cadre), la liste visible, la scène floutée et non réduite (#9894) — ${JSON.stringify(ecriture)}`,
    );
    check(
      ecriture.foldADroite && ecriture.foldTaille?.[0] >= 44 && ecriture.foldTaille?.[1] >= 44,
      `${tag} st-amie-2 : le chevron ⌄ doit être TOUT À DROITE du composeur, après l'envoi, hors de la plaque, cible de 44 px (#9894) — ${JSON.stringify(ecriture)}`,
    );
    if (SHOT_DIR !== null) await page.screenshot({ path: `${SHOT_DIR}/story-ecrire-${colorScheme}-${viewport.width}.png` });
    await page.click('[data-comment-fold]');
    await zoneSettled('folded');
    const lecture = await zoneOf();
    check(
      lecture.zone === 'folded' && lecture.part < ecriture.part && lecture.bulle && lecture.listeCachee === false && lecture.brouillon === typed && /blur\(/.test(lecture.filtre ?? ''),
      `${tag} st-amie-2 : replier (⌄) fait redescendre la zone en bulle — liste et brouillon gardés, scène floutée (#9894) — ${JSON.stringify(lecture)}`,
    );
    if (SHOT_DIR !== null) await page.screenshot({ path: `${SHOT_DIR}/story-lire-${colorScheme}-${viewport.width}.png` });

    /* ── 7 bis. LE MÊME DÉFAUT PAR L'AUTRE ENTRÉE : LE DOIGT (#7112, revue)
           ─────────────────────────────────────────────────────────────────
       La cession ci-dessus a été écrite pour les TOUCHES. La feuille
       n'occupe que le bas de l'écran ; les ~550 px de scène NUE au-dessus
       gardaient leurs trois bandes de geste vivantes. Un tap sur un bord y
       vaut « reprendre » (`decideTouchDown`, `lib/stories/gesture.ts`), la
       lecture repartait SOUS la feuille, la diapositive suivante arrivait,
       `setCommentsOpen(false)` fermait le fil — et le brouillon partait avec.

       LE TÉMOIN MESURE LA CAUSE, PAS SON DÉLAI. Attendre les six secondes de
       la diapositive rendrait un gate lent ET fragile ; ce qui se mesure ici
       est que la story BOUCLE toujours sous la feuille (`data-story-hold` vaut
       `loop`, #9821) et que DEUX taps au bord ne déplacent rien.
       C'est le scénario exact de la recette manuelle, en un dixième du temps. */
    const bordDroit = await page.$eval('[data-story-scene]', (el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.9), y: Math.round(r.top + r.height * 0.25) };
    });
    const avantTap = await page.evaluate(() => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null);
    await page.mouse.click(bordDroit.x, bordDroit.y);
    await page.waitForTimeout(150);
    await page.mouse.click(bordDroit.x, bordDroit.y);
    await page.waitForTimeout(350);
    const apresTap = await page.evaluate(() => ({
      story: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
      hold: document.querySelector('[data-story-scene]')?.getAttribute('data-story-hold') ?? null,
      sheet: document.querySelector('[data-story-comments-sheet]') !== null,
      text: document.querySelector('[data-comment-field]')?.value ?? null,
    }));
    check(
      apresTap.story === avantTap && apresTap.hold === 'loop' && apresTap.sheet === true && apresTap.text === typed,
      `${tag} st-amie-2 : DEUX taps sur la scène nue, feuille ouverte, ne doivent ni sortir la story de sa boucle ni naviguer ni emporter le brouillon — ${avantTap} → ${JSON.stringify(apresTap)}`,
    );
    /* MÊME DISCIPLINE QU'AU SYMPTÔME a : si celui-ci tombe, la feuille a été
       emportée et les témoins SUIVANTS mourraient d'un `page.click` en
       timeout — un ROUGE qui accuse la mauvaise chose (30 s d'attente sur la
       croix, et le message de CE témoin jamais imprimé). On rouvre donc,
       après avoir rendu le verdict. */
    if (!apresTap.sheet) {
      await page.goto(`${BASE}/story/st-amie-2`, { waitUntil: 'load' });
      await page.waitForSelector('[data-story-action="comments"]', { timeout: 8000 });
      await page.click('[data-story-action="comments"]');
      await page.waitForSelector('[data-story-comments-close]', { timeout: 8000 });
    }
    /* ── 7 ter. LA FEUILLE ELLE-MÊME, HORS DE TOUT CHAMP (revue #6484) ────
       La cession des touches ne couvrait que les CONTRÔLES (7) : sur la
       feuille nue — qui PREND le focus à son montage —, une flèche avançait
       la story recouverte et Espace relançait sa lecture. Même loi que le
       doigt (7 bis) : feuille ouverte, les raccourcis du lecteur se taisent. */
    await page.focus('[data-story-comments-sheet]');
    const avantPanneau = await page.evaluate(() => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press(' ');
    /* Un FAIT attendu, jamais un délai (`lib/fixed-delay-ratchet.test.ts`) :
       le défaut se voit dès que la story change, reprend ou perd sa feuille ;
       son absence se conclut à l'échéance. */
    await page
      .waitForFunction(
        (avant) => {
          const scene = document.querySelector('[data-story-scene]');
          return (
            scene?.getAttribute('data-story-scene') !== avant ||
            scene?.getAttribute('data-story-hold') !== 'loop' ||
            document.querySelector('[data-story-comments-sheet]') === null
          );
        },
        avantPanneau,
        { timeout: 800 },
      )
      .catch(() => undefined);
    const apresPanneau = await page.evaluate(() => ({
      story: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
      hold: document.querySelector('[data-story-scene]')?.getAttribute('data-story-hold') ?? null,
      sheet: document.querySelector('[data-story-comments-sheet]') !== null,
    }));
    check(
      apresPanneau.story === avantPanneau && apresPanneau.hold === 'loop' && apresPanneau.sheet === true,
      `${tag} st-amie-2 : une flèche ou Espace sur la feuille nue ne doit ni avancer la story ni la figer — ${avantPanneau} → ${JSON.stringify(apresPanneau)}`,
    );
    if (!apresPanneau.sheet) {
      await page.goto(`${BASE}/story/st-amie-2`, { waitUntil: 'load' });
      await page.waitForSelector('[data-story-action="comments"]', { timeout: 8000 });
      await page.click('[data-story-action="comments"]');
      await page.waitForSelector('[data-story-comments-close]', { timeout: 8000 });
    }
    /* LA CONTRE-ÉPREUVE DE LA CESSION — elle est FINE, et sans ce témoin rien
       n'empêcherait de la rendre GROSSIÈRE. Cliquer un bouton le FOCALISE
       (comportement natif) : si l'écran cédait TOUTE touche à un contrôle
       focalisé, les flèches cesseraient d'avancer la story dès le premier
       clic sur « muet » — un raccourci mort, pour corriger un vol de frappe.
       Un bouton ne réclame qu'Espace et Entrée ; les flèches restent à
       l'écran. */
    /* ── 7 septies. #8734 — LE « … » D'UN COMMENTAIRE DE STORY ────────────
       Le commentaire d'autrui offre Copier, Imager, Signaler — jamais
       Modifier ni Supprimer. Le menu se pose AU-DESSUS de la feuille (le point
       central de chaque entrée est à lui), dans l'écran, 44 px par entrée.
       Échap ferme le MENU seul — la feuille, qui écoute Échap en capture,
       reste — et rend le focus au « … ». « Signaler » ouvre les motifs, et
       Échap les referme sans rien envoyer ni fermer le fil. */
    const plus = '[data-comment-row="cm-st-2"] [data-comment-gesture="more"]';
    /* Un FAIT attendu, et son absence est un VERDICT qui dit ce qu'il a vu —
       jamais un `page.click` qui meurt en 30 s sans rien dire. */
    const declencheurPresent = await page
      .waitForSelector(plus, { state: 'visible', timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    const etatFeuille = await page.evaluate(() => ({
      story: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
      feuille: document.querySelector('[data-story-comments-sheet]')?.getAttribute('data-story-comments-sheet') ?? null,
      listeCachee: document.querySelector('[data-comment-thread-list]')?.hidden ?? null,
      rangees: [...document.querySelectorAll('[data-comment-row]')].map((r) => r.getAttribute('data-comment-row')),
      plus: document.querySelectorAll('[data-comment-gesture="more"]').length,
    }));
    check(declencheurPresent, `${tag} st-amie-2 : le « … » du commentaire cm-st-2 doit être visible dans la feuille (#8734) — ${JSON.stringify(etatFeuille)}`);
    if (declencheurPresent) {
    await page.click(plus);
    await page.waitForSelector('[data-comment-menu]', { timeout: FACT_CEILING_MS }).catch(() => undefined);
    await auRepos(page);
    const menu = await page.evaluate((selecteur) => {
      const panneau = document.querySelector('[data-comment-menu]');
      const declencheur = document.querySelector(selecteur)?.getBoundingClientRect();
      const entrees = [...(panneau?.querySelectorAll('[role="menuitem"]') ?? [])];
      const boite = panneau?.getBoundingClientRect();
      const imager = document.querySelector('[data-comment-row="cm-st-2"] [data-comment-rail-image]')?.getBoundingClientRect();
      return {
        entrees: entrees.map((e) => e.getAttribute('data-comment-gesture')),
        hauteurs: entrees.map((e) => Math.round(e.getBoundingClientRect().height)),
        imagerRail: imager === undefined ? null : [Math.round(imager.width), Math.round(imager.height)],
        declencheur: declencheur === undefined ? null : [Math.round(declencheur.width), Math.round(declencheur.height)],
        dessus: entrees.length > 0 && entrees.every((e) => {
          const r = e.getBoundingClientRect();
          return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-comment-menu]') === panneau;
        }),
        dansEcran: boite !== undefined && boite.left >= 0 && boite.right <= innerWidth && boite.top >= 0 && boite.bottom <= innerHeight,
      };
    }, plus);
    check(
      JSON.stringify(menu.entrees) === '["copy","report"]' && menu.hauteurs.every((h) => h >= 44) && (menu.declencheur?.every((c) => c >= 44) ?? false),
      `${tag} st-amie-2 : le « … » d'un commentaire d'autrui offre Copier, Signaler, cibles de 44 px (#8734) — ${JSON.stringify(menu)}`,
    );
    /* « Imager » a quitté le « … » (#16541) : il vit à découvert dans le rail
       de la rangée, en icône seule, cible de 44 px. */
    check(
      menu.imagerRail !== null && menu.imagerRail.every((c) => c >= 44),
      `${tag} st-amie-2 : « Imager » est dans le RAIL du commentaire, cible de 44 px (#16541) — ${JSON.stringify(menu)}`,
    );
    check(menu.dessus && menu.dansEcran, `${tag} st-amie-2 : le menu se pose AU-DESSUS de la feuille, dans l'écran (#8734) — ${JSON.stringify(menu)}`);
    if (SHOT_DIR !== null) await page.screenshot({ path: `${SHOT_DIR}/story-comment-menu-${colorScheme}-${viewport.width}.png` });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-comment-menu]') === null, null, { timeout: FACT_CEILING_MS }).catch(() => undefined);
    const apresEchap = await page.evaluate(() => ({
      menu: document.querySelector('[data-comment-menu]') !== null,
      feuille: document.querySelector('[data-story-comments-sheet]') !== null,
      focus: document.activeElement?.getAttribute('data-comment-gesture') ?? null,
    }));
    check(
      !apresEchap.menu && apresEchap.feuille && apresEchap.focus === 'more',
      `${tag} st-amie-2 : Échap ferme le MENU seul, la feuille reste et le focus revient au « … » (#8734) — ${JSON.stringify(apresEchap)}`,
    );
    await page.click(plus);
    await page.click('[data-comment-menu] [data-comment-gesture="report"]');
    await page.waitForSelector('[data-report-reason]', { timeout: FACT_CEILING_MS }).catch(() => undefined);
    const motifs = await page.evaluate(() => document.querySelectorAll('[data-report-reason]').length);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-report-reason]') === null, null, { timeout: FACT_CEILING_MS }).catch(() => undefined);
    const apresMotifs = await page.evaluate(() => ({
      motifs: document.querySelectorAll('[data-report-reason]').length,
      feuille: document.querySelector('[data-story-comments-sheet]') !== null,
    }));
    check(
      motifs === 8 && apresMotifs.motifs === 0 && apresMotifs.feuille,
      `${tag} st-amie-2 : « Signaler » ouvre les huit motifs, et Échap les referme sans fermer le fil (#8734) — ${motifs} ${JSON.stringify(apresMotifs)}`,
    );
    }

    /* ── 7 quater. #8601 — FEUILLE OUVERTE, LE CHROME CÈDE ─────────────────
       L'en-tête (barres, auteur, fermer) restait peint au-dessus de la
       feuille pendant qu'on écrivait. Une loi (`chromeYields`) : en-tête,
       légende et rail s'effacent ENSEMBLE, inertes ; la feuille reste. */
    await page
      .waitForFunction(() => getComputedStyle(document.querySelector('[data-story-header]')).opacity === '0', null, { timeout: FACT_CEILING_MS })
      .catch(() => undefined);
    const chromeOuvert = await page.evaluate(() => {
      const header = document.querySelector('[data-story-header]');
      const rail = document.querySelector('[data-story-action-rail]');
      return {
        opacite: header === null ? null : getComputedStyle(header).opacity,
        inerte: header?.inert === true,
        rail: rail === null || rail.inert === true,
        feuille: document.querySelector('[data-story-comments-sheet]') !== null,
      };
    });
    check(
      chromeOuvert.opacite === '0' && chromeOuvert.inerte && chromeOuvert.rail && chromeOuvert.feuille,
      `${tag} st-amie-2 : feuille ouverte, l'en-tête et le rail doivent s'effacer, inertes, la feuille restant — ${JSON.stringify(chromeOuvert)}`,
    );
    /* LA STORY BOUCLE SOUS LA FEUILLE (#9821) et reprend, à la fermeture, où la boucle en était : fermée à la fin d'un
       tour, elle s'achevait pendant le fondu et le focus partait avec elle (#25828, mesuré une fois sur six :
       st-amie-2 → st-vue-recente). On ferme donc au DÉBUT d'un tour — un fait lu sur le segment, jamais un délai — pour
       que les témoins qui suivent tiennent dans la story qu'ils mesurent. */
    await awaitCondition(page, () => Number(document.querySelector('[data-story-scene] [role="slider"][aria-valuenow]')?.getAttribute('aria-valuenow') ?? 100) <= 10);
    await page.click('[data-story-comments-close]');
    /* LA FEUILLE REND LE FOCUS PAR OÙ IL EST ENTRÉ — elle le PREND au montage
       (sinon la touche suivante irait au plateau, qui navigue) ; ne pas le
       rendre le laisse tomber sur `<body>`, et au clavier on repart du haut
       du document pour retrouver le bouton qu'on venait d'actionner.
       On ATTEND ce focus (l'hôte le rend dans un effet, donc APRÈS la peinture qui
       rouvre le rail : lire au rail rouvert rendait encore la croix de la feuille,
       #25828), et avant le fondu de l'en-tête : la
       lecture reprend à la fermeture, et une story qui s'achève pendant ce fondu
       démonte le rail et son focus (#25789, mesuré : st-amie-2 → st-vue-recente). */
    await page
      .waitForFunction(() => document.activeElement?.getAttribute('data-story-action') === 'comments', null, { timeout: FACT_CEILING_MS })
      .catch(() => undefined);
    const focusRendu = await page.evaluate(() => document.activeElement?.getAttribute('data-story-action') ?? document.activeElement?.tagName ?? null);
    await page
      .waitForFunction(() => getComputedStyle(document.querySelector('[data-story-header]')).opacity === '1', null, { timeout: FACT_CEILING_MS })
      .catch(() => undefined);
    const chromeRendu = await page.evaluate(() => document.querySelector('[data-story-header]')?.inert === false);
    check(chromeRendu, `${tag} st-amie-2 : feuille fermée, l'en-tête doit revenir atteignable`);
    check(
      focusRendu === 'comments',
      `${tag} st-amie-2 : en se fermant, la feuille doit RENDRE le focus au bouton qui l'a ouverte — reçu ${JSON.stringify(focusRendu)}`,
    );
    await page.focus('[data-story-action="react"]');
    const sceneBeforeArrow = await page.evaluate(() => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null);
    await page.keyboard.press('ArrowRight');
    /* Un FAIT attendu, jamais un délai (#25828) : la fin d'un auteur tourne le CUBE, qui n'atterrit qu'après son
       animation — sous charge au-delà des 400 ms d'avant. Une flèche avalée reste rouge à l'échéance. */
    await awaitCondition(page, (avant) => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') !== avant, sceneBeforeArrow);
    const sceneAfterArrow = await page.evaluate(() => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null);
    check(
      sceneBeforeArrow !== null && sceneAfterArrow !== sceneBeforeArrow,
      `${tag} st-amie-2 : une flèche alors qu'un BOUTON a le focus doit rester un raccourci d'écran — story ${sceneBeforeArrow} → ${sceneAfterArrow}`,
    );

    check(pageErrors.length === 0, `${tag} erreurs de page : ${pageErrors.join(' | ')}`);
    await context.close();
  }
  return measures;
}

/** La session SEMÉE — le plan AUTEUR n'existe que pour un lecteur IDENTIFIÉ
 * comme l'auteur (`VIEWER_ID` = `u-viewer`, `fixtures-base.ts`) ; même forme
 * que `check-story-self-rail.mjs`. Sans elle, ce gate serait vert par
 * ABSENCE du rail qu'il mesure. */
const SEEDED_SESSION = JSON.stringify({
  token: 'gate-token',
  sessionToken: 'gate-session',
  user: { id: 'u-viewer', username: 'viewer-gate' },
  expiresAt: Date.now() + 3_600_000,
});

/**
 * ── 9. LE RAIL AUTEUR COMPLET (#7116) ─────────────────────────────────────
 *
 * DEUX RETENUES, posées par script d'initialisation parce que `page.route`
 * n'intercepte pas une adresse `data:` (le média de fixtures) :
 *  - `navigator.share` est REMPLACÉ par un enregistreur SYNCHRONE — le
 *    Chromium de CI n'a pas l'API, et c'est l'INSTANT de l'appel qui se mesure
 *    (dans le clic, avant tout `await`) ; `canShare` reste absent, donc la
 *    livraison du fichier passe par l'ancre de téléchargement, comme sur un
 *    navigateur de bureau ;
 *  - la lecture du média est RETARDÉE de 700 ms : sans elle, le
 *    téléchargement d'une image de fixtures finit avant qu'on puisse voir
 *    l'anneau, et la moitié « l'anneau REMPLACE Enregistrer, Partager reste »
 *    ne pourrait pas se mesurer.
 */
async function runAuthorRail(colorScheme) {
  const tag = `[${colorScheme} rail auteur]`;
  const context = await browser.newContext({
    colorScheme,
    locale: 'fr-FR',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    acceptDownloads: true,
  });
  await readTranslated(context);
  await context.addInitScript((session) => {
    localStorage.setItem('meeshy.session', session);
    window.__shareCalls = [];
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data) => {
        window.__shareCalls.push(data.url);
        return Promise.resolve();
      },
    });
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) =>
      String(input).startsWith('data:image/svg')
        ? new Promise((resolve) => setTimeout(resolve, 700)).then(() => realFetch(input, init))
        : realFetch(input, init);
  }, SEEDED_SESSION);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(`${BASE}/story/st-mienne`, { waitUntil: 'load' });
  await page.waitForSelector('[data-story-action-rail] [data-story-action]', { timeout: 8000 });
  const lecture = () =>
    page.evaluate(() => ({
      path: location.pathname,
      scene: document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') ?? null,
      paused: document.querySelector('[data-story-scene]')?.getAttribute('data-story-paused') === 'true',
    }));
  /* La story tourne sur six secondes : chaque étape repart d'une lecture EN
     PAUSE (Espace, focus rendu au document), sans quoi un gate un peu lent
     verrait la story suivante et accuserait le mauvais défaut. */
  const figer = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    if (!(await lecture()).paused) await page.keyboard.press(' ');
  };
  await figer();

  const rail = await page.$$eval('[data-story-action-rail] [data-story-action]', (els) => els.map((e) => e.getAttribute('data-story-action')));
  /* #7114 — `st-mienne` gagne une traduction (Q7 de la spécification) : le
     bouton « Traductions » rejoint le rail RÉDUIT, sans gate `isOwnStory`
     (« le Prisme est un outil de lecture, pas une permission »). Un gate qui
     ASSERTAIT l'absence d'un bouton que le produit sert désormais se met à
     jour, jamais l'inverse. #22636 : le MARQUE-PAGE est offert à tout lecteur,
     l'auteur compris (`action-rail.test.ts`), et ouvre le rail avant Envoyer.
     #25787 : « Enregistrer » vit au menu « … » seul, comme iOS. */
  check(
    JSON.stringify(rail) === JSON.stringify(['bookmark', 'forward', 'views', 'imager', 'comments', 'translations']),
    `${tag} : le rail de MA story doit porter EXACTEMENT Marque-page, Envoyer, Vues, Imager, Commentaires, Traductions — « Partager » vit dans la feuille d'envoi (#21307), « Enregistrer » au menu (#25787) — reçu ${JSON.stringify(rail)}`,
  );
  const vuesCompte = await page.$eval('[data-story-action="views"] [data-viewer-count]', (el) => el.textContent?.trim() ?? '').catch(() => '');
  check(vuesCompte === '8', `${tag} : « Vues » doit porter le compte SERVI (8) — reçu « ${vuesCompte} »`);
  await auRepos(page);
  const cibles = await page.$$eval('[data-story-action-rail] [data-story-action]', (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return Math.min(r.width, r.height);
    }),
  );
  check(cibles.every((c) => c >= 44), `${tag} : chaque bouton du rail doit se toucher sur 44 px — ${JSON.stringify(cibles)}`);

  /* ── « Vues » : la feuille, la pause, le rail hors d'atteinte ── */
  await page.click('[data-story-action="views"]');
  await page.waitForSelector('dialog[open] [data-story-viewer]', { timeout: 8000 }).catch(() => {});
  const feuille = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    const views = document.querySelector('[data-story-action="views"]');
    document.body.focus();
    views?.focus();
    return {
      titre: dialog?.querySelector('h2')?.textContent ?? null,
      lignes: dialog?.querySelectorAll('[data-story-viewer]').length ?? 0,
      railAtteignable: document.activeElement === views,
    };
  });
  /* #9727 — une ligne ouvre le DÉTAIL de la personne (ce qu'elle a fait), et
     le profil s'y ouvre par « Voir le profil » : chaque lecteur mène toujours
     à son profil, à un toucher de plus. #16386 — le détail est une SECONDE
     feuille plein écran posée sur la liste (`data-viewer-detail-sheet`), dont
     le chevron (<) de l'en-tête (`data-sheet-back`, « Retour aux vues ») la
     referme et rend la liste. */
  const liens = [];
  for (const id of await page.$$eval('dialog[open] [data-story-viewer]', (els) => els.map((e) => e.getAttribute('data-story-viewer')))) {
    await page.click(`dialog[open] [data-story-viewer="${id}"] [data-story-viewer-open]`, { timeout: 3000 }).catch(() => {});
    liens.push(
      await page
        .waitForSelector('dialog[open] [data-viewer-detail-profile]', { timeout: 3000 })
        .then((lien) => lien.getAttribute('href'))
        .catch(() => null),
    );
    await page.click('dialog[open][data-viewer-detail-sheet] [data-sheet-back]', { timeout: 3000 }).catch(() => {});
    await page.waitForSelector('dialog[open][data-viewer-detail-sheet]', { state: 'detached', timeout: 3000 }).catch(() => {});
    await page.waitForSelector(`dialog[open] [data-story-viewer="${id}"]`, { timeout: 3000 }).catch(() => {});
  }
  feuille.liens = liens;
  const pendantFeuille = await lecture();
  check(feuille.titre === '8 vues', `${tag} : l'en-tête de la feuille lit le compte AUTORITATIF — « ${feuille.titre} »`);
  check(feuille.lignes === 3, `${tag} : la feuille doit lister les trois lecteurs servis — ${feuille.lignes}`);
  check(
    JSON.stringify(feuille.liens) === JSON.stringify(['/u/noor.haddad', '/u/elan.roy', '/u/mika.sorel']),
    `${tag} : chaque lecteur mène à son profil — ${JSON.stringify(feuille.liens)}`,
  );
  check(pendantFeuille.paused, `${tag} : la pause voulue (Espace) tient sous la feuille — ${JSON.stringify(pendantFeuille)}`);
  check(!feuille.railAtteignable, `${tag} : feuille ouverte, le rail ne doit plus être atteignable`);

  await page.keyboard.press('Escape');
  /* Un FAIT attendu, jamais un délai (`lib/fixed-delay-ratchet.test.ts`) : la
     feuille fermée ET le focus posé quelque part — ou le lecteur parti, le
     défaut que ce témoin existe pour attraper. Échap ferme le `<dialog>` natif
     AVANT que React ne démonte la feuille et ne rende le focus (un effet) :
     lire le focus dès `open` retiré lisait l'entre-deux, `BODY` — ou, depuis
     la feuille détail imbriquée (#16386), le bouton de la feuille FERMÉE qui
     garde le focus jusqu'au démontage. Le fait attendu est donc un focus HORS
     de tout `<dialog>`. */
  await page
    .waitForFunction(
      () =>
        document.querySelector('dialog[open]') === null &&
        document.activeElement !== document.body &&
        document.activeElement?.closest('dialog') === null,
      undefined,
      { timeout: 3000 },
    )
    .catch(() => {});
  const apresEchap = await lecture();
  const focusRendu = await page.evaluate(() => document.activeElement?.getAttribute('data-story-action') ?? document.activeElement?.tagName ?? null);
  check(
    apresEchap.path === '/story/st-mienne' && apresEchap.scene === 'st-mienne',
    `${tag} : Échap ferme la FEUILLE, jamais le lecteur — ${JSON.stringify(apresEchap)}`,
  );
  /* La pause VOULUE (Espace, posée par `figer`) survit à la feuille : la
     fermer ne relance pas une story que l'utilisateur a figée (#9821). */
  check(apresEchap.paused, `${tag} : la feuille fermée, la pause voulue doit TENIR — ${JSON.stringify(apresEchap)}`);
  check(focusRendu === 'views', `${tag} : la feuille fermée rend le focus à « Vues » — reçu ${JSON.stringify(focusRendu)}`);

  /* MÊME DISCIPLINE QU'AU § 7 : si Échap a emporté le lecteur, les témoins
     SUIVANTS mourraient d'un `page.click` en attente — un rouge qui accuse la
     mauvaise chose. Le verdict est rendu ci-dessus ; on rouvre MA story. */
  if (apresEchap.path !== '/story/st-mienne') {
    await page.goto(`${BASE}/story/st-mienne`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-action-rail] [data-story-action]', { timeout: 8000 });
  }

  /* ── « Envoyer » : la feuille d'envoi commune (#8884), et DEDANS
        « Partager » (#21307, directive porteur du 2026-12-02 : plus aucun
        « Partager » de premier niveau). Sur MA story, « Partager » remet le
        FICHIER composé (#13881) — la story rendue par le moteur d'export.
        `canShare` étant absent (Chromium de bureau), la feuille du système
        refuse le fichier et la livraison retombe sur l'ancre de
        téléchargement : le fichier reçu est la COMPOSITION, toujours une
        vidéo depuis #13997 (`meeshy-story-<id>.mp4` ou `.webm`). ── */
  await figer();
  check((await page.$('[data-story-action="share"]')) === null, `${tag} : le rail ne porte plus « Partager » (#21307)`);
  await page.evaluate(() => document.querySelector('[data-story-action="forward"]')?.click());
  const feuilleEnvoi = await page
    .waitForSelector('[data-send-sheet-frame]', { timeout: 4000 })
    .then(() => true)
    .catch(() => false);
  check(feuilleEnvoi, `${tag} : « Envoyer » doit ouvrir la feuille d'envoi commune`);
  const premiere = await page.evaluate(() => {
    const bouton = document.querySelector('[data-send-sheet-frame] [data-send-action]');
    return { id: bouton?.getAttribute('data-send-action') ?? null, texte: bouton?.textContent?.trim() ?? null };
  });
  check(premiere.id === 'share-out' && premiere.texte === 'Partager', `${tag} : « Partager » vient en tête de la feuille d'envoi, sous ce mot exact (#21307) — ${JSON.stringify(premiere)}`);
  const fichierPartage = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await page.evaluate(() => document.querySelector('[data-send-sheet-frame] [data-send-action="share-out"]')?.click());
  const livrePartage = await fichierPartage;
  const nomPartage = livrePartage === null ? null : livrePartage.suggestedFilename();
  check(
    nomPartage !== null && /^meeshy-story-st-mienne\.(mp4|webm)$/.test(nomPartage),
    `${tag} : « Partager » doit LIVRER la story COMPOSÉE EN VIDÉO (la carte de fin est due même sans auteur résolu, #13997) — reçu ${JSON.stringify(nomPartage)}`,
  );
  await page.waitForSelector('[data-send-sheet-frame]', { state: 'detached', timeout: 4000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('[data-scene-export-tray] [data-scene-export-ready], [data-scene-export-tray] [role="progressbar"]') === null, undefined, { timeout: 4000 }).catch(() => {});

  /* ── « Enregistrer » : du menu « … » (#25787), l'anneau au rail, puis le fichier livré et dit ── */
  await figer();
  const telechargement = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  /* Un `click()` par la page, jamais `page.click` : une entrée ABSENTE doit
     rendre son verdict ci-dessous (« l'anneau… », « livrer… »), pas trente
     secondes d'attente puis une exception qui tait ce qui manquait. */
  await page.evaluate(() => document.querySelector('[data-story-options]')?.click());
  await page.waitForSelector('[data-viewer-menu-item="save"]', { timeout: 3000 }).catch(() => {});
  const offert = await page.evaluate(() => {
    const entree = document.querySelector('[data-viewer-menu-item="save"]');
    entree?.click();
    return entree !== null;
  });
  check(offert, `${tag} : « Enregistrer » doit être offert au menu « … » de MA story, qui porte un média exportable`);
  await page.waitForSelector('[data-story-save-ring]', { timeout: 2000 }).catch(() => {});
  const pendantExport = await page.evaluate(() => ({
    anneau: document.querySelector('[data-story-action-rail] [data-story-save-ring]') !== null,
    enregistrer: document.querySelector('[data-story-action="save"]') !== null,
  }));
  const annuler = await readBox(page, '[data-story-save-cancel]');
  check(
    pendantExport.anneau && !pendantExport.enregistrer,
    `${tag} : pendant l'export, l'anneau se pose au RAIL, sans bouton « Enregistrer » — ${JSON.stringify(pendantExport)}`,
  );
  check(
    annuler !== null && annuler.width >= 44 && annuler.height >= 44,
    `${tag} : l'anneau annulable se touche sur 44 px — ${JSON.stringify(annuler)}`,
  );
  const fichier = await telechargement;
  const nom = fichier === null ? null : fichier.suggestedFilename();
  check(nom === 'meeshy-m4.svg', `${tag} : « Enregistrer » doit LIVRER le média de la story — reçu ${JSON.stringify(nom)}`);
  await page.waitForFunction(() => document.querySelector('[data-story-save-ring]') === null, undefined, { timeout: 3000 }).catch(() => {});
  const apresExport = await page.evaluate(() => ({
    enregistrer: document.querySelector('[data-story-action="save"]') !== null,
    /* La région vivante du LECTEUR, pas celle du bandeau global des exports
       (`[data-scene-export-tray]`), qui dit encore l'issue de « Partager », ni celle de l'atelier d'image
       (`[data-publication-image-status]`, posée par l'hôte depuis #21836, TOUJOURS montée et vide ici). */
    annonce:
      [...document.querySelectorAll('p[role="status"]')].find(
        (p) => p.closest('[data-scene-export-tray]') === null && !p.hasAttribute('data-publication-image-status'),
      )?.textContent ?? '',
  }));
  check(
    !apresExport.enregistrer && apresExport.annonce === 'Story enregistrée',
    `${tag} : l'export fini, l'anneau quitte le rail sans y laisser de bouton, et l'issue est DITE — ${JSON.stringify(apresExport)}`,
  );

  const fin = await lecture();
  check(fin.scene === 'st-mienne', `${tag} : aucun geste du rail ne doit faire avancer la story — ${JSON.stringify(fin)}`);
  check(pageErrors.length === 0, `${tag} erreurs de page : ${pageErrors.join(' | ')}`);
  await context.close();
  return { rail, vuesCompte, titre: feuille.titre, lignes: feuille.lignes, partage: premiere, nomPartage, nom };
}

/**
 * #7040 — LA SEULE PORTE DE SORTIE DES ÉTATS D'ATTENTE LIT L'ENCOCHE.
 *
 * `story.tsx` posait la croix des états « Chargement… » et « Story introuvable »
 * à `top-3` SEC, pendant que le chrome du chemin CHARGÉ, douze lignes plus bas,
 * lit `calc(var(--safe-top, 0px) + 8px)`. Une divergence interne à un même
 * fichier, et sur l'état où l'utilisateur a le plus besoin de sortir : sur une
 * coque à encoche, sa seule issue passait SOUS la barre d'état.
 *
 * LE GATE SIMULE L'ENCOCHE, sinon il ne peut pas tomber. `--safe-top` vaut
 * `env(safe-area-inset-top, 0px)`, donc ZÉRO dans un Chromium de bureau : un
 * témoin qui ne la pose pas mesurerait un défaut de coque sur un appareil qui
 * n'en a pas, et resterait vert pour toujours. Les cotes recopiées sont celles
 * d'un iPhone à encoche (47 / 34 pt).
 *
 * Les deux états partagent le MÊME nœud : une mesure les couvre tous les deux.
 * Un refus de la passerelle (cas de cette adresse sous fixtures) n'a plus de
 * croix depuis #21764 : sa notice garde « Retour » pour seule sortie, et c'est
 * elle que la mesure confine alors.
 */
{
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await readTranslated(context);
  const page = await context.newPage();
  await page.goto(`${BASE}/story/st-inconnue-du-corpus`, { waitUntil: 'load' });
  await page.addStyleTag({ content: ':root{--safe-top:47px;--safe-bottom:34px}' });
  await page.waitForSelector('[role="alert"]:not(.sr-only)', { timeout: 8000 });

  const porte = await confinementDe(page, 'button[data-viewer-exit="close"], [data-refused-notice] button', { nom: "la porte de sortie de l'état « Story introuvable »" });
  check(porte.ok, `#7040 : sous une encoche de 47, ${porte.message}`);
  await context.close();
}

/* « Voir en français » SOUS LE DOIGT (#26316) : la marque vit dans une barre qui laisse passer les gestes, au-dessus d'une
   story de texte plein écran. Peinte mais recouverte, elle ne se voit pas d'un témoin de DOM : seul un vrai clic le dit. */
{
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(`${BASE}/story/st-amie-1`, { waitUntil: 'load' });
  const toggle = page.getByRole('button', { name: 'Voir en français' });
  const original = await page.getByText('Hello from the park!').waitFor({ timeout: FACT_CEILING_MS }).then(() => true, () => false);
  check(original, '#26316 : la story anglaise se lit d’abord dans sa langue');
  const clicked = await toggle.click({ timeout: 4000 }).then(() => true, () => false);
  check(clicked, '#26316 : « Voir en français » est peinte mais ne reçoit pas le toucher');
  const translated = await page.getByText('Bonjour depuis le parc !').waitFor({ timeout: 4000 }).then(() => true, () => false);
  check(translated, '#26316 : « Voir en français » ne montre pas la traduction de la story');
  check(/\/story\/st-amie-1$/.test(new URL(page.url()).pathname), '#26316 : toucher la traduction fait quitter la story');
  await context.close();
}

const clair = await runScheme('light');
const sombre = await runScheme('dark');
check(
  JSON.stringify(clair) === JSON.stringify(sombre),
  `clair et sombre ne rendent pas la même géométrie — clair ${JSON.stringify(clair)} / sombre ${JSON.stringify(sombre)}`,
);
const auteurClair = await runAuthorRail('light');
const auteurSombre = await runAuthorRail('dark');
check(
  JSON.stringify(auteurClair) === JSON.stringify(auteurSombre),
  `rail auteur : clair et sombre ne rendent pas la même chose — clair ${JSON.stringify(auteurClair)} / sombre ${JSON.stringify(auteurSombre)}`,
);

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`check-story-scene : ${failures.length} échec(s) sur ${invariants} invariants`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `check-story-scene : vert — ${invariants} invariants : le lecteur rend la scène v3 par le moteur partagé (texte au Prisme, ` +
    'carte 9:16 centrée dans le plateau aux deux tailles, bandes habillées), peint son placeholder AVANT « prêt », ' +
    'joue son son de fond au geste et le gèle à l\'appui, lit un texte posé dans une image seule, présente l\'image seule ' +
    'sans moteur, épingle sa durée sur la timeline, laisse le chemin v1 intact, et porte le rail AUTEUR complet (Vues en ' +
    'pause, Échap qui ne ferme que la feuille, Envoyer dont le partage part dans le geste, Partager qui livre la story composée, Enregistrer qui livre son média) — clair et sombre identiques.',
);
