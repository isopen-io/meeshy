/**
 * LE STUDIO DE STORY (#6900) PEINT CE QU'IL PUBLIERA, dans un VRAI navigateur,
 * sur le document PRODUIT (`dist/`) — patron `check-story-scene.mjs`, brancé
 * juste après lui. Les témoins unitaires (`story-compose.test.tsx`,
 * `story-document.test.ts`, `studio.test.ts`) prouvent les LOIS ; ce gate
 * prouve que `/stories/new` les PEINT :
 *
 *  1. Sur un brouillon vide, AUCUNE capsule Publier (lot 6 : ni grisée, ni
 *     phrase) — loi 4 tenue par l'absence.
 *  2. Poser un fond (image) ET un son ⇒ `[data-scene-player]` PEINT
 *     réellement — les pixels de la carte ne sont PAS uniformes (deux
 *     `requestAnimationFrame` après la pose, jamais `img.complete` seul).
 *  3. La carte (`[data-scene-stage]`) est TOUJOURS 9:16 (±0,01) et CENTRÉE
 *     (±1 px) dans son plateau, aux DEUX gabarits (320 et 390 px de large) et
 *     dans les DEUX schémas. PLEIN ÉCRAN, PARITÉ iOS (#8413, retour porteur
 *     du 2026-09-27 sur #8370) : ce plateau s'étend ENTRE la barre haute et le
 *     socle — la carte ne passe ni sous ✕/⋯ ni sous la capsule Publier (±1 px),
 *     il prend toute la largeur de l'écran, et seuls les deux rails FLOTTENT
 *     dessus (`position: absolute`). Le sol (`[data-story-studio-floor]`) est
 *     peint dès qu'un fond image est posé, puis du thumbhash du COMPOSITE de
 *     la scène (#8425).
 *  4. Cinq cibles ≥ 44 px : la porte « Ajouter » et celle du son, Publier,
 *     Retirer (fond), le bouton son.
 *  5. LA SAISIE EST ALIGNÉE SUR CE QU'ELLE FAIT PEINDRE (défaut 1,
 *     revue-correction #6900) : pour un texte d'une ligne ET un texte long
 *     (qui force plusieurs lignes dans le moteur), le haut et la hauteur de
 *     `#story-studio-text` valent ceux de `[data-scene-text]` à ±1 px, et
 *     `scrollHeight === clientHeight` — aucun défilement interne, jamais un
 *     curseur une ligne au-dessus du texte peint.
 *  6. Un texte tapé SURVIT à un rechargement (le brouillon, `studio-draft-
 *     store.ts`, clé par lecteur).
 *  7. Aucune erreur de page ; clair et sombre rendent la MÊME géométrie.
 *  8. L'AUDIENCE SE CHOISIT ET VOYAGE (#7683) : la pastille (`[data-story-
 *     audience]`) ≥ 44 px, dit FRIENDS/`default` sans choix (une story part à
 *     FRIENDS par défaut, `core.ts:421`), sans faire déborder la page, et le
 *     socle se tait au repos ; sa feuille (chargée à la demande) offre les
 *     six audiences dans l'ORDRE iOS, rangées ≥ 44 px, `ONLY`/`EXCEPT` grisés
 *     AVEC leur raison, le défaut désigné comme rangée courante, la note de
 *     portée ; choisir « Communautés » se lit sur la pastille ; le menu
 *     « Publier comme » ne la redit pas (#25401) et ne recouvre pas sa
 *     capsule ; le choix survit au rechargement ; et, PUBLIÉ puis le studio
 *     ROUVERT, le brouillon est purgé mais la mémoire du lecteur relue.
 *  9. PLUSIEURS PAGES DE MÉDIAS, ET LEUR AGENCEMENT (#7684) : `/posts/new`
 *     n'affiche AUCUN rail à une seule page et sa ligne Post ne déplie rien
 *     (loi 4) ; trois images posées sur trois pages font trois tuiles
 *     (`[data-story-studio-page]`) de 44×44, la dernière courante, une
 *     corbeille de 44×44 qui ne RECOUVRE aucune tuile, et la scène ne change
 *     pas de hauteur quand le rail paraît (il vit dans la barre haute) ; le
 *     tap sur la tuile 1 en fait la scène courante, qui PEINT ; le menu ▾
 *     déplie sous Post les cinq agencements dans l'ordre iOS, lignes ≥ 44 px,
 *     menu dans l'écran et hors de sa capsule, le réel choisissable ; rechargé,
 *     le brouillon rend ses trois pages et sa page courante ; Post › « Une
 *     grande, les autres à côté » publie.
 *  10. UNE STORY DE PLUSIEURS PAGES PART EN AUTANT DE STORIES (#7707) :
 *      `/stories/new` n'affiche plus AUCUN refus à trois pages ; publier
 *      produit trois publications `STORY` (canal `scene`, par la branche
 *      fixtures de `publishStory`) qui ENTRENT dans « Mes stories »
 *      (`/stories/mine`) dans l'ordre des pages — la preuve qu'elles sont bien
 *      PARTIES, pas seulement composées. Clair et sombre.
 *
 * Sélecteurs préfixés `[data-story-studio*]`/`[data-story-text-input]`, comme
 * l'écran les pose (`story-compose.tsx`) — jamais un texte francophone en dur
 * qui romprait au premier changement de catalogue.
 *
 * Aucun réseau : l'écran ne lit ni n'écrit rien via TanStack Query
 * (`useReaderLanguages`/`useComposeLanguage` sont purement locaux), et la
 * montée/publication passe par la branche FIXTURES de `uploadPostMedia`/
 * `publishStory` dès que `__FIXTURES__` est vrai — le défaut de `bun run
 * build` (`apiConfig.source === 'fixtures'` sans `VITE_DATA_SOURCE=gateway`,
 * la MÊME construction que `check-story-scene.mjs` sert déjà). La SEULE
 * chose que ce gate ne peut pas prouver est la recette RÉSEAU réelle
 * (staging) — hors de son périmètre, voir `check-gateway-build.mjs`.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';
import { waitForValueSettled } from './lib/settle-value.mjs';
import { writeOnStage } from './lib/stage-typing.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const ICON = new URL('../public/icon-192.png', import.meta.url).pathname;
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

/** Écrire sur la scène par le clic et le clavier (#8515) — jamais `page.fill`. */
const writeAsAuthor = async (page, text, tag) => {
  const why = await writeOnStage(page, text);
  // Dit TOUT DE SUITE : l'attente suivante expirerait avant la liste des échecs.
  if (why !== null) console.error(`  ${tag} « ${text.slice(0, 24)} » : ${why}`);
  check(why === null, `${tag} : ${why}`);
};

const round = (v) => Math.round(v * 100) / 100;
const MIN_TARGET = 44;
/** Quand la variable est posée, la section 8 écrit la pastille et la feuille
 * aux deux gabarits et dans les deux schémas — le gate n'écrit RIEN sans elle. */
const CAPTURES = process.env.STORY_STUDIO_CAPTURES;

const twoFrames = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

/** Le rebond d'une scène ajoutée ou de la capsule (#25401) se lit à son
 * terme : mesurée en vol, une tuile n'a pas encore sa taille. */
const settledMotion = async (page) => {
  // Le rebond d'un ajout part d'un effet PUIS d'un `requestAnimationFrame`
  // (`playStudioRebound`) : lu avant ces deux images, le repos est déjà « au
  // repos » alors que l'animation n'a pas commencé (37,18 px pour 39 en CI).
  await twoFrames(page);
  await twoFrames(page);
  await auRepos(page, { selecteur: '*', timeout: 4000 });
};

const readBox = async (page, selector) => {
  await auRepos(page);
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, selector);
};

/** La session SEMÉE — la même forme que persiste `session.ts` (`PersistedAccount`) :
 * un studio de story refuse tout invité (`StudioRefusal`), donc ce gate ne
 * peut PAS mesurer l'écran sans une session authentifiée déjà là AVANT le
 * premier rendu (`main.tsx` lit `localStorage` à l'IMPORT). */
function seedSession(viewerId) {
  return JSON.stringify({
    token: 'gate-token',
    sessionToken: 'gate-session',
    user: { id: viewerId, username: 'auteur-gate' },
    expiresAt: Date.now() + 3_600_000,
  });
}

const PLATEAU_SELECTOR = '[data-scene-stage]';

/** POSER UN MÉDIA PAR LA PORTE « AJOUTER » (#23033) — le panneau de la barre
 * de saisie, ouvert s'il est fermé, et sa tuile Photos. Ce qu'on ajoute à une
 * scène qui a déjà un fond se pose par-dessus, en calque. */
