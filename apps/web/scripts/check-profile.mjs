#!/usr/bin/env node
/**
 * LE PROFIL A UN EFFET — et on peut l'atteindre (#6289, #5562).
 *
 * Les témoins `bun test` du lot prouvent les LOIS : la projection et le
 * masquage de `GET /me`, la frontière Zod d'un `PATCH`, l'édition optimiste et
 * son retour arrière, la descente du Prisme après un changement de langue, la
 * recompression bornée. Aucun ne traverse le CÂBLAGE ni la FEUILLE DE STYLE —
 * un bouton « Enregistrer » inerte, une bannière dont le contrôle passe sous un
 * disque flottant, un champ dont le focus s'efface ou une photo qui part
 * entière les laissent tous verts. Ce gate les mesure dans un navigateur réel,
 * sur le `dist` construit (source fixtures : « Awa Diallo », deux langues du
 * Prisme), dans les DEUX schémas et aux deux gabarits de la charte
 * (390 × 844, 320 × 568) :
 *
 *  1. `/me` rend le profil — bannière, avatar, nom, @identifiant, identité,
 *     contact MASQUÉ, trois rangs du Prisme, l'ancienneté sous le nom, Mes
 *     cercles et ses demandes, Mon activité (trois nombres, Ma Légende), Mes
 *     contenus (#18593) — et plus l'écran d'attente ;
 *  2. AU REPOS, chaque contrôle et chaque texte visible retombe sur lui-même à
 *     son centre (`elementFromPoint`) — aucun disque flottant n'en vole un — et
 *     chaque contrôle fait au moins 44 de haut ; les contrôles plus bas se
 *     mesurent une fois amenés au milieu de l'écran ;
 *  3. les textes tiennent AA dans les deux schémas ;
 *  4. « Modifier » ouvre quatre champs dont le COUPLE DE FOCUS tient (les
 *     quatre invariants de `check-field-focus.mjs`, que ce lot ne peut pas
 *     modifier : une branche voisine le tient) ; un nom changé puis
 *     « Enregistrer » se lit AUSSITÔT dans la bannière et dans l'identité ;
 *  5. un rang du Prisme s'ouvre sur la feuille des langues, une langue choisie
 *     s'y inscrit (dans sa langue, `lang=`), et « Retirer » la retire ;
 *  6. une photo de téléphone (4032 × 3024) part RECOMPRESSÉE : les octets
 *     réellement montés sont mesurés, et la photo se peint ;
 *  7. hors ligne, le profil reste lisible, le dit, et ses textes comme ses langues
 *     se modifient encore (#6325) ;
 *  8. aucune erreur de page.
 *
 * SECONDE PASSE (#7083) — `/u/<pseudo>`, LE PROFIL PUBLIC DE QUELQU'UN, dans
 * les MÊMES quatre combinaisons : les trois blocs, le bandeau tapable dont
 * « Messages » et « Traductions » sont ABSENTS (le défaut d'iOS qu'on ne copie
 * pas), le filtre et la pagination MESURÉS À L'EFFET (le nombre de cartes) —
 * et mesurés ENSEMBLE, parce que c'est leur COMBINAISON qui casse : un filtre
 * qui retirerait « Charger plus » laisserait la tuile promettre « 2 Réels »
 * au-dessus d'une liste d'UN, sans aucun geste pour atteindre le second,
 * l'action relationnelle optimiste dans la MÊME image, « Écrire » qui mène à
 * un fil, le refus qui ne répète pas le pseudo demandé, l'atteignabilité et le
 * contraste AA.
 *
 * TROISIÈME PASSE (#7124) — CE QUE VOUS PARTAGEZ DÉJÀ : la section
 * Conversations (l'onglet `listSharedWith` d'iOS) est peinte, chaque rangée
 * est une ADRESSE nommée qui fait 44 de haut, et celle du haut OUVRE VRAIMENT
 * son fil — la loi 4 se mesure à l'effet, jamais à la présence d'un `href`.
 *
 * CE QUE CE GATE NE PEUT PAS PROUVER, et qui doit être dit : le chemin SERVICE
 * WORKER (rechargement à FROID hors ligne). `startDistServer(DIST, {
 * serviceWorker: false })` sert le `dist` SANS coquille. Cette moitié est
 * prouvée par `lib/net/network-only-navigations.test.ts` (la navigation `/u/`
 * revient à la coquille depuis #7083) et par la recette manuelle. Ce qui est
 * mesuré ici est l'autre moitié : hors ligne, la fiche DÉJÀ visitée se repeint
 * depuis le cache persisté et ses gestes d'écriture sont désactivés.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { readTranslated } from './lib/automatic-translation.mjs';
import { launchChromium } from './lib/browser.mjs';
import { checkPlayerBanner } from './lib/check-player-banner.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { chipContrastOf, contrastOf } from './lib/contrast.mjs';
import { reachAtRest, resumeExclusions } from './lib/reach-at-rest.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
/* Le serveur vit dans `lib/` depuis #6988 : celui qui était écrit ici
   repliait TOUT sur `index.html`, y compris un `/assets/*.js` dont la lecture
   échouait — le navigateur rendait alors « Failed to fetch dynamically imported
   module » pour une panne transitoire, sans aucune trace au journal. */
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
const WCAG_AA = 4.5;
/** iOS : `ImageCompressor.compressOffMain(image, maxSizeKB: 500)` pour l'avatar. */
const AVATAR_CEILING = 500_000;

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

/**
 * Le contraste du glyphe d'un bouton du kit sur son remplissage. La composition (opacité de `.kit-btn__fill`,
 * alpha de la couleur, espaces `oklch`/`lab`) n'est pas mesurée ici : quand elle intervient, le témoin rend un
 * MOTIF d'échec qui nomme la valeur lue, jamais un ratio calculé sur les trois premiers nombres.
 */
