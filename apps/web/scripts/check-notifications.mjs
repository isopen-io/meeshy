#!/usr/bin/env node
/**
 * LA CLOCHE A UN EFFET — et on peut l'atteindre (#6288, #6219).
 *
 * Les témoins `bun test` du lot prouvent les LOIS : le décodage, la
 * catégorie traduite en filtre, le marquage optimiste et son retour arrière,
 * l'application des événements `notification:*`. Aucun ne traverse le
 * CÂBLAGE — débrancher la pastille du bouton flottant, laisser un disque
 * couvrir l'heure d'une rangée ou rendre « Tout lire » inerte les laisse tous
 * verts. Ce gate les mesure dans un navigateur réel, sur le `dist` construit
 * (source fixtures : douze notifications dont quatre CONSOMMÉES — un commentaire,
 * une réaction, un j'aime et une mention déjà lus, que la cloche ne montre plus
 * (#8960) —, trois non lues, « Appels » vide), dans
 * les DEUX schémas et aux deux gabarits de la charte (390 × 844, 320 × 568) :
 *
 *  1. sur la liste, la pastille du bouton flottant porte le compte SERVI
 *     (« 3 »), posée au coin d'iOS (+16, −16), et le bouton l'annonce ;
 *     menu OUVERT, elle quitte le disque et le barreau « Notifications » la
 *     porte, blanche à l'encre de sa teinte (AA), au coin (±15,18), et l'annonce
 *     dans son nom (#6219) ; elle SUIT le disque qu'on déplace — à chaque image
 *     de la course, à l'accroche au bord et après rechargement — sans saut ;
 *  2. le barreau « Notifications » de l'échelle ouvre la cloche : huit
 *     rangées, trois non lues, « 3 non lues » dans l'en-tête ;
 *  3. AU REPOS, chaque texte de rangée et chaque contrôle du chrome retombe sur
 *     lui-même à son centre (`elementFromPoint`) — aucun disque flottant ne
 *     vole ni un texte ni un contrôle — et chaque contrôle fait 44 de haut ;
 *  4. les textes tiennent AA dans les deux schémas : titre et corps d'une
 *     rangée non lue (sur son voile d'accent), heure, compte, « Tout lire »,
 *     libellé d'une puce sur sa teinte ;
 *  5. une catégorie FILTRE (« Mentions » : la mention non lue et rien d'autre,
 *     l'adresse porte `?categorie=mentions`) ; « Appels » dessine son état vide ;
 *     « Non lues » ne rend que les trois non lues ;
 *  6. ouvrir une rangée mène à sa CIBLE (le fil de la conversation) et, au
 *     retour, le message ouvert a QUITTÉ la cloche (#8960), le compte et la pastille ont baissé ;
 *  7. le menu d'une rangée marque lu (la réaction lue quitte la cloche), puis
 *     supprime — chacun avec son effet ;
 *  8. « Tout lire » vide le compte : l'en-tête ne l'affiche plus et la pastille
 *     DISPARAÎT à zéro ;
 *  9. hors ligne, les rangées restent lisibles et la pastille de synchronisation
 *     ne recouvre aucune capsule du rail de catégories (#6387) ;
 * 10. aucune erreur de page.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette (liste, catégorie
 * filtrée, état vide), par schéma et par gabarit.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { syncPillOverlap } from './lib/sync-pill-clearance.mjs';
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

const withMore = async (page, read) => {
  await page.click('[data-category-more]');
  const value = await read();
  await page.click('[data-category-more]');
  return value;
};
const choose = async (page, category) => {
  if ((await page.$(`[data-category="${category}"]`)) === null) await page.click('[data-category-more]');
  await page.click(`[data-category="${category}"]`);
};

const failures = [];
const check = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else failures.push(what);
};

const TAP_FLOOR = 44;
const WCAG_AA = 4.5;
/** `NotificationBadge` — `.offset(x: 16, y: -16)` depuis le centre du bouton. */
const CORNER = { x: 16, y: -16 };
const MENTION_TYPES = ['user_mentioned', 'mention', 'MENTION'];

const rowsOf = (page) =>
  page.$$eval('[data-notification]:not([data-row-exiting])', (els) =>
    els.map((el) => ({ id: el.dataset.notification, type: el.dataset.notificationType, read: el.dataset.read })),
  );