async function addMedia(page, file) {
  const door = '[data-story-option="add"]';
  if ((await page.getAttribute(door, 'aria-pressed')) !== 'true') await page.click(door);
  await page.waitForSelector('[data-story-studio-add]', { timeout: 8000 });
  await page.setInputFiles('[data-story-studio-add] [data-composer-source="photo"] input', file);
}

async function measureCard(page) {
  const carte = await readBox(page, PLATEAU_SELECTOR);
  if (carte === null) return null;
  const plateau = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const parent = el?.parentElement;
    if (parent === null || parent === undefined) return null;
    const r = parent.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, PLATEAU_SELECTOR);
  return { carte, plateau };
}

async function targetSizesOf(page, selectors) {
  /* Une cible mesurée en plein rebond (`studio-rebound`, mis à l'échelle) rend
     43,3 px au lieu de 44 : le repos attendu est celui des cibles elles-mêmes. */
  await auRepos(page, { selecteur: `dialog, [data-layer-motion], ${selectors.join(', ')}` });
  return page.evaluate((sels) => {
    return Object.fromEntries(
      sels.map((sel) => {
        const el = document.querySelector(sel);
        if (el === null) return [sel, null];
        const r = el.getBoundingClientRect();
        return [sel, { width: r.width, height: r.height }];
      }),
    );
  }, selectors);
}

/** La couleur DOMINANTE et sa DISPERSION — un canevas qui n'a encore rien
 * peint (transparent/uniforme) rend une variance nulle ; l'icône réelle
 * (`public/icon-192.png`, plusieurs teintes) ne le peut pas une fois montée. */
async function pixelSpread(page, clip) {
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
    const uniques = new Set();
    for (let i = 0; i < pixels.length; i += 4) uniques.add(`${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`);
    return uniques.size;
  }, shot.toString('base64'));
}