const glyphOnFillContrastOf = (page, selector) =>
  page.evaluate((sel) => {
    const button = document.querySelector(sel);
    const glyph = button?.querySelector('svg');
    const fill = button?.querySelector('.kit-btn__fill');
    if (!glyph || !fill) return { ratio: null, why: 'glyphe ou remplissage absent' };
    const channels = (value) => {
      const trimmed = value.trim();
      const srgb = trimmed.startsWith('color(srgb ');
      if (!trimmed.startsWith('rgb') && !srgb) return null;
      const numbers = (trimmed.match(/[\d.]+/g) ?? []).map(Number);
      const alpha = trimmed.includes('/') || trimmed.startsWith('rgba') ? numbers[3] ?? 1 : 1;
      if (numbers.length < 3 || alpha < 1) return null;
      return numbers.slice(0, 3).map((v) => (srgb ? v * 255 : v));
    };
    const luminance = ([r, g, b]) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const glyphColor = getComputedStyle(glyph).color;
    const fillColor = getComputedStyle(fill).backgroundColor;
    const fillOpacity = Number(getComputedStyle(fill).opacity);
    const ink = channels(glyphColor);
    const ground = channels(fillColor);
    if (ink === null) return { ratio: null, why: `encre non mesurée (${glyphColor})` };
    if (ground === null) return { ratio: null, why: `remplissage non mesuré (${fillColor})` };
    const ratioOn = (backdrop) => {
      const seen = ground.map((v, i) => v * fillOpacity + backdrop[i] * (1 - fillOpacity));
      const [a, b] = [luminance(ink), luminance(seen)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    };
    const worst = Math.min(ratioOn([255, 255, 255]), ratioOn([0, 0, 0]));
    return { ratio: Math.round(worst * 100) / 100, why: `${glyphColor} sur ${fillColor} à ${fillOpacity}, pire fond` };
  }, selector);

const settled = (page) =>
  page.waitForFunction(
    () =>
      document.getAnimations().every((animation) => {
        const timing = animation.effect?.getComputedTiming();
        return animation.playState !== 'running' || timing === undefined || timing.endTime === Infinity || Number(timing.endTime) > 2_000;
      }),
    null,
    { timeout: 5_000 },
  );

const textOf = (page, selector) => page.$eval(selector, (el) => (el.textContent ?? '').trim()).catch(() => null);

/**
 * LES CIBLES DU RELEVÉ AU REPOS — la mesure elle-même vit dans
 * `lib/reach-at-rest.mjs`, SITE UNIQUE depuis #7040.
 *
 * Ce fichier en portait une copie, comme six autres gates. Toutes ouvraient sur
 * un `visible()` qui RENVOYAIT UN TABLEAU VIDE pour un élément dont le centre
 * sortait du viewport : un contrôle hors cadre ne cassait rien, n'apparaissait
 * nulle part, et le gate restait vert avec un contrôle de moins. Un tel élément
 * est désormais MESURÉ et rendu `ok: false` — et ce qui est légitimement hors
 * cadre (écrêté par un conteneur, déclaré `inert`/`aria-hidden`) s'écarte sous
 * une raison ÉCRITE, comptée par `resumeExclusions()`.
 */
const REACH = {
  controls: 'header a, header button, #contenu a, #contenu button',
  /* L'ancienneté se lit sous le nom depuis #18593 : c'est un texte visible du
     premier écran. Le statut d'envoi de la bannière (#17240) est `sr-only` : un
     texte qu'on ENTEND, jamais qu'on voit, ne se mesure pas au doigt. */
  texts: '#contenu h2, [data-profile-hero] p:not(.sr-only), [data-profile-membership], #contenu section .text-body, #contenu section .text-caption',
};

/**
 * Chaque contrôle du contenu, amené au milieu de l'écran puis mesuré.
 *
 * `enProse` distingue un lien EN LIGNE dans une phrase (`#livraison`,
 * `@kwame-mensah` dans le texte d'une publication) d'une cible autonome. Le
 * plancher de {@link TAP_FLOOR} ne s'applique pas au premier : une ligne de
 * texte fait 18 px, et l'agrandir DÉFORMERAIT la phrase — c'est l'exception
 * « inline » de WCAG 2.5.8, pas une tolérance. L'atteignabilité (`ok`), elle,
 * est mesurée pour TOUS : un lien de prose volé par un disque flottant reste
 * un défaut.
 *
 * `href` sert la SECONDE exception de la même clause — « Equivalent » : une
 * cible sous le plancher est admise quand la MÊME fonction est atteignable par
 * un autre contrôle de la page qui, lui, tient les 44 px. C'est exactement la
 * forme que #7241 a posée : le NOM d'une personne mène où mène son AVATAR, et
 * l'avatar est un carré de 44 px collé à lui. Grandir le nom à 44 px de haut
 * couvrirait l'horodatage au-dessus et le texte en dessous — on remplacerait
 * une cible étroite par une cible qui VOLE ses voisines.
 *
 * **Et l'équivalence se MESURE, elle ne se déclare pas.** Un attribut posé sur
 * le lien dirait qu'un jumeau existe sans l'avoir jamais vu ; le gate cherche
 * donc, dans ce qu'il vient de relever, un contrôle de MÊME `href` qui tient le
 * plancher. Le jour où l'avatar cesse d'être rendu à côté du nom, l'exemption
 * disparaît d'elle-même et ce gate rougit.
 */
const reachScrolled = async (page) => {
  const count = await page.$$eval('#contenu a, #contenu button', (els) => els.length);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(
      await page.evaluate(async (n) => {
        const el = document.querySelectorAll('#contenu a, #contenu button')[n];
        el.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        /* UNE PASTILLE DU KIT PORTE SA CIBLE DANS SON `::before`, élargi au plancher (`--target-min`) :
           le cadre peint fait 36 px, la zone qu'un doigt touche en fait 44. C'est elle qui se mesure.
           La marque de traduction (K51) porte la sienne dans son `::after`. */
        const pseudo = el.classList.contains('kit-chip') ? '::before' : el.classList.contains('kit-translation__toggle') ? '::after' : null;
        const cible = pseudo === null ? 0 : Number.parseFloat(getComputedStyle(el, pseudo).height) || 0;
        return {
          nom: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40),
          ok: hit !== null && (hit === el || el.contains(hit)),
          par: hit === null || hit === el || el.contains(hit) ? null : `${hit.tagName.toLowerCase()}${hit.id === '' ? '' : `#${hit.id}`}.${String(hit.className).slice(0, 60)}`,
          hauteur: Math.max(r.height, cible),
          href: el.getAttribute('href'),
          enProse: el.closest('[data-rich-text]') !== null,
        };
      }, i),
    );
  }
  await page.evaluate(() => document.getElementById('contenu')?.scrollTo({ top: 0 }));
  return out;
};

/** Les quatre invariants du couple de focus (`check-field-focus.mjs`). */
const focusCouples = async (page) => {
  const selector = '#contenu .field-box :is(input, textarea)';
  const count = await page.$$eval(selector, (els) => els.length);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    await page.evaluate(({ s, n }) => document.querySelectorAll(s)[n].blur(), { s: selector, n: i });
    await page.waitForTimeout(120);
    const rest = await page.evaluate(({ s, n }) => {
      const box = getComputedStyle(document.querySelectorAll(s)[n].parentElement);
      return { color: box.borderTopColor, width: box.borderTopWidth };
    }, { s: selector, n: i });
    await page.evaluate(({ s, n }) => document.querySelectorAll(s)[n].focus(), { s: selector, n: i });
    await page.waitForTimeout(120);
    out.push(
      await page.evaluate(
        ({ s, n, r }) => {
          const el = document.querySelectorAll(s)[n];
          const c = getComputedStyle(el);
          const box = getComputedStyle(el.parentElement);
          return {
            champ: el.id,
            ok:
              c.boxShadow === 'none' &&
              c.outlineStyle === 'none' &&
              box.borderTopColor !== r.color &&
              box.borderTopWidth !== r.width,
            boxShadow: c.boxShadow,
            outline: c.outlineStyle,
            bordure: `${r.color} ${r.width} → ${box.borderTopColor} ${box.borderTopWidth}`,
          };
        },
        { s: selector, n: i, r: rest },
      ),
    );
  }
  return out;
};

/** Une photo de téléphone : 4032 × 3024, du bruit (incompressible), JPEG à 0,95. */
const phonePhoto = (page) =>
  page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 4032;
    canvas.height = 3024;
    const context = canvas.getContext('2d');
    const image = context.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const v = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      image.data[i] = Math.abs(v) * 255;
      image.data[i + 1] = (i / 4) % canvas.width % 256;
      image.data[i + 2] = Math.floor(i / 4 / canvas.width) % 256;
      image.data[i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 0x8000) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
    return { base64: btoa(chunks.join('')), size: bytes.length };
  });