const badgeOf = (page) => page.$eval('[data-badge-pose="corner"]', (el) => el.getAttribute('data-unread')).catch(() => null);
/** `ThemedActionButton` — `.offset(x: size × 0,33, y: −size × 0,33)`, barreau de 46. */
const RUNG_CORNER = 46 * 0.33;
const NOTIFICATIONS_RUNG = '[role="menuitem"][href="/notifications"]';

/** Ouvre l'échelle, lit le barreau « Notifications » une fois la cascade jouée, puis la referme. */
const rungState = async (page) => {
  await page.click('[data-floating-menu]');
  await page.waitForSelector(NOTIFICATIONS_RUNG);
  /* La cascade des barreaux : 320 ms plus 40 ms par rang. */
  await page.waitForTimeout(700);
  const state = await page.evaluate((selector) => {
    const rung = document.querySelector(selector);
    const badge = rung?.querySelector('[data-badge-pose="rung"]') ?? null;
    const r = rung?.getBoundingClientRect();
    const b = badge?.getBoundingClientRect();
    const hit = r === undefined ? null : document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      discBadge: document.querySelector('[data-badge-pose="corner"]') !== null,
      count: badge?.getAttribute('data-unread') ?? null,
      text: badge?.textContent ?? null,
      /* Les barreaux qui portent un compte, par adresse : la cloche SEULE depuis
         que « Découvrir » a quitté l'échelle (#21315). */
      badges: [...document.querySelectorAll('[role="menuitem"] [data-unread]')].map((el) => el.closest('[role="menuitem"]')?.getAttribute('href') ?? null),
      label: rung?.getAttribute('aria-label') ?? null,
      dx: r && b ? b.left + b.width / 2 - (r.left + r.width / 2) : null,
      dy: r && b ? b.top + b.height / 2 - (r.top + r.height / 2) : null,
      h: b?.height ?? null,
      reachable: hit !== null && rung !== null && (hit === rung || rung.contains(hit)),
    };
  }, NOTIFICATIONS_RUNG);
  const ink = state.count === null ? null : await contrastOf(page, `${NOTIFICATIONS_RUNG} [data-badge-pose="rung"]`);
  return { ...state, ink };
};
const closeLadder = async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('[role="menu"]') === null);
};

/** Le disque du menu et sa pastille, lus APRÈS une image : le rendu suit le pointeur, il ne le précède pas. */
const discAndBadge = (page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const disc = document.querySelector('[data-floating-menu]')?.getBoundingClientRect();
    const badge = document.querySelector('[data-badge-pose="corner"]')?.getBoundingClientRect();
    if (disc === undefined || badge === undefined) return null;
    const x = disc.left + disc.width / 2;
    const y = disc.top + disc.height / 2;
    return { x, y, w: disc.width, dx: badge.left + badge.width / 2 - x, dy: badge.top + badge.height / 2 - y };
  });
/** La pastille est au coin du disque, à l'échelle du disque (1,15 pendant le geste). */
const atCorner = (m) => m !== null && Math.abs(m.dx - CORNER.x * (m.w / 52)) <= 1 && Math.abs(m.dy - CORNER.y * (m.w / 52)) <= 1;
/* Le compte vit sur la puce « Non lues », qui le DIT (#25786) : son nom, jamais un texte d'en-tête. */
const countText = (page) => page.$eval('[data-category="unread"]', (el) => el.getAttribute('aria-label')).catch(() => null);
const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

/**
 * LES CIBLES DU RELEVÉ AU REPOS — la mesure vit dans `lib/reach-at-rest.mjs`,
 * SITE UNIQUE depuis #7040.
 *
 * CE FICHIER ÉTAIT LA SEPTIÈME COPIE, ET LA SEULE À DIVERGER. Il ne portait
 * pas le `visible()` des six autres mais DEUX prédicats en ligne : les textes
 * bornés au port de `#contenu`, les contrôles bornés au seul viewport, aucun
 * des deux ne gardant la taille de la boîte. Trois écarts, tous absorbés par le
 * site unique sans rien perdre :
 *
 *  · le PORT de `#contenu` n'a plus à être écrit : `#contenu` écrête (il
 *    défile), et la remontée des ancêtres qui écrêtent le trouve d'elle-même —
 *    une rangée sous la ligne de flottaison s'écarte donc sous le nom
 *    `écrêté par MAIN#contenu` au lieu de disparaître ;
 *  · la PORTÉE du toucher — un texte de rangée est atteint dès que le point
 *    retombe sur SA RANGÉE, pas sur le `<span>` exact — est une QUESTION
 *    différente de celle des six autres gates, donc un paramètre (`porteeTextes`) et
 *    non une copie ;
 *  · la garde de taille, qu'il n'avait pas, lui est rendue.
 *
 * Et comme les six autres : un contrôle du chrome dont le centre sort du
 * viewport est désormais MESURÉ `ok: false`, au lieu d'être silencieusement
 * retiré du relevé.
 */