const icon = await readFile(ICON);
const sound = Buffer.from([0xff, 0xf3, 0x18, 0xc4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // en-tête MPEG minimal, contenu sans importance (fixtures n'inspectent aucun octet)

const browser = await launchChromium();

async function runScheme(colorScheme) {
  const measures = {};
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
  ]) {
    const tag = `[${colorScheme} ${viewport.width}×${viewport.height}]`;
    const viewerId = 'a'.repeat(24);
    const context = await browser.newContext({ colorScheme, locale: 'fr-FR', viewport, serviceWorkers: 'block' });
    await context.addInitScript((session) => localStorage.setItem('meeshy.session', session), seedSession(viewerId));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(`${BASE}/stories/new`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-studio]', { timeout: 8000 });

    /* ── 1. Publier INERTE sur un brouillon vide (loi 4) ────────────────── */
    // LOT 6 : sur un brouillon vide, AUCUNE capsule Publier — ni grisée, ni phrase.
    const publishPresent = await page.evaluate(() => document.querySelector('[data-story-publish]') !== null);
    check(!publishPresent, `${tag} : aucune capsule Publier ne doit paraître sur un brouillon vide`);
    check(await page.evaluate(() => document.querySelector('[data-scene-player]') === null), `${tag} : aucune scène avant toute pose`);

    /* ── 2. poser un fond + un son ⇒ le moteur PEINT réellement ─────────── */
    await addMedia(page, { name: 'fond.png', mimeType: 'image/png', buffer: icon });
    await page.setInputFiles('input[data-door="sound"]', { name: 'son.mp3', mimeType: 'audio/mpeg', buffer: sound });
    await page.waitForSelector('[data-scene-player]', { timeout: 8000 });
    await twoFrames(page);

    const stageBox = await readBox(page, PLATEAU_SELECTOR);
    check(stageBox !== null, `${tag} : aucune carte [data-scene-stage]`);
    if (stageBox !== null) {
      const inner = { x: stageBox.x + 4, y: stageBox.y + 4, width: Math.max(1, stageBox.width - 8), height: Math.max(1, stageBox.height - 8) };
      const uniques = await pixelSpread(page, inner);
      check(uniques > 4, `${tag} : la carte ne peint que ${uniques} teinte(s) distincte(s) — le moteur ne semble rien avoir chargé`);
    }
    check(
      await page.evaluate(() => document.querySelector('[data-story-studio-sound]') !== null),
      `${tag} : aucun <audio> pour le son de fond posé`,
    );
    check(
      (await page.evaluate(() => document.querySelector('[data-asset-phase="ready"]')?.textContent)) !== undefined,
      `${tag} : la montée fixtures devrait aboutir « Prêt »`,
    );

    /* ── 3. la carte est 9:16, CENTRÉE dans son plateau ─────────────────── */
    const mesure = await measureCard(page);
    check(mesure !== null && mesure.plateau !== null, `${tag} : plateau introuvable`);
    if (mesure !== null && mesure.plateau !== null) {
      const { carte, plateau } = mesure;
      const rapport = carte.width / carte.height;
      check(Math.abs(rapport - 9 / 16) <= 0.01, `${tag} : carte de rapport ${round(rapport)} — attendu 9:16`);
      const cxCarte = carte.x + carte.width / 2;
      const cyCarte = carte.y + carte.height / 2;
      const cxPlateau = plateau.x + plateau.width / 2;
      const cyPlateau = plateau.y + plateau.height / 2;
      check(
        Math.abs(cxCarte - cxPlateau) <= 1 && Math.abs(cyCarte - cyPlateau) <= 1,
        `${tag} : carte centrée en (${round(cxCarte)}, ${round(cyCarte)}) — plateau (${round(cxPlateau)}, ${round(cyPlateau)})`,
      );
      measures[`${viewport.width}.carte`] = [round(carte.x), round(carte.y), round(carte.width), round(carte.height)];
      const ecran = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      const haut = await readBox(page, '[data-story-studio-top]');
      const socle = await readBox(page, '[data-story-studio-bottom]');
      check(
        Math.abs(plateau.x) <= 1 && Math.abs(plateau.width - ecran.width) <= 1,
        `${tag} : la zone de la scène prend toute la largeur (${JSON.stringify({ plateau, ecran })})`,
      );
      check(
        haut !== null && socle !== null && Math.abs(plateau.y - (haut.y + haut.height)) <= 1 && Math.abs(plateau.y + plateau.height - socle.y) <= 1,
        `${tag} : la zone de la scène s'étend ENTRE la barre haute et le socle (${JSON.stringify({ haut, plateau, socle })})`,
      );
      check(
        haut !== null && socle !== null && carte.y >= haut.y + haut.height - 1 && carte.y + carte.height <= socle.y + 1,
        `${tag} : ni la barre haute ni le socle ne se posent sur la carte (${JSON.stringify({ haut, carte, socle })})`,
      );
    }
    const flottants = await page.evaluate(() =>
      ['[data-story-studio-rail="leading"]', '[data-story-studio-rail="trailing"]'].map((sel) => {
        const el = document.querySelector(sel);
        return { sel, position: el === null ? null : getComputedStyle(el).position };
      }),
    );
    check(flottants.every((f) => f.position === 'absolute'), `${tag} : les deux rails flottent sur la scène — ${JSON.stringify(flottants)}`);
    check(
      await page.evaluate(() => document.querySelector('[data-story-studio-floor] img') !== null),
      `${tag} : un fond image posé doit peindre le sol de la scène`,
    );
    /* LE SOL DU COMPOSITE (#8425) : dans un vrai navigateur, le rendu réduit
       de la scène se hache (canvas hors écran, `blob:` de même origine) —
       le sol quitte l'image de fond pour le hash du RÉSULTAT. */
    const solHache = await page
      .waitForSelector('[data-story-studio-floor="hash"]', { timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    check(solHache, `${tag} : le sol doit être peint du thumbhash du COMPOSITE de la scène ([data-story-studio-floor="hash"])`);

    /* ── 4. cinq cibles ≥ 44 px ──────────────────────────────────────────── */
    /* « Retirer le fond » est un geste du RAIL des outils du fond (#8849,
       l'ancien panneau Cadre retiré) — on l'ouvre pour mesurer. */
    const avantCadre = await targetSizesOf(page, ['[data-story-option="add"]', 'input[data-door="sound"]', '[data-story-publish]', '[data-story-studio-sound-toggle]']);
    const sceneAvant = await readBox(page, '[data-scene-stage]');
    await page.click('[data-story-option="frame"]');
    await page.waitForSelector('[data-story-option="object:remove"]', { timeout: 8000 });
    /* Outils ouverts, le SOCLE cède en fondu sans quitter le flux (lot 6,
       #25401) : la scène 9:16 garde sa taille sous le doigt. */
    await settledMotion(page);
    const socleCede = await page.evaluate(() => {
      const row = document.querySelector('[data-story-socle-row]');
      return row !== null && row.getAttribute('data-studio-chrome') === 'hidden' && row.hasAttribute('inert') && getComputedStyle(row).display !== 'none';
    });
    check(socleCede, `${tag} : outils du fond ouverts, le socle cède en fondu à sa place`);
    const sceneOutil = await readBox(page, '[data-scene-stage]');
    check(
      sceneAvant !== null && sceneOutil !== null && Math.abs(sceneAvant.height - sceneOutil.height) <= 1,
      `${tag} : ouvrir les outils du fond ne change pas la taille de la scène — ${JSON.stringify({ sceneAvant, sceneOutil })}`,
    );
    const tailles = { ...avantCadre, ...(await targetSizesOf(page, ['[data-story-option="object:remove"]'])) };
    await page.click('[data-story-option="background:exit"]');
    for (const [selector, size] of Object.entries(tailles)) {
      // Les `<input type=file>` sont masqués (`sr-only`) : c'est leur `<label>`
      // englobant (`StudioDoorButton`) qui porte la cible visible et cliquable.
      const cible = selector.startsWith('input') ? await readBox(page, `label:has(${selector})`) : size;
      check(
        cible !== null && cible.width >= MIN_TARGET - 0.5 && cible.height >= MIN_TARGET - 0.5,
        `${tag} : cible ${selector} = ${JSON.stringify(cible)} — attendu ≥ ${MIN_TARGET} px`,
      );
    }

    /* ── 5. la saisie est ALIGNÉE sur ce qu'elle fait peindre (défaut 1) ─── */
    const alignmentCases = [
      ['une ligne', 'Bonjour'],
      ['un texte long', 'Un texte suffisamment long pour forcer plusieurs lignes dans le moteur partagé et dans la saisie transparente qui le recouvre.'],
    ];
    for (const [label, text] of alignmentCases) {
      await writeAsAuthor(page, text, tag);
      // Le premier texte POSÉ rebondit (`studioRebound`, scale 0,92 → 1, #25401)
      // sur le corps de l'objet, jamais sur la saisie : mesurée en vol, la boîte
      // peinte est plus petite que sa mise en page (37,18 px pour 39 en CI).
      // L'alignement est une loi du REPOS — elle se lit au terme du rebond.
      await settledMotion(page);
      const alignement = await page.evaluate(() => {
        const textarea = document.querySelector('#story-studio-text');
        const peint = document.querySelector('[data-scene-text]');
        if (textarea === null || peint === null) return null;
        const t = textarea.getBoundingClientRect();
        const p = peint.getBoundingClientRect();
        return {
          top: t.top,
          height: t.height,
          peintTop: p.top,
          peintHeight: p.height,
          scrollHeight: textarea.scrollHeight,
          clientHeight: textarea.clientHeight,
        };
      });
      check(alignement !== null, `${tag} : [data-scene-text] introuvable pour « ${label} »`);
      if (alignement !== null) {
        check(
          Math.abs(alignement.top - alignement.peintTop) <= 1,
          `${tag} : (${label}) haut de la saisie ${round(alignement.top)} — texte peint ${round(alignement.peintTop)}`,
        );
        check(
          Math.abs(alignement.height - alignement.peintHeight) <= 1,
          `${tag} : (${label}) hauteur de la saisie ${round(alignement.height)} — texte peint ${round(alignement.peintHeight)}`,
        );
        check(
          alignement.scrollHeight - alignement.clientHeight <= 1,
          `${tag} : (${label}) la saisie défile en interne (scrollHeight ${alignement.scrollHeight} / clientHeight ${alignement.clientHeight})`,
        );
      }
    }

    /* ── 6. un texte tapé SURVIT à un rechargement (brouillon) ──────────── */
    await writeAsAuthor(page, 'Recette du gate', tag);
    await page.waitForTimeout(50); // l'effet qui persiste le brouillon n'est pas synchrone au frappé.
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
    const texteRelu = await page.evaluate(() => document.querySelector('#story-studio-text')?.value ?? null);
    check(texteRelu === 'Recette du gate', `${tag} : le texte du brouillon n'a pas survécu au rechargement — « ${texteRelu} »`);

    /* ── 8. L'AUDIENCE SE CHOISIT ET VOYAGE (#7683) ──────────────────────── */
    const readAudience = () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-story-audience]');
        return el === null ? null : { value: el.getAttribute('data-audience-value'), source: el.getAttribute('data-audience-source') };
      });
    const pastilleBox = await readBox(page, '[data-story-audience]');
    check(
      pastilleBox !== null && pastilleBox.width >= MIN_TARGET - 0.5 && pastilleBox.height >= MIN_TARGET - 0.5,
      `${tag} : la pastille d'audience [data-story-audience] = ${JSON.stringify(pastilleBox)} — attendu ≥ ${MIN_TARGET} px`,
    );
    const defaultAudience = await readAudience();
    check(
      defaultAudience !== null && defaultAudience.value === 'FRIENDS' && defaultAudience.source === 'default',
      `${tag} : une story sans audience choisie doit dire FRIENDS/default — ${JSON.stringify(defaultAudience)}`,
    );
    const footerFit = await page.evaluate(() => {
      const hint = document.querySelector('[data-story-studio-socle-card] p');
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        hint: hint === null ? null : hint.getBoundingClientRect().width,
        viewport: innerWidth,
      };
    });
    check(footerFit.overflow <= 0, `${tag} : la page déborde horizontalement de ${footerFit.overflow} px avec la pastille`);
    check(footerFit.hint === null, `${tag} : au repos, le socle d'une story se tait comme celui d'iOS (#25401) — ${JSON.stringify(footerFit)}`);
    if (CAPTURES !== undefined) await page.screenshot({ path: join(CAPTURES, `audience-${colorScheme}-${viewport.width}x${viewport.height}-chip.png`) });

    await page.click('[data-story-audience]');
    await page.waitForSelector('dialog[open] [data-audience-choice]', { timeout: 8000 });
    await auRepos(page);
    const sheet = await page.evaluate(() =>
      Array.from(document.querySelectorAll('dialog[open] [data-audience-choice]')).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          value: el.getAttribute('data-audience-choice'),
          disabled: el.getAttribute('aria-disabled'),
          current: el.getAttribute('aria-current'),
          caption: el.querySelector('[data-audience-caption]')?.textContent ?? '',
          height: r.height,
        };
      }),
    );
    check(
      JSON.stringify(sheet.map((row) => row.value)) === JSON.stringify(['PUBLIC', 'COMMUNITY', 'ACQUAINTANCES', 'FRIENDS', 'CLOSE', 'BLOOD', 'EXCEPT', 'ONLY', 'PRIVATE']),
      `${tag} : les neuf audiences, dans l'ordre iOS — reçu ${JSON.stringify(sheet.map((row) => row.value))}`,
    );
    for (const row of sheet) {
      check(row.height >= MIN_TARGET - 0.5, `${tag} : la rangée ${row.value} mesure ${round(row.height)} px — attendu ≥ ${MIN_TARGET}`);
      const refused = row.value === 'ONLY' || row.value === 'EXCEPT';
      check(
        (row.disabled === 'true') === refused && row.caption.trim() !== '',
        `${tag} : ${row.value} doit être ${refused ? 'grisé AVEC sa raison' : 'choisissable avec son sous-titre'} — ${JSON.stringify(row)}`,
      );
    }
    check(
      JSON.stringify(sheet.filter((row) => row.current === 'true').map((row) => row.value)) === '["FRIENDS"]',
      `${tag} : rien choisi, la rangée courante de la feuille doit être le défaut FRIENDS — ${JSON.stringify(sheet.map((row) => [row.value, row.current]))}`,
    );
    check(
      await page.evaluate(() => document.querySelector('dialog[open] [data-audience-scope]') !== null),
      `${tag} : la note de portée [data-audience-scope] manque à la feuille`,
    );
    if (CAPTURES !== undefined) await page.screenshot({ path: join(CAPTURES, `audience-${colorScheme}-${viewport.width}x${viewport.height}-sheet.png`) });

    // COMMUNITY, pas FRIENDS : le défaut d'une story EST FRIENDS — un témoin
    // de mémoire posé sur la valeur par défaut ne pourrait pas rougir.
    await page.click('dialog[open] [data-audience-choice="COMMUNITY"]');
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 4000 });
    const chosenAudience = await readAudience();
    check(
      chosenAudience !== null && chosenAudience.value === 'COMMUNITY' && chosenAudience.source === 'chosen',
      `${tag} : choisir « Communautés » doit se lire sur la pastille — ${JSON.stringify(chosenAudience)}`,
    );

    await page.click('[data-publish-kind-toggle]');
    await page.waitForSelector('[data-publish-kind-menu]', { timeout: 4000 });
    const menuFit = await page.evaluate(() => {
      const menu = document.querySelector('[data-publish-kind-menu]')?.getBoundingClientRect();
      const capsule = document.querySelector('[data-publish-split]')?.getBoundingClientRect();
      const lines = Array.from(document.querySelectorAll('[data-publish-kind-menu] [data-publish-kind-audience]')).map((n) => n.textContent);
      return menu === undefined || capsule === undefined
        ? null
        : { menuTop: menu.top, menuBottom: menu.bottom, capsuleTop: capsule.top, capsuleBottom: capsule.bottom, lines };
    });
    check(
      menuFit !== null && (menuFit.menuBottom <= menuFit.capsuleTop + 0.5 || menuFit.menuTop >= menuFit.capsuleBottom - 0.5) && menuFit.menuTop >= 0,
      `${tag} : le menu « Publier comme » recouvre la capsule qui l'ouvre — ${JSON.stringify(menuFit)}`,
    );
    check(menuFit !== null && menuFit.lines.length === 0, `${tag} : une audience choisie, déjà dite par la pastille, ne se répète pas dans le menu (#25401) — ${JSON.stringify(menuFit)}`);
    await page.keyboard.press('Escape');

    // L'effet qui persiste le brouillon n'est pas synchrone au choix : on
    // attend le FAIT (le brouillon porte l'audience), jamais un délai.
    await page.waitForFunction(
      (key) => (localStorage.getItem(key) ?? '').includes('"visibility":"COMMUNITY"'),
      `meeshy.draft.story.${viewerId}`,
      { timeout: 4000 },
    );
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
    const reloadedAudience = await readAudience();
    check(
      reloadedAudience !== null && reloadedAudience.value === 'COMMUNITY' && reloadedAudience.source === 'chosen',
      `${tag} : l'audience choisie n'a pas survécu au rechargement — ${JSON.stringify(reloadedAudience)}`,
    );

    // LE CRITÈRE : publier, puis ROUVRIR le studio — le brouillon est purgé
    // (texte vide), la mémoire du lecteur ne l'est pas.
    await page.waitForSelector('[data-story-publish]:not([disabled])', { timeout: 8000 });
    await page.click('[data-story-publish]');
    await page.waitForURL((url) => url.pathname === '/stories', { timeout: 8000 });
    await page.goto(`${BASE}/stories/new`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
    const afterPublish = await page.evaluate(() => {
      const el = document.querySelector('[data-story-audience]');
      return {
        value: el?.getAttribute('data-audience-value') ?? null,
        source: el?.getAttribute('data-audience-source') ?? null,
        text: document.querySelector('#story-studio-text')?.value ?? null,
      };
    });
    check(
      afterPublish.value === 'COMMUNITY' && afterPublish.source === 'chosen' && afterPublish.text === '',
      `${tag} : rouvert après publication, le studio doit avoir purgé le brouillon et relu la mémoire (COMMUNITY/chosen, texte vide) — ${JSON.stringify(afterPublish)}`,
    );

    /* ── LE MODE ANIMÉ (#8415, #8516) : la pastille ouvre la frise, le couloir
       gauche se retire et le rail droit ne garde que « Temps », la tête de
       lecture AVANCE sur l'horloge du moteur ; « Temps » range la frise d'une
       scène qui reste animée ; éteindre Animé rend la scène statique. ───── */
    await writeAsAuthor(page, 'Animé', tag);
    await page.click('[data-story-animated]');
    await page.waitForSelector('[data-story-timeline] [data-story-track]', { timeout: 8000 });
    const avant = await page.evaluate(() => document.querySelector('[data-story-timeline-head]')?.style.left ?? null);
    // Une CONDITION, jamais un délai fixe : la tête doit quitter sa position.
    await page
      .waitForFunction((depart) => {
        const left = document.querySelector('[data-story-timeline-head]')?.style.left ?? null;
        return left !== null && left !== depart && left !== '0%';
      }, avant, { timeout: 4000 })
      .catch(() => undefined);
    const railDroit = () =>
      page.evaluate(() => [...document.querySelectorAll('[data-story-studio-rail="trailing"] [data-story-option]')].map((tile) => tile.getAttribute('data-story-option')));
    const anime = await page.evaluate(() => ({
      tete: document.querySelector('[data-story-timeline-head]')?.style.left ?? null,
      couloir: document.querySelector('[data-story-studio-rail="leading"]') !== null,
      pistes: document.querySelectorAll('[data-story-track]').length,
      publier: document.querySelector('[data-story-publish]') !== null,
      unite: document.querySelector('[data-story-timeline-duration]')?.parentElement?.textContent ?? null,
    }));
    const friseRail = await railDroit();
    check(
      !anime.couloir && JSON.stringify(friseRail) === '["time"]' && anime.pistes >= 1 && anime.publier,
      `${tag} : frise ouverte, couloir retiré, seul « Temps » au rail droit, une piste par objet, Publier gardé — ${JSON.stringify({ ...anime, friseRail })}`,
    );
    check(avant !== anime.tete && anime.tete !== '0%', `${tag} : la tête de lecture doit avancer pendant la lecture (${avant} → ${anime.tete})`);
    check(/ s \/ .* s$/.test(anime.unite ?? ''), `${tag} : le compteur de la frise porte son unité — « ${anime.unite} »`);
    /* « Temps » range la frise ; la scène RESTE animée, les deux rails reviennent. */
    await page.click('[data-story-option="time"]');
    const range = await page.evaluate(() => ({
      frise: document.querySelector('[data-story-timeline]') !== null,
      anime: document.querySelector('[data-story-animated]')?.getAttribute('aria-pressed') ?? null,
      rails: document.querySelectorAll('[data-story-studio-rail]').length,
      ajoutEnHaut: document.querySelector('[data-story-studio-top] [data-story-option="add-page"]') !== null,
    }));
    const railRange = await railDroit();
    check(
      // #8713 : « Temps » au pied de la colonne droite, AU-DESSUS d'annuler ; le
      // (+) de scène a quitté les rails pour la barre haute.
      !range.frise &&
        range.anime === 'true' &&
        range.rails === 2 &&
        railRange.includes('time') &&
        railRange.indexOf('time') < railRange.indexOf('undo') &&
        !railRange.includes('add-page') &&
        range.ajoutEnHaut,
      `${tag} : « Temps » range la frise d'une scène qui reste animée, rails rendus dans l'ordre d'iOS — ${JSON.stringify({ ...range, railRange })}`,
    );
    /* Éteindre Animé : la scène redevient STATIQUE — plus de « Temps ». */
    await page.click('[data-story-animated]');
    check(
      await page.evaluate(
        () =>
          document.querySelector('[data-story-timeline]') === null &&
          document.querySelector('[data-story-animated]')?.getAttribute('aria-pressed') === 'false' &&
          document.querySelector('[data-story-option="time"]') === null &&
          document.querySelectorAll('[data-story-studio-rail]').length === 2,
      ),
      `${tag} : éteindre Animé rend la scène statique (ni frise, ni « Temps »), les deux rails présents`,
    );

    check(pageErrors.length === 0, `${tag} : erreurs de page — ${pageErrors.join(' | ')}`);
    await context.close();

    /* ── 9. PLUSIEURS PAGES DE MÉDIAS, ET LEUR AGENCEMENT (#7684) ────────── */
    const pagesViewerId = 'b'.repeat(24);
    const pagesContext = await browser.newContext({ colorScheme, locale: 'fr-FR', viewport, serviceWorkers: 'block' });
    await pagesContext.addInitScript((session) => localStorage.setItem('meeshy.session', session), seedSession(pagesViewerId));
    const pagesPage = await pagesContext.newPage();
    const pagesErrors = [];
    pagesPage.on('pageerror', (e) => pagesErrors.push(String(e)));

    await pagesPage.goto(`${BASE}/posts/new`, { waitUntil: 'load' });
    await pagesPage.waitForSelector('[data-story-studio]', { timeout: 8000 });

    /* (a) UNE page : aucun rail, et la ligne Post ne déplie rien (loi 4). */
    await addMedia(pagesPage, { name: 'page1.png', mimeType: 'image/png', buffer: icon });
    await pagesPage.waitForSelector('[data-asset-phase="ready"]', { timeout: 8000 });
    // Mesurée AVEC le média posé : la ligne du pied qui le décrit existe aussi
    // sur chaque page suivante — seule l'apparition du rail peut alors bouger
    // la scène.
    const stageBefore = await readBox(pagesPage, PLATEAU_SELECTOR);
    check(
      await pagesPage.evaluate(() => document.querySelector('[data-story-studio-page-rail]') === null),
      `${tag} : le rail des pages ne doit PAS exister avec une seule page (loi 4)`,
    );
    await pagesPage.click('[data-publish-kind-toggle]');
    await pagesPage.waitForSelector('[data-publish-kind-menu]', { timeout: 4000 });
    check(
      await pagesPage.evaluate(() => document.querySelector('[data-publish-kind-choice="POST"]')?.hasAttribute('aria-haspopup') === false),
      `${tag} : un post d'UNE page n'offre aucun sous-menu de disposition (loi 4)`,
    );
    await pagesPage.keyboard.press('Escape');

    /* (b) TROIS images, une par page ⇒ trois tuiles, la dernière courante. */
    for (const name of ['page2.png', 'page3.png']) {
      await pagesPage.click('[data-story-option="add-page"]');
      await pagesPage.waitForFunction((n) => document.querySelectorAll('[data-story-studio-page]').length === n, name === 'page2.png' ? 2 : 3, { timeout: 8000 });
      await addMedia(pagesPage, { name, mimeType: 'image/png', buffer: icon });
      await pagesPage.waitForSelector('[data-asset-phase="ready"]', { timeout: 8000 });
    }
    await auRepos(pagesPage);
    await settledMotion(pagesPage);
    const rail = await pagesPage.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      const tiles = Array.from(document.querySelectorAll('[data-story-studio-page]'));
      const del = document.querySelector('[data-story-studio-page-delete]');
      return {
        tiles: tiles.map((el) => ({ ...box(el), current: el.getAttribute('aria-current') === 'true', id: el.getAttribute('data-story-studio-page') })),
        del: del === null ? null : box(del),
        stageCurrent: document.querySelector('[data-scene-stage]')?.getAttribute('data-story-studio-current-page') ?? null,
      };
    });
    check(rail.tiles.length === 3, `${tag} : trois images posées sur trois pages ⇒ trois tuiles, vu ${rail.tiles.length}`);
    check(rail.tiles[2]?.current === true, `${tag} : la page créée en dernier doit être la page courante`);
    for (const tile of rail.tiles) {
      check(tile.width >= MIN_TARGET - 0.5 && tile.height >= MIN_TARGET - 0.5, `${tag} : une tuile de page doit être une cible de 44×44 — ${JSON.stringify(tile)}`);
    }
    check(
      rail.del !== null && rail.del.width >= MIN_TARGET - 0.5 && rail.del.height >= MIN_TARGET - 0.5,
      `${tag} : la corbeille de page doit atteindre 44×44 px — ${JSON.stringify(rail.del)}`,
    );
    const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
    check(
      rail.del !== null && rail.tiles.every((tile) => !overlaps(rail.del, tile)),
      `${tag} : la corbeille ne recouvre aucune tuile — un tap sur la scène courante ne doit jamais la supprimer — ${JSON.stringify(rail)}`,
    );
    const stageAfter = await readBox(pagesPage, PLATEAU_SELECTOR);
    check(
      stageBefore !== null && stageAfter !== null && Math.abs(stageBefore.height - stageAfter.height) <= 0.5,
      `${tag} : le rail apparaît dans la barre haute — la scène ne change pas de hauteur (${JSON.stringify({ stageBefore, stageAfter })})`,
    );
    if (CAPTURES !== undefined) await pagesPage.screenshot({ path: join(CAPTURES, `pages-${colorScheme}-${viewport.width}x${viewport.height}-rail.png`) });

    /* (c) le tap sur la tuile 1 change la scène courante — et elle PEINT. */
    await pagesPage.click(`[data-story-studio-page="${rail.tiles[0]?.id}"]`);
    await pagesPage.waitForFunction(
      (id) => document.querySelector('[data-scene-stage]')?.getAttribute('data-story-studio-current-page') === id,
      rail.tiles[0]?.id,
      { timeout: 4000 },
    );
    check(
      await pagesPage.evaluate((id) => document.querySelector(`[data-story-studio-page="${id}"]`)?.getAttribute('aria-current') === 'true', rail.tiles[0]?.id),
      `${tag} : la tuile tapée devient la scène courante`,
    );
    await pagesPage.waitForSelector('[data-scene-player]', { timeout: 8000 });
    await twoFrames(pagesPage);
    const pageStage = await readBox(pagesPage, PLATEAU_SELECTOR);
    if (pageStage !== null) {
      const inner = { x: pageStage.x + 4, y: pageStage.y + 4, width: Math.max(1, pageStage.width - 8), height: Math.max(1, pageStage.height - 8) };
      check((await pixelSpread(pagesPage, inner)) > 4, `${tag} : la scène de la page 1 ne peint rien`);
    }

    /* (d) le menu ▾ : Post DÉPLIE ses cinq agencements (ordre iOS), chacun
       une cible ≥ 44 px, le menu reste dans l'écran et ne recouvre pas sa
       capsule ; le RÉEL est choisissable (trois images). */
    await pagesPage.click('[data-publish-kind-toggle]');
    await pagesPage.waitForSelector('[data-publish-kind-menu]', { timeout: 4000 });
    check(
      await pagesPage.evaluate(() => document.querySelector('[data-publish-kind-choice="POST"]')?.getAttribute('aria-haspopup') === 'menu'),
      `${tag} : à plusieurs pages, la ligne Post porte un sous-menu (aria-haspopup="menu")`,
    );
    check(
      await pagesPage.evaluate(() => document.querySelector('[data-publish-kind-choice="REEL"]')?.getAttribute('aria-disabled') === 'false'),
      `${tag} : trois images ⇒ le réel devient choisissable (qualifiesAsReel)`,
    );
    await pagesPage.click('[data-publish-kind-choice="POST"]');
    await pagesPage.waitForSelector('[data-publish-layout-choice="sine"]', { timeout: 4000 });
    await twoFrames(pagesPage);
    await settledMotion(pagesPage);
    /* Le menu se lit AU REPOS : son entrée glisse encore de quelques dixièmes de pixel deux images
       après son apparition, et la comparaison clair / sombre ci-dessous rougissait au hasard des runs. */
    const layoutMenu = (await waitForValueSettled(pagesPage, () => {
      const menu = document.querySelector('[data-publish-kind-menu]');
      const capsule = document.querySelector('[data-publish-split]')?.getBoundingClientRect();
      const rows = Array.from(document.querySelectorAll('[data-publish-layout-choice]')).map((el) => ({
        mode: el.getAttribute('data-publish-layout-choice'),
        height: el.getBoundingClientRect().height,
      }));
      const r = menu?.getBoundingClientRect();
      return r === undefined || capsule === undefined
        ? null
        : { menuTop: r.top, menuBottom: r.bottom, capsuleTop: capsule.top, capsuleBottom: capsule.bottom, innerHeight, rows };
    })) ?? null;
    check(
      layoutMenu !== null && layoutMenu.rows.map((row) => row.mode).join(',') === 'carousel,reel,hero,wave,sine',
      `${tag} : les cinq agencements, dans l'ordre iOS (ComposerMosaicChoice.ordered) — ${JSON.stringify(layoutMenu?.rows)}`,
    );
    check(
      layoutMenu !== null && layoutMenu.rows.every((row) => row.height >= MIN_TARGET - 0.5),
      `${tag} : chaque ligne d'agencement est une cible ≥ 44 px — ${JSON.stringify(layoutMenu?.rows)}`,
    );
    check(
      layoutMenu !== null &&
        layoutMenu.menuTop >= 0 &&
        layoutMenu.menuBottom <= layoutMenu.innerHeight + 0.5 &&
        (layoutMenu.menuBottom <= layoutMenu.capsuleTop + 0.5 || layoutMenu.menuTop >= layoutMenu.capsuleBottom - 0.5),
      `${tag} : le menu déplié reste dans l'écran et ne recouvre pas la capsule — ${JSON.stringify(layoutMenu)}`,
    );
    if (layoutMenu !== null) measures[`${viewport.width}.layoutMenu`] = [round(layoutMenu.menuTop), round(layoutMenu.menuBottom), layoutMenu.rows.length];
    measures[`${viewport.width}.rail`] = rail.tiles.map((tile) => [round(tile.x), round(tile.y), round(tile.width), round(tile.height)]);
    if (CAPTURES !== undefined) await pagesPage.screenshot({ path: join(CAPTURES, `pages-${colorScheme}-${viewport.width}x${viewport.height}-menu.png`) });
    await pagesPage.keyboard.press('Escape');

    /* (e) rechargé, le brouillon garde ses trois pages et la page courante. */
    await pagesPage.waitForFunction(
      (key) => (localStorage.getItem(key) ?? '').includes('"schema":2'),
      `meeshy.draft.story.${pagesViewerId}`,
      { timeout: 4000 },
    );
    await pagesPage.reload({ waitUntil: 'load' });
    await pagesPage.waitForFunction(() => document.querySelectorAll('[data-story-studio-page]').length === 3, undefined, { timeout: 8000 });
    check(
      await pagesPage.evaluate((id) => document.querySelector(`[data-story-studio-page="${id}"]`)?.getAttribute('aria-current') === 'true', rail.tiles[0]?.id),
      `${tag} : rechargé, le brouillon rend ses trois pages ET la page courante`,
    );

    /* (f) Post › « Une grande, les autres à côté » s'ARME au chevron sans
       publier ; seul Publier envoie (maquette plein écran, #8281). */
    await pagesPage.click('[data-publish-kind-toggle]');
    await pagesPage.click('[data-publish-kind-choice="POST"]');
    await pagesPage.click('[data-publish-layout-choice="hero"]');
    check(
      new URL(pagesPage.url()).pathname !== '/feed' &&
        (await pagesPage.getAttribute('[data-story-publish]', 'data-publish-kind')) === 'POST',
      `${tag} : choisir une disposition au chevron publie au lieu d'armer la capsule`,
    );
    await pagesPage.click('[data-story-publish]');
    await pagesPage.waitForURL((url) => url.pathname.startsWith('/feed'), { timeout: 8000 });

    check(pagesErrors.length === 0, `${tag} : erreurs de page (plusieurs pages) — ${pagesErrors.join(' | ')}`);
    await pagesContext.close();
  }
  return measures;
}