const browser = await launchChromium();
try {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ]) {
      const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR' });
      /* LA SUITE SE CHARGE AUSSI AU DÉFILEMENT (#20539), et chaque `page.click` fait défiler : la sentinelle des
         publications se tait ici pour que ces mesures portent sur le GESTE « Charger plus ». Le défilement, lui, a son
         témoin dans `routes/user-profile-posts.test.tsx`. */
      await context.addInitScript(() => {
        const observe = IntersectionObserver.prototype.observe;
        IntersectionObserver.prototype.observe = function observeUnlessPosts(node) {
          if (!node.hasAttribute('data-profile-posts-reach')) observe.call(this, node);
        };
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      // ------------------------------------------------ 1. le profil, et plus l'écran d'attente
      await page.goto(`${BASE}/me`, { waitUntil: 'load' });
      await page.waitForSelector('[data-profile-hero]');
      await page.waitForSelector('section[aria-labelledby="profile-identity"]');
      await page.waitForSelector('[data-stat="totalMessages"] [data-kit-figure-value]');
      await page.waitForSelector('[data-profile-circle]');
      await page.waitForTimeout(300);
      check((await textOf(page, '[data-profile-hero] p')) === 'Awa Diallo', `${label} : la bannière porte le nom (« ${await textOf(page, '[data-profile-hero] p')} »)`);
      check((await textOf(page, '[data-profile-hero] p:last-of-type')) === '@vous', `${label} : et l'@identifiant`);
      check((await page.$('text=Cet écran arrive bientôt.')) === null, `${label} : l'écran d'attente a disparu`);
      const sections = await page.$$eval('#contenu section h2', (els) => els.map((el) => (el.textContent ?? '').trim()));
      /* LA FICHE EN BLOCS (#18593, iso `ProfileView` #18590) — dans l'ordre d'iOS, sous Détails ouvert d'abord. */
      const fiche = ['MES CERCLES', 'IDENTITÉ', 'CONTACT', 'LANGUES', 'MON ACTIVITÉ', 'MES CONTENUS'];
      check(
        JSON.stringify(sections.filter((title) => fiche.includes(title))) === JSON.stringify(fiche),
        `${label} : la fiche en blocs, dans l'ordre d'iOS (${JSON.stringify(sections)})`,
      );
      check(!sections.includes('STATISTIQUES') && !sections.includes('MEMBRE DEPUIS'), `${label} : plus de statistiques à part ni de « Membre depuis »`);
      check(((await textOf(page, '[data-profile-membership]')) ?? '').startsWith('Sur Meeshy depuis'), `${label} : l'ancienneté se lit en une ligne sous le nom`);
      const onglets = await page.$$eval('[role="tab"]', (els) => els.map((el) => `${el.getAttribute('data-profile-tab')}:${el.getAttribute('aria-selected')}`));
      check(JSON.stringify(onglets) === JSON.stringify(['details:true', 'posts:false']), `${label} : deux onglets, Détails ouvert (${JSON.stringify(onglets)})`);
      check((await page.$$('[data-profile-circle]')).length === 5, `${label} : Mes cercles porte cinq pastilles`);
      /* #21918 : aucun libellé de « Mes cercles » ne déborde de sa colonne — un libellé qui en sort s'imprime sur son voisin. */
      const cerclesDebordants = await page.$$eval('[data-profile-circle]', (links) =>
        links.flatMap((link) => {
          const label = link.querySelector('[data-circle-label]');
          if (label === null) return [`${link.getAttribute('data-profile-circle')} : sans libellé`];
          const column = (link.closest('li') ?? link).getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(label);
          const ink = range.getBoundingClientRect();
          return ink.left < column.left - 0.5 || ink.right > column.right + 0.5 ? [`${label.textContent} [${Math.round(ink.left)}–${Math.round(ink.right)}] hors de [${Math.round(column.left)}–${Math.round(column.right)}]`] : [];
        }),
      );
      check(cerclesDebordants.length === 0, `${label} : Mes cercles — chaque libellé tient dans sa colonne — ${JSON.stringify(cerclesDebordants)}`);
      check(
        ((await page.getAttribute('[data-profile-circle-requests]', 'aria-label')) ?? '').startsWith('3 '),
        `${label} : les demandes à répondre se lisent dans Mes cercles (« ${await page.getAttribute('[data-profile-circle-requests]', 'aria-label')} »)`,
      );
      const debordement = await page.evaluate(() => {
        const main = document.getElementById('contenu');
        return main === null ? null : main.scrollWidth - main.clientWidth;
      });
      check(debordement === 0, `${label} : /me — la barre d'onglets n'élargit pas la colonne (débord ${debordement} px)`);

      const contact = await textOf(page, 'section[aria-labelledby="profile-contact"]');
      check(contact !== null && contact.includes('a•••@meeshy.example') && !/@meeshy\.example/.test(contact.replace('a•••@meeshy.example', '')), `${label} : le contact se lit MASQUÉ`);
      check((await page.$$('[data-prism-rank]')).length === 3, `${label} : trois rangs du Prisme`);
      check((await textOf(page, '[data-stat="totalMessages"] [data-kit-figure-value]')) === '1204', `${label} : les statistiques servies`);
      await capture(page, `profil-${scheme}-${width}x${height}`);
      check((await page.getAttribute('[data-profile-progression]', 'href')) === '/me/progression', `${label} : Ma Légende ferme Mon activité et mène à /me/progression`);
      check((await page.$$('[data-profile-saved]')).length === 3, `${label} : Mes contenus porte les favoris, les publications enregistrées et mes sons`);
      const ongletInks = {
        ongletActif: await contrastOf(page, '[role="tab"][aria-selected="true"] .whitespace-nowrap'),
        ongletRepos: await contrastOf(page, '[role="tab"][aria-selected="false"] .whitespace-nowrap'),
        demandes: await contrastOf(page, '[data-profile-circle-requests]'),
        anciennete: await contrastOf(page, '[data-profile-membership]'),
        cercle: await contrastOf(page, '[data-profile-circle] [data-circle-count]'),
      };
      const ongletsFaibles = Object.entries(ongletInks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(ongletsFaibles.length === 0, `${label} : les onglets, les demandes et l'ancienneté tiennent AA — ${JSON.stringify(ongletInks)}`);
      await page.click('[data-profile-tab="posts"]');
      await page.waitForSelector('[data-profile-posts-empty]');
      check(true, `${label} : Publications se rend — son état vide se dit`);
      await page.click('[data-profile-tab="details"]');
      await page.waitForSelector('section[aria-labelledby="profile-identity"]');
      check(new URL(page.url()).searchParams.get('tab') === null, `${label} : revenir sur Détails nettoie l'adresse`);
      await page.waitForSelector('[data-profile-circle]');

      // ------------------------------------------------ 2. atteignabilité
      await settled(page);
      /* #21919 : les trophées de la bannière (rang, gloire, niveau, points) ne passent sous aucun disque flottant de la coque. */
      await page.waitForSelector('[data-profile-banner-glory]');
      const tropheesVoles = await page.$$eval('[data-profile-banner-game] [data-profile-banner-rank-name], [data-profile-banner-glory], [data-profile-banner-level-name], [data-profile-banner-points]', (els) =>
        els.flatMap((el) => {
          const r = el.getBoundingClientRect();
          const points = [
            [r.left + r.width / 2, r.top + r.height / 2],
            [r.left + 2, r.top + r.height / 2],
            [r.right - 2, r.top + r.height / 2],
          ];
          const par = points.map(([x, y]) => document.elementFromPoint(x, y)).find((hit) => hit?.closest('.floating-menus') != null);
          return par === undefined ? [] : [`${(el.textContent ?? '').trim()} sous ${par.closest('[data-disc-face], [data-floating-menu]')?.getAttribute('data-disc-face') ?? 'un disque'}`];
        }),
      );
      check(tropheesVoles.length === 0, `${label} : /me — aucun trophée de la bannière n'est masqué par un disque flottant — ${JSON.stringify(tropheesVoles)}`);
      const rest = await reachAtRest(page, REACH);
      const blocked = rest.controls.filter((c) => !c.ok);
      /* Au repos, hors édition, l'écran n'expose que le retour et « Modifier » :
         la bannière et l'avatar sont à LIRE, pas à toucher. Les rangs du Prisme
         et les entrées se mesurent plus bas, amenés au milieu de l'écran. */
      check(rest.controls.length >= 2, `${label} : le retour et « Modifier » mesurés au repos (${rest.controls.length}, ${resumeExclusions(rest)})`);
      check(blocked.length === 0, `${label} : aucun contrôle n'est volé à son centre au repos — ${JSON.stringify(blocked)}`);
      const stolen = rest.texts.filter((t) => !t.ok);
      /* Depuis #18593 les compteurs ne s'intercalent plus entre la bannière et les onglets : au plus petit gabarit
         (320 × 568), le premier écran porte le nom, l'@identifiant et l'ancienneté — les blocs commencent sous les
         onglets et se mesurent amenés au milieu de l'écran (`reachScrolled`). */
      check(rest.texts.length >= 3, `${label} : au moins trois textes visibles mesurés au repos (${rest.texts.length})`);
      check(stolen.length === 0, `${label} : aucun texte n'est volé à son centre au repos — ${JSON.stringify(stolen)}`);
      const small = rest.controls.filter((c) => c.hauteur < TAP_FLOOR);
      check(small.length === 0, `${label} : chaque contrôle fait au moins ${TAP_FLOOR} de haut — ${JSON.stringify(small)}`);
      const scrolled = await reachScrolled(page);
      const unreachable = scrolled.filter((c) => !c.ok || c.hauteur < TAP_FLOOR);
      check(scrolled.length >= 6 && unreachable.length === 0, `${label} : chaque contrôle du contenu s'atteint (${scrolled.length}) — ${JSON.stringify(unreachable)}`);

      // ------------------------------------------------ 3. contraste AA
      const inks = {
        nom: await contrastOf(page, '[data-profile-hero] p'),
        identifiant: await contrastOf(page, '[data-profile-hero] p:last-of-type'),
        titreSection: await contrastOf(page, '#profile-identity'),
        modifier: await contrastOf(page, '[data-profile-edit]'),
        libelle: await contrastOf(page, 'section[aria-labelledby="profile-identity"] .text-caption'),
        valeur: await contrastOf(page, 'section[aria-labelledby="profile-identity"] .text-body'),
        badge: await contrastOf(page, 'section[aria-labelledby="profile-contact"] .text-chip'),
        langue: await contrastOf(page, '[data-prism-rank="systemLanguage"] [lang]'),
        statistique: await contrastOf(page, '[data-stat="totalMessages"] [data-kit-figure-value]'),
        libelleStatistique: await contrastOf(page, '[data-stat="totalMessages"] .kit-figure__unit'),
      };
      const faibles = Object.entries(inks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(faibles.length === 0, `${label} : chaque texte du profil tient AA — ${JSON.stringify(inks)}`);

      // ------------------------------------------------ 4. l'édition : focus, puis enregistrement optimiste
      await page.click('[data-profile-edit]');
      await page.waitForSelector('#profile-displayName');
      const couples = await focusCouples(page);
      check(couples.length === 4, `${label} : l'édition ouvre quatre champs (${couples.length})`);
      const halves = couples.filter((c) => !c.ok);
      check(halves.length === 0, `${label} : chaque champ garde son couple de focus entier — ${JSON.stringify(halves)}`);
      await page.evaluate(() => document.getElementById('contenu')?.scrollTo({ top: 0 }));
      await page.waitForTimeout(150);
      const picks = (await reachAtRest(page, REACH)).controls.filter((c) => /photo de profil|bannière/.test(c.nom));
      check(
        picks.length === 2 && picks.every((c) => c.ok && c.hauteur >= TAP_FLOOR),
        `${label} : en édition, les deux contrôles d'image s'atteignent au repos, hors des disques — ${JSON.stringify(picks)}`,
      );
      await capture(page, `profil-edition-${scheme}-${width}x${height}`);
      await page.fill('#profile-displayName', 'Awa D.');
      await page.fill('#profile-bio', 'Traductrice, Dakar.');
      await page.click('[data-profile-save]');
      /* « Aussitôt » = au rendu qui suit le geste, borné à une seconde : lire
         dans la même évaluation que le clic mesurerait l'état d'AVANT le rendu. */
      const optimistic = await page
        .waitForFunction(() => document.querySelector('[data-profile-hero] p')?.textContent === 'Awa D.', undefined, { timeout: 1000 })
        .then(() => true, () => false);
      check(optimistic, `${label} : le nom changé se lit aussitôt dans la bannière`);
      await page.waitForFunction(() => document.querySelector('[data-profile-notice]')?.textContent === 'Profil enregistré');
      const identity = await textOf(page, 'section[aria-labelledby="profile-identity"]');
      check(identity !== null && identity.includes('Awa D.') && identity.includes('Traductrice, Dakar.'), `${label} : l'identité porte le nom et la bio enregistrés`);
      check((await page.$('#profile-displayName')) === null, `${label} : enregistré, l'édition se referme`);

      // ------------------------------------------------ 5. un rang du Prisme
      await page.click('[data-prism-rank="customDestinationLanguage"] button');
      await page.waitForSelector('dialog[open]');
      await capture(page, `profil-langues-${scheme}-${width}x${height}`);
      await page.click('dialog[open] button:has([lang="es"])');
      await page.waitForSelector('[data-prism-rank="customDestinationLanguage"] [lang="es"]');
      check((await page.$('dialog[open]')) === null, `${label} : choisir une langue referme la feuille`);
      check(
        (await textOf(page, '[data-prism-rank="customDestinationLanguage"] [lang="es"]')) === 'Español',
        `${label} : la langue choisie s'inscrit, nommée dans sa langue`,
      );
      await page.click('[data-prism-clear="customDestinationLanguage"]');
      await page.waitForFunction(() => document.querySelector('[data-prism-rank="customDestinationLanguage"] [lang]') === null);
      check(
        ((await textOf(page, '[data-prism-rank="customDestinationLanguage"]')) ?? '').includes('Aucune'),
        `${label} : « Retirer » retire la langue du rang`,
      );

      // ------------------------------------------------ 6. la photo part recompressée
      if (width === 390) {
        const photo = await phonePhoto(page);
        await page.click('[data-profile-edit]');
        await page.waitForSelector('[data-profile-pick="avatar"]');
        await page.setInputFiles('[data-profile-file="avatar"]', {
          name: 'IMG_0042.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from(photo.base64, 'base64'),
        });
        // #17256 — la photo passe par la retouche de la capture, en scène carrée
        // voilée hors du cercle ; rien ne part avant « Terminé ».
        await page.waitForSelector('[data-entity-image-retouch="avatar"] [data-scene-stage][data-scene-format="avatar"]', { timeout: 20_000 });
        const square = await page.$eval('[data-entity-image-retouch] [data-scene-stage]', (el) => {
          const box = el.getBoundingClientRect();
          return box.height > 0 ? box.width / box.height : 0;
        });
        check(Math.abs(square - 1) < 0.01, `${label} : la retouche de l'avatar est une scène carrée (${square.toFixed(3)})`);
        check((await page.$('[data-entity-image-veil="round"]')) !== null, `${label} : la retouche de l'avatar voile ce qui tombe hors du cercle`);
        check((await page.$('[data-profile-notice][data-uploaded-bytes]')) === null, `${label} : rien ne part avant « Terminé »`);
        const before = await page.$eval('[data-profile-notice]', (el) => el.textContent?.trim() ?? '').catch(() => null);
        await page.click('[data-entity-image-retouch] [data-story-retouch-done]');
        // #25216 — toute issue de l'envoi pose une notice ; seule « enregistrée » porte ses octets.
        // Attendre la notice de CET envoi, puis la lire : une issue refusée se dit, au lieu d'un délai muet.
        // Une notice VIDE n'est pas une issue : elle se vide en partant, avant de dire « enregistrée » ou le refus.
        const settled = await page
          .waitForFunction((previous) => {
            const el = document.querySelector('[data-profile-notice]');
            const text = el?.textContent?.trim() ?? '';
            return el !== null && (el.hasAttribute('data-uploaded-bytes') || (text !== '' && text !== previous));
          }, before, { timeout: 20_000 })
          .then(() => true, () => false);
        const notice = settled ? await page.$eval('[data-profile-notice]', (el) => ({ text: el.textContent?.trim() ?? '', bytes: el.getAttribute('data-uploaded-bytes') })) : null;
        if (notice === null || notice.bytes === null) {
          const retouchOpen = (await page.$('[data-entity-image-retouch]')) !== null;
          throw new Error(`${label} : l'avatar n'est pas enregistré — ${notice === null ? 'aucune nouvelle notice en 20 s' : `notice « ${notice.text} »`}, retouche ${retouchOpen ? 'encore ouverte' : 'refermée'}`);
        }
        const sent = Number(await page.getAttribute('[data-profile-notice]', 'data-uploaded-bytes'));
        console.log(`        photo d'origine ${photo.size} o → montés ${sent} o`);
        check(photo.size > 2_000_000, `${label} : la photo d'essai pèse comme une photo de téléphone (${photo.size} o)`);
        check(sent > 0 && sent <= AVATAR_CEILING && sent * 5 < photo.size, `${label} : l'avatar part recompressé (${sent} o montés pour ${photo.size} o)`);
        check((await page.$('[data-profile-hero] img')) !== null, `${label} : la nouvelle photo se peint`);
        await page.click('[data-profile-cancel]');
      }

      // ------------------------------------------------ 7. hors ligne
      await context.setOffline(true);
      await page.waitForSelector('[data-profile-offline]');
      check(await page.$eval('[data-profile-edit]', (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true'), `${label} : hors ligne, « Modifier » reste offert (#6325)`);
      check(
        (await page.$$eval('[data-prism-rank] button', (els) => els.filter((el) => el.disabled).length)) === 0,
        `${label} : hors ligne, les rangs du Prisme s'ouvrent encore (#6325)`,
      );
      check((await textOf(page, '[data-profile-hero] p')) !== null, `${label} : hors ligne, le profil reste lisible`);
      await capture(page, `profil-hors-ligne-${scheme}-${width}x${height}`);
      await context.setOffline(false);

      // ================================================ LE PROFIL PUBLIC DE QUELQU'UN (#7083)
      await context.setOffline(false);
      /* UN ANCIEN LIEN `?tab=details` (#18879) ouvre la face Actions, où la section Détails s'est rangée :
         les liens déjà partagés et les notifications déjà envoyées mènent encore aux gestes. */
      await page.goto(`${BASE}/u/kwame-mensah?tab=details`, { waitUntil: 'load' });
      await page.waitForSelector('[data-user-hero]');
      await page.waitForSelector('[data-profile-relation]');
      check((await page.$('[data-profile-face="actions"]')) !== null, `${label} : /u/?tab=details — un ancien lien ouvre la face Actions`);
      await page.goto(`${BASE}/u/kwame-mensah?face=actions`, { waitUntil: 'load' });
      await page.waitForSelector('[data-profile-relation]');

      // ------------------------------------------------ 9. l'identité, puis les deux faces (#18879, #20177)
      check((await textOf(page, '[data-user-hero] p')) === 'Kwame Mensah', `${label} : /u/ porte le nom (« ${await textOf(page, '[data-user-hero] p')} »)`);
      check((await textOf(page, '[data-user-hero] p:nth-of-type(2)')) === '@kwame-mensah', `${label} : /u/ porte l'@identifiant`);
      check((await page.$('[data-user-banner]')) !== null, `${label} : /u/ porte sa bannière`);
      const publicFaces = await page.$$eval('[data-profile-face-tab]', (els) => els.map((el) => `${el.getAttribute('data-profile-face-tab')}:${el.getAttribute('aria-selected')}`));
      check(
        JSON.stringify(publicFaces) === JSON.stringify(['vitrine:false', 'actions:true']),
        `${label} : /u/ — Vitrine · Actions, la face de l'adresse ouverte (${JSON.stringify(publicFaces)})`,
      );
      check(
        (await page.$eval('[data-profile-faces-bar]', (el) => el.closest('#contenu') === null)) === true,
        `${label} : /u/ — la barre des faces vit en bas, hors de la colonne qui défile`,
      );
      check(
        (await page.$eval('[role="tabpanel"][data-profile-face]', (el) => el.getAttribute('aria-label'))) === 'Actions',
        `${label} : /u/ — le panneau ouvert porte le nom de sa face`,
      );
      const debordementPublic = await page.evaluate(() => {
        const main = document.getElementById('contenu');
        return main === null ? null : main.scrollWidth - main.clientWidth;
      });
      check(debordementPublic === 0, `${label} : /u/ — le sélecteur de faces n'élargit pas la colonne (débord ${debordementPublic} px)`);

      const publicSections = await page.$$eval('[data-profile-face="actions"] :is(h2, [role="heading"][aria-level="2"])', (els) => els.map((el) => (el.textContent ?? '').trim()));
      check(
        publicSections[0] === 'Notre cercle' && !publicSections.includes('CONNEXION') && publicSections.filter((title) => title === 'Notre cercle').length === 1,
        `${label} : /u/ — sans lien servi, la face Actions s'ouvre sur « Notre cercle », dit une fois, sans bloc du jeu (#10092 : niveau et rang vivent sur la bannière) (${JSON.stringify(publicSections)})`,
      );
      await capture(page, `profil-public-${scheme}-${width}x${height}`);
      await settled(page);
      const detailsRest = await reachAtRest(page, REACH);
      const underFacesBar = await page.evaluate((selector) => {
        const barTop = document.querySelector('[data-profile-faces-bar]')?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY;
        return [...document.querySelectorAll(selector)]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.top + r.height / 2 >= barTop && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-profile-faces-bar]') != null;
          })
          .map((el) => el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40));
      }, REACH.controls);
      const detailsBlocked = detailsRest.controls.filter((c) => !c.ok && !underFacesBar.includes(c.nom));
      check(detailsBlocked.length === 0, `${label} : /u/ Détails — aucun contrôle volé à son centre au repos — ${JSON.stringify(detailsBlocked)}`);
      const detailsScrolled = await reachScrolled(page);
      const detailsUnreachable = detailsScrolled.filter((c) => !c.ok || c.hauteur < TAP_FLOOR);
      check(
        detailsScrolled.length >= 6 && detailsUnreachable.length === 0,
        `${label} : /u/ Détails — chaque contrôle s'atteint et fait ${TAP_FLOOR} de haut (${detailsScrolled.length}) — ${JSON.stringify(detailsUnreachable)}`,
      );
      const detailsInks = {
        nom: await contrastOf(page, '[data-user-hero] p'),
        identifiant: await contrastOf(page, '[data-user-hero] p:nth-of-type(2)'),
        faceActive: await chipContrastOf(page, '[data-profile-face-tab][aria-selected="true"]'),
        faceRepos: await chipContrastOf(page, '[data-profile-face-tab][aria-selected="false"]'),
        ajouter: await contrastOf(page, '[data-profile-action="add"]'),
        bloquer: await contrastOf(page, '[data-profile-action="block"]'),
      };
      const detailsFaibles = Object.entries(detailsInks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(detailsFaibles.length === 0, `${label} : /u/ Actions — chaque texte tient AA — ${JSON.stringify(detailsInks)}`);

      // ------------------------------------------------ 9 bis a. les cartes Talkie, Ensemble, Envoyer un contenu (#21806)
      /* La source de fixtures ne sert aucun Proche : ces trois cartes ne s'y montent pas. Leur RECETTE se mesure donc
         sur une sonde posée dans le panneau Actions, peinte des MÊMES jetons (`BRAND_SOFT` de `user-profile-style.ts`,
         l'encre secondaire, un bouton à contour de marque écrit à l'encre `BRAND_INK`) : un retour à l'indigo plein y rougit dans les deux schémas. */
      await page.evaluate(() => {
        const host = document.querySelector('[data-profile-face="actions"]');
        const brand = 'var(--color-ios-brand)';
        for (const row of ['talkie', 'together', 'send-content']) {
          const card = document.createElement('div');
          card.setAttribute(`data-gate-${row}-row`, '');
          card.style.backgroundColor = `color-mix(in srgb, ${brand} 8%, transparent)`;
          card.innerHTML = `<p class="text-caption" style="color: var(--color-ios-ink-2)">texte</p><button type="button" class="text-body font-bold text-[color:var(--ios-indigo-400)] light:text-[color:var(--ios-indigo-600)]" style="border: 1.5px solid ${brand}; background: transparent">geste</button>`;
          host?.appendChild(card);
        }
      });
      const cartes = Object.fromEntries(
        await Promise.all(
          ['talkie', 'together', 'send-content'].flatMap((row) => [
            contrastOf(page, `[data-gate-${row}-row] p`).then((ratio) => [`${row}-texte`, ratio]),
            contrastOf(page, `[data-gate-${row}-row] button`).then((ratio) => [`${row}-bouton`, ratio]),
          ]),
        ),
      );
      await page.evaluate(() => document.querySelectorAll('[data-gate-talkie-row], [data-gate-together-row], [data-gate-send-content-row]').forEach((el) => el.remove()));
      const cartesFaibles = Object.entries(cartes).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(cartesFaibles.length === 0, `${label} : /u/ Actions — le texte et les boutons des cartes Talkie, Ensemble et Envoyer un contenu tiennent AA — ${JSON.stringify(cartes)}`);

      // ------------------------------------------------ 9 ter. l'issue d'un geste se voit AU-DESSUS de la barre des faces (#21806)
      await page.click('[data-profile-card-copy]');
      await page.waitForSelector('[data-profile-announce]:not(.sr-only)');
      await settled(page);
      const annonceVisible = await page.evaluate(() => {
        const region = document.querySelector('[data-profile-announce]');
        if (region === null) return null;
        const r = region.getBoundingClientRect();
        const before = region.style.pointerEvents;
        region.style.pointerEvents = 'auto';
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        region.style.pointerEvents = before;
        /* #21917 : le BORD BAS de la pastille passe au-dessus du HAUT de la barre des faces — une barre plus haute qui
           la couvrirait en partie la laisserait gagner au centre. */
        const barTop = document.querySelector('[data-profile-faces-bar] > div')?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY;
        if (r.bottom > barTop) return `bord bas ${Math.round(r.bottom)} sous le haut de la barre ${Math.round(barTop)}`;
        return hit === region || region.contains(hit) ? 'elle-même' : `${hit?.tagName.toLowerCase() ?? 'rien'}.${String(hit?.className ?? '').slice(0, 60)}`;
      });
      check(annonceVisible === 'elle-même', `${label} : /u/ Actions — « Copier son lien » : la pastille d'issue se voit, au-dessus de la barre des faces (${annonceVisible})`);
      await capture(page, `profil-public-annonce-${scheme}-${width}x${height}`);

      // ------------------------------------------------ 9 a. la Vitrine : les compteurs, puis les onglets de `UserProfileSheet` (#6330)
      await page.click('[data-profile-face-tab="vitrine"]');
      await page.waitForSelector('[data-profile-face="vitrine"] [data-profile-stats]');
      check((await page.$('[data-profile-faces-bar] [data-profile-talk]')) !== null, `${label} : /u/ Vitrine — « Écrire » est le bouton rond à droite des faces`);
      const parlerGlyphe = await glyphOnFillContrastOf(page, '[data-profile-faces-bar] [data-profile-talk]');
      check(
        parlerGlyphe.ratio !== null && parlerGlyphe.ratio >= 3,
        `${label} : /u/ Vitrine — le glyphe de « Parler » tient 3:1 sur son verre (WCAG 1.4.11) (${parlerGlyphe.ratio} — ${parlerGlyphe.why})`,
      );
      check(new URL(page.url()).searchParams.get('face') === null, `${label} : /u/ — revenir à la Vitrine nettoie l'adresse`);
      check((await page.$('[role="tab"][data-profile-tab]')) === null, `${label} : /u/ Vitrine — aucun onglet imbriqué sous les faces`);
      check(
        (await page.$('[data-in-common] [data-profile-conversations]')) !== null && (await page.$('[data-profile-posts-section]')) !== null,
        `${label} : /u/ Vitrine — les conversations ouvrent « En commun », les publications suivent`,
      );
      /* #21942 : la rangée d'actions d'une publication du profil — « Imager » en fin — s'atteint au doigt à chaque gabarit. */
      await page.waitForSelector('[data-profile-posts-section] [data-feed-actions] button');
      await settled(page);
      const rangeePosts = await page.evaluate(async () => {
        const out = [];
        for (const el of document.querySelectorAll('[data-profile-posts-section] [data-feed-actions] button')) {
          el.scrollIntoView({ block: 'center' });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          out.push({ nom: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 30), hauteur: r.height, atteint: hit !== null && (hit === el || el.contains(hit)) });
        }
        document.getElementById('contenu')?.scrollTo({ top: 0 });
        return out;
      });
      const rangeeRatee = rangeePosts.filter((c) => !c.atteint || c.hauteur < TAP_FLOOR);
      check(
        rangeePosts.some((c) => c.nom === 'Imager') && rangeeRatee.length === 0,
        `${label} : /u/ Vitrine — chaque contrôle de la rangée d'actions s'atteint, « Imager » compris (${rangeePosts.length}) — ${JSON.stringify(rangeeRatee)}`,
      );
      /* LE DÉFAUT D'iOS QU'ON NE COPIE PAS : `servedUserStats` retire quatre
         compteurs à un tiers ; iOS les décode en 0 et annonce « 0 Messages ». */
      const statsText = (await textOf(page, '[data-profile-stats]')) ?? '';
      check(
        !statsText.includes('Messages') && !statsText.includes('Traductions'),
        `${label} : un compteur ABSENT ne peint AUCUNE tuile — « ${statsText.slice(0, 90)} »`,
      );
      const vitrineInks = {
        valeurStat: await contrastOf(page, '[data-profile-stat="languagesUsed"] [data-kit-figure-value]'),
        membreDepuis: await contrastOf(page, '[data-user-hero] [data-profile-membership]'),
      };
      const vitrineFaibles = Object.entries(vitrineInks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(vitrineFaibles.length === 0, `${label} : /u/ Vitrine — chaque texte tient AA — ${JSON.stringify(vitrineInks)}`);
      await capture(page, `profil-public-vitrine-${scheme}-${width}x${height}`);

      // ------------------------------------------------ 9 bis. CE QUE VOUS PARTAGEZ DÉJÀ (#7124)
      /* L'onglet Conversations d'iOS (`listSharedWith`), rendu en SECTION.
         Ce qu'aucun témoin `bun test` ne peut dire : que la rangée est
         ATTEIGNABLE dans un navigateur réel et qu'elle MÈNE quelque part —
         la loi 4 se mesure à l'effet, pas à la présence d'un `href`. */
      await page.waitForSelector('[data-profile-conversation]');
      const partagees = await page.$$eval('[data-profile-conversation] a', (els) =>
        els.map((el) => ({ href: el.getAttribute('href'), texte: (el.textContent ?? '').trim(), hauteur: Math.round(el.getBoundingClientRect().height) })),
      );
      check(partagees.length > 0, `${label} : /u/ — les conversations en commun sont peintes (${partagees.length})`);
      /* LA RANGÉE PORTE LE NOM DE L'AUTRE, jamais « Vous » — `titleOf` prend
         le lecteur en argument, et lui passer la chaîne vide faisait de la
         PREMIÈRE partie « l'autre » : un direct s'intitulait du nom du lecteur
         lui-même. Mesuré ici avant tout autre chose, parce qu'aucun témoin de
         pièce ne peut voir quelle identité l'ÉCRAN sert au composant. */
      check(
        partagees.every((r) => (r.href ?? '').startsWith('/c/') && r.texte !== '' && !r.texte.includes('Vous')),
        `${label} : /u/ — chaque rangée est une ADRESSE nommée, et elle nomme L'AUTRE — ${JSON.stringify(partagees)}`,
      );
      check(
        partagees.every((r) => r.hauteur >= TAP_FLOOR),
        `${label} : /u/ — chaque rangée fait ${TAP_FLOOR} de haut — ${JSON.stringify(partagees.map((r) => r.hauteur))}`,
      );
      const conversationInk = await contrastOf(page, '[data-profile-conversation] span');
      check(conversationInk !== null && conversationInk >= WCAG_AA, `${label} : /u/ — une conversation partagée tient AA (${conversationInk})`);
      await capture(page, `profil-public-conversations-${scheme}-${width}x${height}`);
      /* ELLE MÈNE VRAIMENT : le fil s'ouvre. Un `href` juste au-dessus d'une
         route qui refuserait serait le contrôle qui ment sous une autre
         forme. On revient ensuite à la fiche, que la suite du gate mesure. */
      const premierPartage = partagees[0]?.href ?? null;
      await page.click(`[data-profile-conversation] a[href="${premierPartage}"]`);
      const filOuvert = await page
        .waitForFunction((chemin) => window.location.pathname === chemin, premierPartage, { timeout: 3000 })
        .then(() => page.waitForSelector('main', { timeout: 5000 }))
        .then(() => true, () => false);
      check(filOuvert, `${label} : /u/ — une conversation partagée OUVRE son fil (${premierPartage})`);
      /* UN ANCIEN LIEN `?tab=posts` S'OUVRE ENCORE, sur la Vitrine où vivent les publications. */
      await page.goto(`${BASE}/u/kwame-mensah?tab=posts`, { waitUntil: 'load' });
      await page.waitForSelector('[data-profile-posts] [data-feed-card-id]');
      await capture(page, `profil-public-publications-${scheme}-${width}x${height}`);

      // ------------------------------------------------ 10. le bandeau, et ce qu'il NE dit pas
      const band = await page.$$eval('[data-profile-tile]', (els) =>
        els.map((el) => ({ cle: el.getAttribute('data-profile-tile'), texte: (el.textContent ?? '').trim(), bouton: el.querySelector('button') !== null })),
      );
      check(band.length === 3, `${label} : trois tuiles — ${JSON.stringify(band.map((t) => t.cle))}`);
      check(
        band.every((t) => /\d/.test(t.texte)),
        `${label} : chaque tuile porte son compte SERVI — ${JSON.stringify(band.map((t) => t.texte))}`,
      );
      /* iOS ouvre les stories parce qu'il a l'écran ; la v3.1 ne l'a pas —
         une tuile muette informe, un bouton sans effet mentirait (loi 4). */
      check(
        band.find((t) => t.cle === 'storiesCount')?.bouton === false && band.filter((t) => t.bouton).length === 2,
        `${label} : « Stories » n'est PAS un bouton, « Publications » et « Réels » le sont`,
      );

      /* LA RÈGLE 1 DU PRISME, sur le prisme à UN échelon de ce contexte
         (`fr-FR` ⇒ `['fr']`) : la publication espagnole n'a QUE des
         traductions anglaises, donc l'ORIGINAL est servi. Un rendu qui
         tomberait sur « la première traduction » montrerait l'anglais.
         L'autre moitié — le rang 2 — se mesure en `en-US`, après la boucle. */
      const serviFr = (await textOf(page, '[data-feed-card-id="ap-1"]')) ?? '';
      check(
        serviFr.includes('el informe') && !serviFr.includes('the report'),
        `${label} : prisme ['fr'] — aucune traduction ne matche ⇒ l'ORIGINAL, jamais « la première »`,
      );

      // ------------------------------------------------ 11. le filtre a un EFFET, et il se DÉFAIT
      const cardCount = () => page.$$eval('[data-profile-posts] [data-feed-card-id]', (els) => els.length);
      const allCards = await cardCount();
      await page.click('[data-profile-filter="reels"]');
      await page.waitForFunction((n) => document.querySelectorAll('[data-profile-posts] [data-feed-card-id]').length < n, allCards, { timeout: 1000 });
      const reelCards = await cardCount();
      check(reelCards > 0 && reelCards < allCards, `${label} : toucher « Réels » filtre le listing (${allCards} → ${reelCards})`);
      await page.click('[data-profile-filter="reels"]');
      await page.waitForFunction((n) => document.querySelectorAll('[data-profile-posts] [data-feed-card-id]').length === n, allCards, { timeout: 1000 });
      check((await cardCount()) === allCards, `${label} : re-toucher la MÊME tuile rétablit tout`);

      // ------------------------------------------------ 12. la pagination a un EFFET, et le FILTRE ne la MURE pas
      /* Le filtre est CLIENT (sur les pages déjà lues) et la tuile annonce un
         compte SERVEUR (`expand=stats`) : tant que « Charger plus » manque sous
         un filtre, le bandeau promet « 2 Réels » au-dessus d'une liste d'UN et
         plus aucun geste n'atteint le second. La pagination se mesure donc
         SOUS le filtre — c'est la combinaison qui casse, pas chaque moitié. */
      check((await page.$('[data-profile-posts-more]')) !== null, `${label} : une seconde page est annoncée`);
      await page.click('[data-profile-filter="reels"]');
      await page.waitForFunction((n) => document.querySelectorAll('[data-profile-posts] [data-feed-card-id]').length < n, allCards, { timeout: 1000 });
      check((await page.$('[data-profile-posts-more]')) !== null, `${label} : sous un filtre, « Charger plus » reste OFFERT`);
      /* ET LA TROISIÈME COMBINAISON DU MÊME COUPLE (revue #7083, défaut
         majeur 2) : le correctif qui a rendu « Charger plus » visible sous un
         filtre a OUVERT l'image inverse — « Aucun réel · Touchez à nouveau la
         tuile pour tout revoir » peint SOUS une tuile disant « 2 Réels », avec
         « Charger plus » juste en dessous. Les deux branches du rendu sont
         DISJOINTES (`models.length === 0` d'un côté, `hasNextPage` de
         l'autre) : chaque moitié se mesurait verte séparément, jamais leur
         coexistence. Ici on garde l'INVARIANT — jamais les deux ensemble.
         L'ÉTAT lui-même (page sans aucun réel ET suite annoncée) n'est pas
         atteignable depuis le corpus de fixtures, dont la première page porte
         un réel : il est mesuré par montage réel dans
         `routes/user-profile.test.tsx` § « le vide filtré et la page qui reste
         à lire », qui sème le cache. */
      check(
        (await page.$('[data-profile-posts-empty]')) === null || (await page.$('[data-profile-posts-more]')) === null,
        `${label} : jamais « aucun résultat » ET « Charger plus » dans la même image`,
      );
      /* « CHARGER PLUS » EST UN GESTE COMME LES AUTRES (revue #7083, défaut
         majeur 4) : il restait ACTIF hors ligne et le tap ne changeait ni la
         liste, ni le libellé, ni l'état — TanStack met la page en PAUSE, donc
         l'écran ne passe jamais par `isError`, le seul chemin qui aurait peint
         « Réessayer ». L'utilisateur touchait un contrôle et l'application se
         taisait. On mesure l'EFFET du tap, pas seulement l'attribut.

         LA SONDE EST ICI, et pas dans la section HORS LIGNE plus bas : le
         cache des publications est PERSISTÉ (`query-client.ts`), donc une
         fiche rouverte après la section 12 revient DÉJÀ paginée jusqu'au bout
         et n'a plus de bouton du tout. Mesurer un contrôle absent rendrait un
         gate vert sur un geste jamais regardé. */
      await context.setOffline(true);
      const avantTapHorsLigne = await cardCount();
      /* L'ATTENTE FAIT PARTIE DE LA MESURE : `setOffline` coupe le RÉSEAU, la
         bascule de `navigator.onLine` arrive par un événement, et React
         redessine au tour suivant. Lire l'attribut dans la foulée mesurerait
         l'image d'AVANT la coupure — un gate vert sur un bouton jamais
         regardé hors ligne. */
      const desarme = await page
        .waitForSelector('[data-profile-posts-more][disabled]', { timeout: 3000 })
        .then(() => true, () => false);
      check(desarme, `${label} : hors ligne, « Charger plus » se désarme avec ses voisins`);
      await page.click('[data-profile-posts-more]', { force: true }).catch(() => null);
      await page.waitForTimeout(400);
      check(
        (await cardCount()) === avantTapHorsLigne,
        `${label} : hors ligne, le tap sur « Charger plus » ne change RIEN (${avantTapHorsLigne})`,
      );
      await context.setOffline(false);
      const rearme = await page
        .waitForSelector('[data-profile-posts-more]:not([disabled])', { timeout: 5000 })
        .then(() => true, () => false);
      check(rearme, `${label} : et il se RÉARME au retour du réseau — jamais un geste perdu pour la session`);
      /* SON ENCRE SE MESURE ICI, tant qu'il existe — la dernière page le
         retire, et une mesure faite plus bas rendrait `null` pour un contrôle
         simplement absent, c'est-à-dire un gate vert sur une couleur jamais
         regardée. */
      const chargerPlusInk = await contrastOf(page, '[data-profile-posts-more]');
      const promised = Number((await textOf(page, '[data-profile-tile="reelsCount"] strong')) ?? '0');
      await page.click('[data-profile-posts-more]');
      const held = await page
        .waitForFunction((n) => document.querySelectorAll('[data-profile-posts] [data-feed-card-id]').length === n, promised, { timeout: 3000 })
        .then(() => true, () => false);
      check(held, `${label} : la tuile est TENUE — ${promised} réels annoncés, ${await cardCount()} servis`);
      await page.click('[data-profile-filter="reels"]');
      await page.waitForFunction((n) => document.querySelectorAll('[data-profile-posts] [data-feed-card-id]').length > n, allCards, { timeout: 1000 });
      const grown = await cardCount();
      check(grown > allCards, `${label} : « Charger plus » ajoute des cartes (${allCards} → ${grown})`);
      check((await page.$('[data-profile-posts-more]')) === null, `${label} : le bouton disparaît sur la dernière page`);

      // ------------------------------------------------ 13. atteignabilité et contraste AA
      /* AU REPOS = en BOUT de colonne : « Charger plus » laisse la colonne à un défilement fortuit, où la barre des
         faces couvre la rangée qui passe dessous. En bout, plus rien ne peut défiler : la marge basse doit la dégager. */
      await page.evaluate(() => {
        const colonne = document.getElementById('contenu');
        colonne?.scrollTo({ top: colonne.scrollHeight, behavior: 'instant' });
      });
      await settled(page);
      const publicRest = await reachAtRest(page, REACH);
      const publicBlocked = publicRest.controls.filter((c) => !c.ok);
      check(publicBlocked.length === 0, `${label} : /u/ — aucun contrôle volé à son centre au repos — ${JSON.stringify(publicBlocked)}`);
      const publicScrolled = await reachScrolled(page);
      /* LES DESTINATIONS QUI ONT DÉJÀ UNE GRANDE PORTE — mesurées sur le
         relevé lui-même, jamais déclarées (voir `reachScrolled`). */
      const grandesPortes = new Set(
        publicScrolled.filter((c) => c.hauteur >= TAP_FLOOR && c.href !== null).map((c) => c.href),
      );
      const publicUnreachable = publicScrolled.filter(
        (c) =>
          !c.ok ||
          (!c.enProse && c.hauteur < TAP_FLOOR && !(c.href !== null && grandesPortes.has(c.href))),
      );
      check(
        publicScrolled.length >= 6 && publicUnreachable.length === 0,
        `${label} : /u/ — chaque contrôle s'atteint et fait ${TAP_FLOOR} de haut (${publicScrolled.length}) — ${JSON.stringify(publicUnreachable)}`,
      );
      const publicInks = {
        nom: await contrastOf(page, '[data-user-hero] p'),
        identifiant: await contrastOf(page, '[data-user-hero] p:nth-of-type(2)'),
        valeurTuile: await contrastOf(page, '[data-profile-tile="postsCount"] strong'),
        libelleTuile: await contrastOf(page, '[data-profile-tile="postsCount"] .text-chip'),
        /* « CHARGER PLUS » entre à la revue de #7083, à l'encre
           `--color-ios-brand`. Une liste d'encres nommée À LA MAIN ne mesure
           que ce que son auteur soupçonne : elle se relit quand un bouton
           s'ajoute — Détails et Conversations ont la leur, plus haut. */
        chargerPlus: chargerPlusInk,
      };
      const publicFaibles = Object.entries(publicInks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(publicFaibles.length === 0, `${label} : /u/ — chaque texte tient AA — ${JSON.stringify(publicInks)}`);

      // ------------------------------------------------ 14. l'action relationnelle est OPTIMISTE, dans les DEUX sens
      /* « Aussitôt » = au rendu qui suit le geste, borné à une seconde — même
         mesure que l'enregistrement optimiste de `/me` ci-dessus. Le geste
         INVERSE est joué dans la foulée : il prouve l'autre moitié de la loi,
         ET il rend la fixture à son état initial, sans quoi les trois
         combinaisons suivantes ouvriraient la fiche déjà « en attente ». */
      await page.click('[data-profile-face-tab="actions"]');
      await page.waitForSelector('[data-profile-action="add"]');
      check(new URL(page.url()).searchParams.get('face') === 'actions', `${label} : /u/ — la face ouverte s'inscrit dans l'adresse`);
      const relationTurned = async (selector) =>
        page.waitForFunction((s) => document.querySelector(s) !== null, selector, { timeout: 1000 }).then(() => true, () => false);
      await page.click('[data-profile-action="add"]');
      check(await relationTurned('[data-profile-action="cancel"]'), `${label} : « Ajouter » passe la fiche « en attente » dans la même image`);
      check(
        (await textOf(page, '[data-profile-context]'))?.includes('Kwame Mensah') === true,
        `${label} : la bannière de contexte dit de QUI il s'agit`,
      );
      /* « Annuler » attend sa LIGNE : la passerelle ne sert pas l'identifiant
         de la demande (`relationAvec` jette `id`), l'écran charge donc le
         panier des envoyées et le bouton reste désactivé tant qu'il ne l'a
         pas — un geste qui n'aurait rien à envoyer mentirait. Ce qui se mesure
         ici est que l'attente est BORNÉE, pas qu'elle n'existe pas. */
      const cancelArmed = await page
        .waitForSelector('[data-profile-action="cancel"]:not([disabled])', { timeout: 3000 })
        .then(() => true, () => false);
      check(cancelArmed, `${label} : « Annuler » s'arme dès que sa ligne arrive`);
      if (cancelArmed) {
        await page.click('[data-profile-action="cancel"]');
        check(await relationTurned('[data-profile-action="add"]'), `${label} : « Annuler » rend la fiche à « Ajouter », aussi vite`);
      }

      // ------------------------------------------------ 15. hors ligne, la fiche reste lisible
      await context.setOffline(true);
      await page.waitForSelector('[data-profile-offline]');
      check((await textOf(page, '[data-user-hero] p')) === 'Kwame Mensah', `${label} : hors ligne, la fiche reste lisible`);
      check(
        (await page.$$eval('[data-profile-action]', (els) => els.filter((el) => !el.disabled).length)) === 0,
        `${label} : hors ligne, aucun geste d'écriture ne part`,
      );
      /* UNE SEULE VOIX POUR L'ÉTAT RÉSEAU (revue #7083, défaut majeur 5, D-11)
         — la pastille globale peignait « Hors ligne » PAR-DESSUS le titre
         « Hors ligne » de la carte de l'écran : le même mot deux fois, dont
         une moitié masquée par l'autre. La loi vit dans
         `lib/view/sync-pill-voice.ts`. */
      const chevauche = await page.evaluate(() => {
        const pastille = document.querySelector('[data-sync-pill]');
        const carte = document.querySelector('[data-profile-offline]');
        if (pastille === null || carte === null) return false;
        const a = pastille.getBoundingClientRect();
        const b = carte.getBoundingClientRect();
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      });
      check(!chevauche, `${label} : une seule voix hors ligne — la pastille globale ne recouvre pas la carte de l'écran`);
      await capture(page, `profil-public-hors-ligne-${scheme}-${width}x${height}`);
      await context.setOffline(false);

      // ------------------------------------------------ 16. « Écrire » mène à un fil
      await page.goto(`${BASE}/u/kwame-mensah`, { waitUntil: 'load' });
      await page.waitForSelector('[data-profile-faces-bar] [data-profile-talk]');
      await page.click('[data-profile-faces-bar] [data-profile-talk]');
      await page.waitForFunction(() => window.location.pathname.startsWith('/c/'), undefined, { timeout: 3000 });
      check(page.url().includes('/c/'), `${label} : « Écrire » mène au fil (${page.url().replace(BASE, '')})`);
      check((await page.waitForSelector('main', { timeout: 5000 }).then(() => true, () => false)), `${label} : et le fil s'ouvre`);

      // ------------------------------------------------ 17. le refus ne répète RIEN
      await page.goto(`${BASE}/u/personne-qui-nexiste-pas`, { waitUntil: 'load' });
      await page.waitForSelector('[data-profile-failure="refused"] [data-kit-state-block]');
      await page.waitForTimeout(200);
      const refusal = (await textOf(page, '#contenu')) ?? '';
      check(refusal.includes('Ce profil n’est pas accessible'), `${label} : un profil refusé le dit — « ${refusal.slice(0, 60)} »`);
      check(
        !refusal.toLowerCase().includes('introuvable') && !(await page.content()).includes('personne-qui-nexiste-pas'),
        `${label} : le refus ne laisse RIEN déduire — ni « introuvable », ni le pseudo demandé`,
      );
      check((await page.$('[data-profile-retry]')) === null, `${label} : un refus n'offre pas « Réessayer »`);

      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
      await context.close();
    }
  }
  /**
   * LE PRISME DU BLOC PUBLICATIONS, SUR UN RANG AUTRE QUE LE PREMIER (#7083).
   *
   * Les quatre combinaisons ci-dessus tournent en `fr-FR`, donc sur un prisme
   * à UN seul échelon (`['fr']`) : la publication espagnole y est servie en
   * ESPAGNOL, ce qui est la règle 1 du Prisme (aucune traduction ne matche ⇒
   * l'original) mais ne prouve RIEN sur la descente. Un contexte `en-US`
   * donne le prisme `['fr','en']` : la MÊME publication doit alors se lire en
   * ANGLAIS — c'est le rang 2, et un bloc qui ne descendrait que le rang 1
   * montrerait encore l'espagnol. Même dispositif que `check-rich-text.mjs`,
   * qui ouvre lui aussi un second contexte pour cette seule mesure.
   */
  const rangContext = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', locale: 'en-US' });
  await readTranslated(rangContext, { interfaceLanguage: 'fr' });
  const rangPage = await rangContext.newPage();
  rangPage.setDefaultTimeout(10_000);
  await rangPage.goto(`${BASE}/u/kwame-mensah?tab=posts`, { waitUntil: 'load' });
  await rangPage.waitForSelector('[data-profile-posts] [data-feed-card-id]');
  const servi = (await textOf(rangPage, '[data-feed-card-id="ap-1"]')) ?? '';
  check(servi.includes('the report is ready'), `prisme ['fr','en'] : la publication espagnole se lit au RANG 2 — « ${servi.slice(0, 70)} »`);
  check(!servi.includes('el informe'), `prisme ['fr','en'] : et l'original n'est plus le texte servi`);
  await rangContext.close();

  /* Le bandeau du joueur, entier à 320 px dans les sept langues (#18284). */
  await checkPlayerBanner({ browser, base: BASE, check, capture });
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`    · ${f}`);
  process.exit(1);
}
console.log('\n  Les deux profils se lisent, s’atteignent et tiennent AA — /me se modifie, /u/ publie, filtre, pagine et connecte.\n');