const REACH = {
  texts:
    '[data-notification] [data-notification-title], [data-notification] [data-notification-body], [data-notification] [data-notification-time]',
  controls: 'main > header a, main > header button, [data-category]',
  porteeTextes: '[data-notification]',
};

const browser = await launchChromium();
try {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ]) {
      const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR' });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      // ------------------------------------------------ 1. la pastille sur la liste
      await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
      await page.waitForSelector('.floating-menus [data-unread]').catch(() => null);
      check((await badgeOf(page)) === '3', `${label} : la pastille du bouton flottant porte le compte servi (« ${await badgeOf(page)} », « 3 » attendu)`);
      check(
        (await page.getAttribute('[data-floating-menu]', 'aria-label')) === 'Menu, 3 notifications non lues',
        `${label} : le bouton annonce le compte dans son nom`,
      );
      const corner = await page.evaluate(() => {
        const disc = document.querySelector('[data-floating-menu]')?.getBoundingClientRect();
        const badge = document.querySelector('.floating-menus [data-unread]')?.getBoundingClientRect();
        if (disc === undefined || badge === undefined) return null;
        return {
          dx: badge.left + badge.width / 2 - (disc.left + disc.width / 2),
          dy: badge.top + badge.height / 2 - (disc.top + disc.height / 2),
          h: badge.height,
        };
      });
      check(
        corner !== null && Math.abs(corner.dx - CORNER.x) <= 1 && Math.abs(corner.dy - CORNER.y) <= 1 && corner.h === 18,
        `${label} : la pastille est au coin d'iOS (+16, −16), 18 de haut (${JSON.stringify(corner)})`,
      );
      await capture(page, `liste-pastille-${scheme}-${width}x${height}`);

      // ------------------------------------------------ 1b. menu ouvert, le compte change de porteur
      const opened = await rungState(page);
      await capture(page, `echelle-pastille-${scheme}-${width}x${height}`);
      check(!opened.discBadge, `${label} : menu ouvert, la pastille QUITTE le disque (RootView.swift:1666)`);
      check(
        opened.count === '3' && opened.text === '3' && JSON.stringify(opened.badges) === JSON.stringify(['/notifications']),
        `${label} : le barreau « Notifications » porte « 3 », et lui seul porte un compte (${JSON.stringify({ count: opened.count, badges: opened.badges })})`,
      );
      check(opened.label === 'Notifications, 3 non lues', `${label} : le barreau annonce son compte (« ${opened.label} »)`);
      check(
        opened.dx !== null && Math.abs(opened.dx - RUNG_CORNER) <= 1 && Math.abs(opened.dy + RUNG_CORNER) <= 1 && opened.h === 16,
        `${label} : la pastille du barreau est au coin d'iOS (±15,18), 16 de haut (${JSON.stringify({ dx: opened.dx, dy: opened.dy, h: opened.h })})`,
      );
      check(opened.reachable, `${label} : la pastille ne vole pas le centre du barreau`);
      check(opened.ink !== null && opened.ink >= WCAG_AA, `${label} : le chiffre du barreau tient AA (${opened.ink})`);
      await closeLadder(page);
      check((await badgeOf(page)) === '3', `${label} : refermée, la pastille revient sur le disque`);

      // ------------------------------------------------ 1c. la pastille suit le disque : glisser, accrocher, recharger
      const start = await discAndBadge(page);
      const target = { x: width * 0.3, y: height * 0.5 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const course = [];
      for (let step = 1; step <= 12; step += 1) {
        const pointer = { x: start.x + ((target.x - start.x) * step) / 12, y: start.y + ((target.y - start.y) * step) / 12 };
        await page.mouse.move(pointer.x, pointer.y);
        course.push({ pointer, m: await discAndBadge(page) });
      }
      const dragged = course.filter(({ m }) => m !== null && m.w > 53);
      check(dragged.length >= 10, `${label} : le disque est tenu pendant la course (${dragged.length} images à l'échelle 1,15)`);
      const lagging = dragged.filter(({ pointer, m }) => Math.abs(m.x - pointer.x) > 1 || Math.abs(m.y - pointer.y) > 1);
      check(lagging.length === 0, `${label} : le disque suit le pointeur sans retard — ${JSON.stringify(lagging.slice(0, 2))}`);
      const astray = course.filter(({ m }) => !atCorner(m));
      check(astray.length === 0, `${label} : à chaque image de la course, la pastille reste au coin du disque — ${JSON.stringify(astray.slice(0, 2))}`);
      await page.mouse.up();
      const released = await discAndBadge(page);
      await page.waitForTimeout(300);
      const settled = await discAndBadge(page);
      check((await page.getAttribute('[data-floating-menu]', 'data-floating-menu')) === 'closed', `${label} : un déplacement n'ouvre pas l'échelle`);
      check(
        released !== null && Math.abs(released.w - 52) <= 0.5 && atCorner(released) && released.x < width / 2 && Math.abs(released.y - target.y) <= 1,
        `${label} : relâché, le disque s'accroche au bord gauche à la hauteur du doigt, pastille au coin (${JSON.stringify(released)})`,
      );
      check(
        settled !== null && Math.abs(settled.x - released.x) <= 0.5 && Math.abs(settled.y - released.y) <= 0.5 && atCorner(settled),
        `${label} : rien ne bouge plus après l'accroche — ni le disque ni sa pastille (${JSON.stringify(settled)})`,
      );
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('[data-badge-pose="corner"]').catch(() => null);
      const reloaded = await discAndBadge(page);
      check(
        reloaded !== null && Math.abs(reloaded.x - settled.x) <= 1 && Math.abs(reloaded.y - settled.y) <= 1 && atCorner(reloaded) && (await badgeOf(page)) === '3',
        `${label} : rechargé, le disque revient à sa place et la pastille « 3 » à son coin (${JSON.stringify(reloaded)})`,
      );
      await capture(page, `deplacement-pastille-${scheme}-${width}x${height}`);
      /* La suite mesure l'atteignabilité AU REPOS : le disque retrouve sa pose par défaut. */
      await page.evaluate(() => localStorage.removeItem('menuButtonPosition'));
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('[data-badge-pose="corner"]');

      // ------------------------------------------------ 2. le barreau ouvre la cloche
      await page.click('[data-floating-menu]');
      /* Par son ADRESSE, jamais par son nom : le nom du barreau porte le compte (#6219). */
      await page.click('[role="menuitem"][href="/notifications"]');
      /* Une navigation d'application (`pushState`) ne déclenche aucun `load` :
         c'est l'adresse elle-même qu'on attend, jamais un chargement. */
      await page.waitForFunction(() => location.pathname === '/notifications');
      await page.waitForSelector('[data-notification]');
      await page.waitForTimeout(250);
      const all = await rowsOf(page);
      check(all.length === 8, `${label} : la cloche rend huit rangées — les quatre consommées n'y sont plus (${all.length})`);
      check(all.filter((r) => r.read === 'false').length === 3, `${label} : dont trois non lues`);
      check((await countText(page)) === '3 non lues', `${label} : la puce « Non lues » dit « 3 non lues » (« ${await countText(page)} »)`);
      check(
        (await page.$$eval('[data-unread-count]', (els) => els.map((el) => el.closest('[data-category]')?.getAttribute('data-category') ?? null))).join() === 'unread',
        `${label} : le compte ne paraît qu'une fois, sur la puce « Non lues » — l'en-tête n'en porte plus`,
      );

      // ------------------------------------------------ 3. atteignabilité au repos
      const reach = await reachAtRest(page, REACH);
      const stolen = reach.texts.filter((t) => !t.ok);
      check(reach.texts.length >= 6, `${label} : au moins six textes de rangée mesurés au repos (${reach.texts.length})`);
      check(stolen.length === 0, `${label} : aucun texte de rangée n'est volé à son centre — ${JSON.stringify(stolen)}`);
      const blocked = reach.controls.filter((c) => !c.ok);
      check(reach.controls.length >= 4, `${label} : au moins quatre contrôles du chrome mesurés (${reach.controls.length}, ${resumeExclusions(reach)})`);
      check(blocked.length === 0, `${label} : chaque contrôle du chrome retombe sur lui-même — ${JSON.stringify(blocked)}`);
      const small = reach.controls.filter((c) => c.hauteur < TAP_FLOOR);
      check(small.length === 0, `${label} : chaque contrôle du chrome fait au moins ${TAP_FLOOR} de haut — ${JSON.stringify(small)}`);

      // ------------------------------------------------ 4. contraste AA
      const inks = {
        titre: await contrastOf(page, '[data-notification="fx-notif-mention"] [data-notification-title]'),
        corps: await contrastOf(page, '[data-notification="fx-notif-mention"] [data-notification-body]'),
        heure: await contrastOf(page, '[data-notification="fx-notif-mention"] [data-notification-time]'),
        compte: await contrastOf(page, '[data-unread-count] [data-kit-badge-content]'),
        toutLire: await contrastOf(page, '[data-mark-all-read]'),
        puce: await withMore(page, () => contrastOf(page, '[data-category="social"] > span')),
        puceSelectionnee: await contrastOf(page, '[data-category="all"] > span'),
      };
      const faibles = Object.entries(inks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(faibles.length === 0, `${label} : chaque texte de la cloche tient AA — ${JSON.stringify(inks)}`);
      await capture(page, `cloche-${scheme}-${width}x${height}`);

      // ------------------------------------------------ 5. les catégories filtrent
      await choose(page, 'mentions');
      await page.waitForFunction(() => document.getElementById('contenu')?.dataset.notificationsCategory === 'mentions');
      await page.waitForTimeout(250);
      const mentions = await rowsOf(page);
      check(
        mentions.length === 1 && mentions.every((r) => MENTION_TYPES.includes(r.type)),
        `${label} : « Mentions » ne rend que sa mention non lue (${JSON.stringify(mentions.map((r) => r.type))})`,
      );
      check(page.url().endsWith('/notifications?categorie=mentions'), `${label} : la catégorie vit dans l'adresse (${page.url()})`);
      const moreName = (await page.getAttribute('[data-category-more]', 'aria-label')) ?? '';
      check(moreName.includes('Mentions'), `${label} : la catégorie rangée derrière « Plus » s'annonce choisie (${moreName})`);
      await capture(page, `cloche-mentions-${scheme}-${width}x${height}`);

      await choose(page, 'calls');
      await page.waitForSelector('[data-notifications-empty]');
      const empty = await page.evaluate(() => {
        const el = document.querySelector('[data-notifications-empty] .kit-state__title');
        const r = el?.getBoundingClientRect();
        if (el === null || r === undefined) return null;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { text: el.textContent, reachable: hit === el || (hit !== null && el.contains(hit)), inside: r.bottom <= innerHeight };
      });
      check(
        empty !== null && empty.text === 'Aucune notification dans « Appels »' && empty.reachable && empty.inside,
        `${label} : « Appels » dessine son état vide, lisible dans l'écran (${JSON.stringify(empty)})`,
      );
      await capture(page, `cloche-vide-${scheme}-${width}x${height}`);
      await page.click('[data-notifications-empty-exit="showAll"]');
      await page.waitForFunction(() => document.getElementById('contenu')?.dataset.notificationsCategory === 'all');
      check(
        (await page.getAttribute('[data-category="all"]', 'aria-pressed')) === 'true',
        `${label} : « Tout voir » sort du filtre vide, la puce « Toutes » s'allume`,
      );

      await page.click('[data-category="unread"]');
      await page.waitForFunction(() => document.getElementById('contenu')?.dataset.notificationsCategory === 'unread');
      await page.waitForTimeout(250);
      const unreadRows = await rowsOf(page);
      check(unreadRows.length === 3 && unreadRows.every((r) => r.read === 'false'), `${label} : « Non lues » ne rend que les trois non lues`);

      await page.click('[data-category="all"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-notification]').length === 8);

      // ------------------------------------------------ 6. ouvrir mène à la cible
      await page.click('[data-notification="fx-notif-message"] a');
      await page.waitForFunction(() => location.pathname === '/c/c-deploiement');
      check(true, `${label} : ouvrir un message mène à sa conversation`);
      await page.goBack();
      await page.waitForFunction(() => location.pathname === '/notifications');
      await page.waitForSelector('[data-notification]');
      await page.waitForFunction(() => document.querySelector('[data-notification="fx-notif-message"]') === null).catch(() => null);
      check(
        (await page.$('[data-notification="fx-notif-message"]')) === null,
        `${label} : au retour, le message ouvert a quitté la cloche (#8960)`,
      );
      check((await countText(page)) === '2 non lues', `${label} : le compte a baissé (« ${await countText(page)} »)`);
      check((await badgeOf(page)) === '2', `${label} : la pastille a baissé (« ${await badgeOf(page)} »)`);

      // ------------------------------------------------ 7. le menu d'une rangée
      await page.hover('[data-notification="fx-notif-reaction"]');
      await page.click('[data-notification="fx-notif-reaction"] button[aria-label="Actions de la notification"]');
      await page.click('[data-notification-action="markRead"]');
      await page.waitForFunction(() => document.querySelector('[data-notification="fx-notif-reaction"]') === null).catch(() => null);
      check(
        (await page.$('[data-notification="fx-notif-reaction"]')) === null && (await countText(page)) === '1 non lue',
        `${label} : « Marquer comme lue » a un effet — la réaction lue quitte la cloche (« ${await countText(page)} »)`,
      );
      const afterRead = await rungState(page);
      check(
        afterRead.count === '1' && afterRead.label === 'Notifications, 1 non lue',
        `${label} : le barreau a baissé avec la ligne lue (${JSON.stringify({ count: afterRead.count, label: afterRead.label })})`,
      );
      await closeLadder(page);
      check(new URL(page.url()).pathname === '/notifications', `${label} : refermer l'échelle ne défait pas la navigation (${page.url()})`);

      await page.hover('[data-notification="fx-notif-login"]');
      await page.click('[data-notification="fx-notif-login"] button[aria-label="Actions de la notification"]');
      await page.click('[data-notification-action="delete"]');
      await page.waitForFunction(() => document.querySelector('[data-notification="fx-notif-login"]') === null).catch(() => null);
      check((await rowsOf(page)).length === 5, `${label} : « Supprimer » retire la rangée (${(await rowsOf(page)).length} rangées)`);

      // ------------------------------------------------ 8. tout lire
      await page.click('[data-mark-all-read]');
      await page.waitForFunction(() => document.querySelector('.floating-menus [data-unread]') === null).catch(() => null);
      check((await badgeOf(page)) === null, `${label} : à zéro, la pastille DISPARAÎT`);
      check((await countText(page)) === null, `${label} : à zéro, la puce « Non lues » ne dit plus de compte`);
      await page.waitForFunction(() => document.querySelector('[data-mark-all-read]') === null, undefined, { timeout: 5_000 }).catch(() => null);
      check((await page.$('[data-mark-all-read]')) === null, `${label} : « Tout lire » s'efface avec ce qu'il avait à lire`);
      const readRows = await rowsOf(page);
      check(readRows.every((r) => r.read === 'true'), `${label} : toutes les rangées sont lues (${JSON.stringify(readRows.filter((r) => r.read !== 'true'))})`);
      check((await page.getAttribute('[data-floating-menu]', 'aria-label')) === 'Menu', `${label} : le bouton redevient « Menu »`);
      const allRead = await rungState(page);
      check(
        !allRead.badges.includes('/notifications') && allRead.label === 'Notifications',
        `${label} : à zéro, « Notifications » ne porte plus de pastille ni ne dit de compte (${JSON.stringify({ badges: allRead.badges, label: allRead.label })})`,
      );
      await closeLadder(page);

      // ------------------------------------------------ 9. hors ligne (#6387)
      await context.setOffline(true);
      await page.waitForSelector('.sync-pill');
      check((await rowsOf(page)).length > 0, `${label} : hors ligne, les rangées restent lisibles`);
      const notificationsOverlap = await syncPillOverlap(page, ['[data-category]']);
      check(notificationsOverlap.pill !== null, `${label} : hors ligne, la pastille de synchronisation est posée`);
      check(
        notificationsOverlap.covers.length === 0,
        `${label} : hors ligne, la pastille ne recouvre aucune capsule du rail — ${JSON.stringify(notificationsOverlap.covers)}`,
      );
      await capture(page, `cloche-hors-ligne-${scheme}-${width}x${height}`);
      await context.setOffline(false);

      // ------------------------------------------------ 10. aucune erreur
      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} échec(s) :\n`);
  for (const failure of failures) console.error(`  ÉCHEC ${failure}`);
  process.exit(1);
}
console.log('\n  la cloche : pastille, catégories, cible, menu et « Tout lire » ont chacun leur effet\n');