/**
 * Compare deux relevés de géométrie à la tolérance de sous-pixel du fichier
 * (`± 0.5`, l'idiome qu'il emploie déjà douze fois, dont trois lignes au-dessus
 * de ce site).
 *
 * `JSON.stringify(clair) === JSON.stringify(sombre)` tranchait sur l'arrondi du
 * moteur de rendu : le haut de `320.layoutMenu` a été mesuré 52.58, 52.38 et
 * 52.23 selon la passe, sur un code INCHANGÉ, et l'accusation changeait de clé
 * d'une passe à l'autre (#18664). La HAUTEUR du menu, elle, ne bougeait pas
 * (446.00 des deux côtés) : ce n'est pas le thème qui déplace la mise en page,
 * c'est la position absolue qui est bruitée.
 *
 * Ce que la garde continue d'exiger, et qui est l'invariant de produit : mêmes
 * clés, mêmes longueurs, mêmes valeurs non numériques, et chaque nombre à moins
 * d'un demi-pixel. Une vraie divergence de thème — une bordure, une graisse,
 * une taille de police — déplace d'au moins 1 px et rougit toujours.
 */
const SUBPIXEL = 0.5;

const sameGeometry = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= SUBPIXEL;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => sameGeometry(value, b[index]));
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const clefsA = Object.keys(a).sort();
    const clefsB = Object.keys(b).sort();
    if (JSON.stringify(clefsA) !== JSON.stringify(clefsB)) return false;
    return clefsA.every((clef) => sameGeometry(a[clef], b[clef]));
  }
  return a === b;
};

const clair = await runScheme('light');
const sombre = await runScheme('dark');
check(
  sameGeometry(clair, sombre),
  `clair et sombre ne rendent pas la même géométrie (au-delà de ${SUBPIXEL} px) — clair ${JSON.stringify(clair)} / sombre ${JSON.stringify(sombre)}`,
);

/**
 * ── 10. UNE STORY DE PLUSIEURS PAGES PART EN AUTANT DE STORIES (#7707) ──
 *
 * Le canal `.scene` (`studioPublishPlan`, miroir `ComposerPublishChannel.
 * swift:79-104`) : trois pages ⇒ trois `POST /api/v1/posts`, jamais un refus
 * (`story-with-several-pages`, retiré). Sous fixtures, chaque publication
 * s'enregistre dans le registre d'onglet (`recordFixtureStory`,
 * `stories-publish.ts`) que `loadStoryTray` sert devant le corpus littéral —
 * « Mes stories » (`/stories/mine`) est donc le témoin OBSERVABLE que trois
 * publications sont bien PARTIES, pas seulement que trois requêtes ont été
 * émises.
 */
for (const colorScheme of ['light', 'dark']) {
  const tag = `[stories #7707 ${colorScheme}]`;
  const storiesViewerId = 'd'.repeat(24);
  const context = await browser.newContext({ colorScheme, locale: 'fr-FR', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript((session) => localStorage.setItem('meeshy.session', session), seedSession(storiesViewerId));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // Le baseline (le corpus fixtures porte déjà `st-mienne`, une story de
  // VIEWER_ID) se mesure AVANT de publier, sur CETTE page — un `page.goto`
  // plus tard viderait le registre d'onglet (`recordFixtureStory`).
  await page.goto(`${BASE}/stories/mine`, { waitUntil: 'load' });
  await page.waitForSelector('[data-my-stories-list], [data-my-stories-empty]', { timeout: 8000 });
  const myStoryIds = () => page.evaluate(() => [...document.querySelectorAll('[data-my-stories-list] li[data-my-story]')].map((li) => li.getAttribute('data-my-story')));
  const baseline = await myStoryIds();

  await page.click('header a');
  await page.waitForURL((url) => url.pathname === '/chats', { timeout: 8000 });
  await page.waitForSelector('[data-self-create]', { timeout: 8000 });
  await page.click('[data-self-create]');
  await page.waitForURL((url) => url.pathname === '/stories/new', { timeout: 8000 });
  await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
  await writeAsAuthor(page, 'Une', tag);
  for (const [text, count] of [
    ['Deux', 2],
    ['Trois', 3],
  ]) {
    await page.click('[data-story-option="add-page"]');
    await page.waitForFunction((n) => document.querySelectorAll('[data-story-studio-page]').length === n, count, { timeout: 8000 });
    await writeAsAuthor(page, text, tag);
  }
  check(
    await page.evaluate(() => document.querySelector('[data-publish-refusal]') === null),
    `${tag} : une story de plusieurs pages ne doit plus être refusée (#7707)`,
  );
  await page.waitForSelector('[data-story-publish]:not([disabled])', { timeout: 8000 });

  await page.click('[data-story-publish]');
  await page.waitForURL((url) => url.pathname === '/stories', { timeout: 8000 });

  // Retour à la Lentille PUIS « Mes stories », en navigation CLIENT — jamais
  // un `page.goto` (rechargement), qui viderait le registre fixtures de
  // l'onglet (`recordFixtureStory`, doc-comment `stories-publish.ts`).
  await page.click('header a');
  await page.waitForURL((url) => url.pathname === '/chats', { timeout: 8000 });
  await page.waitForSelector('[data-story-self-open]', { timeout: 8000 });
  await page.click('[data-story-self-open]');
  await page.waitForURL((url) => url.pathname === '/stories/mine', { timeout: 8000 });
  await page.waitForSelector('[data-my-stories-list] li[data-my-story]', { timeout: 8000 });
  const mine = await myStoryIds();
  // Trois RANGÉES de plus, et ce sont les trois publications de CE geste, la
  // plus récente d'abord (`myActiveStories`, `createdAt desc`) — jamais une
  // story d'un autre corpus comptée à leur place. Que la k-ième publication
  // porte la k-ième page se prouve sur le corps des requêtes
  // (`story-compose-pages.test.tsx`), que les fixtures ne transportent pas.
  check(
    mine.length === baseline.length + 3,
    `${tag} : trois pages publiées doivent AJOUTER trois stories à « Mes stories » — vu ${baseline.length} puis ${mine.length}`,
  );
  check(
    JSON.stringify(mine.slice(0, 3)) === JSON.stringify(['fx-story-3', 'fx-story-2', 'fx-story-1']),
    `${tag} : les trois rangées de tête doivent être les trois publications de ce geste, la dernière d'abord — vu ${JSON.stringify(mine.slice(0, 3))}`,
  );

  check(pageErrors.length === 0, `${tag} : erreurs de page — ${pageErrors.join(' | ')}`);
  await context.close();
}

/**
 * ── 11. LA SCÈNE RESPIRE ET RESTE DANS L'ÉCRAN (lot 7, retour porteur
 * 2026-09-28, miroir `ComposerRailGeometry.floatingInset = outerMargin`) ──
 *
 * La carte garde 10 px de chaque côté — la marge des rails, jamais collée au
 * bord — et rien (sol flouté, image en cover) n'élargit la page au-delà de
 * l'écran : aucun défilement horizontal, au repos comme frise ouverte, au
 * téléphone (390) comme au bureau (1280).
 */
const SCENE_BREATH = 10;
for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  const tag = `[respiration ${viewport.width}×${viewport.height}]`;
  const context = await browser.newContext({ colorScheme: 'dark', locale: 'fr-FR', viewport, serviceWorkers: 'block' });
  await context.addInitScript((session) => localStorage.setItem('meeshy.session', session), seedSession('e'.repeat(24)));
  const page = await context.newPage();
  await page.goto(`${BASE}/stories/new`, { waitUntil: 'load' });
  await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
  await addMedia(page, { name: 'fond.png', mimeType: 'image/png', buffer: icon });
  await page.waitForSelector('[data-story-studio-floor] img', { timeout: 8000 });
  await twoFrames(page);
  const geometry = () =>
    page.evaluate(() => {
      const card = document.querySelector('[data-scene-stage]')?.getBoundingClientRect() ?? null;
      return {
        left: card === null ? null : card.left,
        right: card === null ? null : innerWidth - card.right,
        overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
      };
    });
  const rest = await geometry();
  check(
    rest.left !== null && rest.right !== null && rest.left >= SCENE_BREATH - 0.5 && rest.right >= SCENE_BREATH - 0.5,
    `${tag} : la carte doit garder ${SCENE_BREATH} px de chaque côté — ${JSON.stringify(rest)}`,
  );
  check(rest.overflow <= 0, `${tag} : la page déborde de ${rest.overflow} px au repos`);
  const rails = await page.evaluate(() =>
    ['leading', 'trailing'].map((side) => {
      const box = document.querySelector(`[data-story-studio-rail="${side}"]`)?.getBoundingClientRect() ?? null;
      return box === null ? null : side === 'leading' ? box.left : innerWidth - box.right;
    }),
  );
  check(
    rails.every((edge) => edge !== null && edge >= SCENE_BREATH - 0.5),
    `${tag} : les rails partent du même bord que la carte (${SCENE_BREATH} px) — ${JSON.stringify(rails)}`,
  );
  await page.click('[data-story-option="frame"]');
  await page.waitForSelector('[data-story-frame-panel]', { timeout: 8000 });
  await twoFrames(page);
  const framed = await geometry();
  check(framed.overflow <= 0, `${tag} : la page déborde de ${framed.overflow} px panneau Cadre ouvert`);
  await page.click('[data-story-option="background:exit"]');
  // Le calque se pose AVANT d'ouvrir Animé : la frise retire les couloirs.
  await addMedia(page, { name: 'calque.png', mimeType: 'image/png', buffer: icon });
  await page.waitForSelector('[data-scene-object-id="overlay"]', { timeout: 8000 });
  await page.click('[data-story-animated]');
  await page.waitForSelector('[data-story-timeline]', { timeout: 8000 });
  await twoFrames(page);
  const animated = await geometry();
  check(animated.overflow <= 0, `${tag} : la page déborde de ${animated.overflow} px frise ouverte`);
  /* LA FRISE SE RÈGLE À LA MAIN (lot 7) : la poignée de FIN tirée d'un quart
     de piste raccourcit la fenêtre d'un quart de scène ; la barre glissée d'un
     huitième la DÉPLACE d'un huitième, sa durée gardée. */
  await page.click('[data-story-timeline-play]');
  await page.waitForSelector('[data-story-track-bar="overlay"]', { timeout: 8000 });
  const windowOf = () =>
    page.evaluate(() => {
      const track = document.querySelector('[data-story-track="overlay"]');
      return { start: Number(track?.getAttribute('data-story-track-start')), end: Number(track?.getAttribute('data-story-track-end')) };
    });
  const centerOf = (selector) =>
    page.evaluate((sel) => {
      const box = document.querySelector(sel)?.getBoundingClientRect() ?? null;
      return box === null ? null : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, selector);
  const laneWidth = await page.evaluate(() => document.querySelector('[data-story-track-lane]')?.getBoundingClientRect().width ?? 0);
  const drag = async (from, dx) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx / 2, from.y, { steps: 4 });
    await page.mouse.move(from.x + dx, from.y, { steps: 4 });
    await page.mouse.up();
    await twoFrames(page);
  };
  const barCenter = await centerOf('[data-story-track-bar="overlay"]');
  check(barCenter !== null && laneWidth > 0, `${tag} : piste du calque introuvable`);
  if (barCenter !== null && laneWidth > 0) {
    await page.mouse.click(barCenter.x, barCenter.y);
    await page.waitForSelector('[data-story-track-grip="end"]', { timeout: 8000 });
    const before = await windowOf();
    const endGrip = await centerOf('[data-story-track-grip="end"]');
    if (endGrip !== null) await drag(endGrip, -laneWidth / 4);
    const shortened = await windowOf();
    check(
      Math.abs(shortened.start - before.start) <= 0.02 && Math.abs(shortened.end - (before.end - 1.5)) <= 0.1,
      `${tag} : la poignée de fin tirée d'un quart de piste doit ôter 1,5 s — avant ${JSON.stringify(before)}, après ${JSON.stringify(shortened)}`,
    );
    const bar = await centerOf('[data-story-track-bar="overlay"]');
    if (bar !== null) await drag(bar, laneWidth / 8);
    const moved = await windowOf();
    check(
      Math.abs(moved.start - (shortened.start + 0.75)) <= 0.1 && Math.abs(moved.end - moved.start - (shortened.end - shortened.start)) <= 0.02,
      `${tag} : la barre glissée d'un huitième doit se décaler de 0,75 s, durée gardée — avant ${JSON.stringify(shortened)}, après ${JSON.stringify(moved)}`,
    );
  }
  await context.close();
}

/* ── 11. LE SOCLE EN ATTENTE (#25401) ─────────────────────────────────────
 * Hors ligne, publication armée (l'envoi en vol peint la même rangée, sous
 * `data-studio-pending="sending"`, et ne dure qu'un instant en fixtures),
 * publication non envoyée d'une session précédente (intention `failed` semée
 * dans le magasin de l'appareil) et appareil qui ne garde pas les médias :
 * à 320 et 390 px, clair et sombre, plus l'arabe (RTL) aux deux. Le socle ne
 * défile jamais horizontalement, et chaque geste du bandeau (« Retirer »,
 * « Supprimer ») garde sa cible de 44 px. Hors ligne, une seule plaque dit
 * le réseau, même quand une publication non envoyée l'occupe (#25509), et
 * l'invitation de la scène vide ne recouvre pas l'invite d'écriture
 * (#25468) ; armée, la capsule tient sur une ligne de 44 px, d'aplomb avec
 * ✕ et la puce (#25518). Images sous STORY_STUDIO_CAPTURES. */
const seedUnsent = (viewerId) =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('meeshy-send-queue', 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains('jobs')) open.result.createObjectStore('jobs');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('jobs', 'readwrite');
      tx.objectStore('jobs').put({ slots: [], intent: { choice: { kind: 'POST', layout: null }, promoted: false, state: 'failed', keys: [] } }, `studio-outbox.${viewerId}.meta`);
      tx.oncomplete = () => (open.result.close(), resolve(undefined));
      tx.onerror = () => reject(tx.error);
    };
  });

const PENDING_STATES = [
  { name: 'hors-ligne', band: '[data-studio-offline]', gestures: [] },
  { name: 'armee', band: '[data-studio-pending="awaiting"]', gestures: ['[data-studio-cancel-send]'] },
  { name: 'non-envoyee', band: '[data-studio-unsent]', gestures: ['[data-studio-unsent-discard]'] },
  { name: 'non-envoyee-hors-ligne', band: '[data-studio-unsent][data-studio-offline]', gestures: ['[data-studio-unsent-discard]'] },
  { name: 'volatile', band: '[data-studio-volatile]', gestures: [] },
];

for (const { colorScheme, viewport, language } of [
  { colorScheme: 'light', viewport: { width: 320, height: 568 }, language: 'fr' },
  { colorScheme: 'dark', viewport: { width: 320, height: 568 }, language: 'fr' },
  { colorScheme: 'light', viewport: { width: 390, height: 844 }, language: 'fr' },
  { colorScheme: 'dark', viewport: { width: 390, height: 844 }, language: 'fr' },
  { colorScheme: 'light', viewport: { width: 390, height: 844 }, language: 'ar' },
  { colorScheme: 'light', viewport: { width: 320, height: 568 }, language: 'ar' },
]) {
  for (const state of PENDING_STATES) {
    const tag = `[socle ${state.name} ${colorScheme} ${viewport.width}×${viewport.height} ${language}]`;
    const viewerId = 'f'.repeat(24);
    const context = await browser.newContext({ colorScheme, locale: language === 'ar' ? 'ar' : 'fr-FR', viewport, serviceWorkers: 'block', deviceScaleFactor: CAPTURES === undefined ? 1 : 2 });
    await context.addInitScript(
      ({ session, lang }) => {
        localStorage.setItem('meeshy.session', session);
        localStorage.setItem('meeshy.interface-language', lang);
      },
      { session: seedSession(viewerId), lang: language },
    );
    if (state.name === 'volatile') await context.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }));
    const page = await context.newPage();
    if (state.name.startsWith('non-envoyee')) {
      await page.goto(`${BASE}/`, { waitUntil: 'load' });
      await page.evaluate(seedUnsent, viewerId);
    }
    await page.goto(`${BASE}/stories/new`, { waitUntil: 'load' });
    await page.waitForSelector('[data-story-studio]', { timeout: 8000 });
    if (state.name === 'hors-ligne' || state.name === 'non-envoyee-hors-ligne') await context.setOffline(true);
    if (state.name === 'armee') {
      await writeAsAuthor(page, 'En attente du réseau', tag);
      await auRepos(page);
      await page.waitForSelector('[data-story-publish]:not([disabled])', { timeout: 8000 });
      await context.setOffline(true);
      await page.click('[data-story-publish]');
    }
    if (state.name === 'volatile') await addMedia(page, { name: 'fond.png', mimeType: 'image/png', buffer: icon });
    const shown = await page.waitForSelector(state.band, { timeout: 8000 }).then(
      () => true,
      () => false,
    );
    check(shown, `${tag} : le bandeau ${state.band} doit paraître`);
    if (shown) {
      await twoFrames(page);
      await settledMotion(page);
      const measured = await page.evaluate((gestures) => {
        const root = document.scrollingElement ?? document.documentElement;
        const socle = document.querySelector('[data-story-studio-bottom]');
        return {
          pageScroll: root.scrollWidth - root.clientWidth,
          socleScroll: socle === null ? 0 : socle.scrollWidth - socle.clientWidth,
          targets: gestures.map((sel) => {
            const r = document.querySelector(sel)?.getBoundingClientRect() ?? null;
            return { sel, width: r?.width ?? 0, height: r?.height ?? 0 };
          }),
        };
      }, state.gestures);
      check(measured.pageScroll <= 0 && measured.socleScroll <= 0, `${tag} : le socle ne doit pas défiler horizontalement — ${JSON.stringify(measured)}`);
      if (state.name === 'hors-ligne' || state.name === 'non-envoyee-hors-ligne') {
        const invitation = await page.evaluate(() => {
          const box = (node) => {
            if (node === null) return null;
            const r = node.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          };
          const block = box(document.querySelector('[data-story-empty-scene]'));
          const field = document.querySelector('#story-studio-text');
          const prompt = field === null || field.value !== '' ? null : box(field);
          const overlap = block === null || prompt === null ? 0 : Math.max(0, Math.min(block.bottom, prompt.bottom) - Math.max(block.top, prompt.top)) * Math.max(0, Math.min(block.right, prompt.right) - Math.max(block.left, prompt.left));
          return { block, prompt, overlap };
        });
        check(invitation.block !== null && invitation.prompt !== null, `${tag} : la scène vide montre son invitation et l'invite d'écriture — ${JSON.stringify(invitation)}`);
        check(invitation.overlap <= 0, `${tag} : l'invitation de la scène vide ne recouvre pas l'invite d'écriture (#25468) — ${JSON.stringify(invitation)}`);
      }
      if (state.name === 'hors-ligne' || state.name === 'non-envoyee-hors-ligne') {
        const voices = await page.evaluate(() => {
          const rect = (node) => {
            const r = node.getBoundingClientRect();
            return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
          };
          const bands = [...document.querySelectorAll('[data-studio-offline]')];
          const band = bands.length === 1 ? bands[0] : null;
          const pills = [...document.querySelectorAll('.sync-pill')].filter((node) => (node.textContent ?? '').trim() !== '');
          return { band: band === null ? null : rect(band), pills: pills.map((node) => ({ text: node.textContent, rect: rect(node.firstElementChild ?? node) })) };
        });
        console.log(`${tag} voix hors ligne : ${JSON.stringify(voices)}`);
        check(voices.pills.length === 0, `${tag} : hors ligne, le bandeau du studio est la seule voix — la pastille globale se tait (${JSON.stringify(voices)})`);
      }
      if (state.name === 'armee') {
        const publish = await page.evaluate(() => {
          const button = document.querySelector('[data-story-publish]');
          const chip = document.querySelector('[data-story-audience]');
          const word = chip === null ? null : document.getElementById(chip.getAttribute('aria-describedby') ?? '');
          return {
            text: button?.textContent ?? '',
            clipped: button === null ? true : button.scrollWidth > button.clientWidth + 0.5,
            wordShown: word === null ? false : getComputedStyle(word).display !== 'none',
          };
        });
        check(!publish.clipped && publish.text !== '', `${tag} : armée, Publier porte son état entier — ${JSON.stringify(publish)}`);
        check(!publish.wordShown, `${tag} : armée, la puce d'audience cède son mot à Publier — ${JSON.stringify(publish)}`);
        const row = await page.evaluate(() => {
          const r = (sel) => {
            const node = document.querySelector(sel);
            if (node === null) return null;
            const b = node.getBoundingClientRect();
            return { top: b.top, height: b.height, mid: b.top + b.height / 2 };
          };
          return { capsule: r('[data-publish-split]'), cancel: r('[data-studio-cancel-send]'), audience: r('[data-story-audience]') };
        });
        check(
          row.capsule !== null && row.cancel !== null && row.capsule.height <= MIN_TARGET + 0.5 && Math.abs(row.capsule.mid - row.cancel.mid) <= 1 && (row.audience === null || Math.abs(row.audience.mid - row.capsule.mid) <= 1),
          `${tag} : armée, la capsule tient sur une ligne à 44 px et la rangée du socle reste d'aplomb (#25518) — ${JSON.stringify(row)}`,
        );
      }
      for (const target of measured.targets) {
        check(target.width >= MIN_TARGET - 0.5 && target.height >= MIN_TARGET - 0.5, `${tag} : ${target.sel} doit garder une cible de 44 px — ${JSON.stringify(target)}`);
      }
      if (CAPTURES !== undefined) await page.screenshot({ path: join(CAPTURES, `socle-${state.name}-${colorScheme}-${viewport.width}x${viewport.height}-${language}.png`) });
    }
    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`check-story-studio : ${failures.length} échec(s) sur ${invariants} invariants`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `check-story-studio : vert — ${invariants} invariants : aucune capsule Publier sur un brouillon vide, un fond + un son posés font ` +
    'PEINDRE le moteur partagé, la carte est 9:16 centrée dans son plateau aux deux gabarits, cinq cibles ≥ 44 px, la saisie ' +
    'est alignée au pixel près sur ce que le moteur peint (une ligne et un texte long, sans défilement interne), le texte ' +
    'tapé survit à un rechargement, l’audience se choisit et voyage (pastille ≥ 44 px sans débordement, défaut FRIENDS ' +
    'désigné dans la feuille, six audiences dans l’ordre iOS, ONLY/EXCEPT grisés avec leur raison, menu sans recouvrement, ' +
    'choix relu après rechargement ET après publication), et PLUSIEURS PAGES DE MÉDIAS (#7684) : aucun rail ni sous-menu à ' +
    'une page, trois images ⇒ trois tuiles 44×44 dans la barre haute, corbeille 44×44 hors des tuiles, le tap change la ' +
    'scène courante, Post déplie ses cinq agencements (ordre iOS, lignes ≥ 44 px, menu dans l’écran hors de sa capsule), ' +
    'le réel choisissable, le brouillon relu avec ses pages, publication — clair et sombre identiques, et une story de ' +
    'plusieurs pages part en autant de stories (#7707), retrouvées dans « Mes stories ».',
);
