#!/usr/bin/env node
/**
 * LA VUE AMIS SE LIT, SE MANIPULE ET S'ATTEINT (#6363, #6321, #21315, #21317).
 *
 * Les témoins `bun test` du lot prouvent les LOIS : la projection des charges
 * (aucune présence ne passe), les paniers, les suggestions décodées contre le
 * contrat, l'ordre de résolution d'une relation, les gestes optimistes avec
 * retour arrière et leur idempotence, ce que chaque ligne annonce. Aucun ne
 * traverse le CÂBLAGE ni la FEUILLE DE STYLE. Ce gate les mesure dans un
 * navigateur réel, sur le `dist` construit (source fixtures : trois demandes
 * reçues, une envoyée, un contact, un bloqué, trois suggestions), dans les
 * DEUX schémas et aux deux gabarits de la charte (390 × 844, 320 × 568) :
 *
 *  1. `/discover` rend la vue Amis sous le titre « Amis » : UNE liste, aucun
 *     onglet, ouverte sur la puce « Amis » (#22495, G1) — les amis, « En
 *     attente » dessous ; « Tout » montre ses sections dans l'ordre — « À
 *     répondre », « Amis » et « En attente », « Suggestions » ; « Cercles » est
 *     un bouton de l'en-tête, il n'y a plus de tuiles « Mon réseau » ;
 *  1 bis. la porte « Amis » de l'en-tête de la liste porte le compte des
 *     demandes reçues et l'annonce ; l'échelle flottante n'a plus de barreau
 *     « Découvrir » ;
 *  2. AU REPOS, chaque contrôle et chaque texte visible retombe sur lui-même à
 *     son centre (`elementFromPoint`) — aucun disque flottant n'en vole un — et
 *     chaque contrôle fait au moins 44 de haut ;
 *  3. la recherche rend chaque relation par SON geste (Accepter/Refuser, En
 *     attente, Contact, Bloqué, Ajouter), et « Ajouter » passe « En attente » au
 *     geste, en moins de 300 ms ;
 *  4. « À répondre » : refuser et accepter retirent la ligne au geste, et la
 *     porte « Amis » suit ; la personne acceptée devient « Contact » dans la
 *     recherche (une seule source) ;
 *  4 ter. « Suggestions » : chaque ligne dit sa raison ; « Ajouter » la passe
 *     « En attente » SUR PLACE, sans doublon plus bas ; la croix l'écarte ;
 *  5. « En attente » montre la demande envoyée à l'étape 3, et « Annuler » la
 *     retire ;
 *  6. « Bloqués », par le lien de l'en-tête, à son adresse d'avant : « Débloquer »
 *     ouvre une confirmation ; « Annuler » la ferme sans rien changer, confirmer
 *     retire la personne et dessine l'état vide ; le retour ramène à la vue Amis ;
 *  6 bis. les adresses d'avant (`?onglet=requests`, `&demandes=sent`) ouvrent
 *     la liste, placée sur la section qu'elles visaient ;
 *  7. inviter par e-mail refuse une adresse invalide sous le champ, puis confirme
 *     l'envoi ;
 *  8. chaque texte tient AA dans les deux schémas ;
 *  9. AUCUN point de présence n'est peint hors de la ligne d'un ami (A1 : la
 *     sienne le porte), dans aucun état ;
 * 10. hors ligne, les demandes restent lisibles et le disent ; la pastille de
 *     synchronisation ne recouvre aucun lien de l'en-tête (#6401) ; aucune
 *     erreur de page.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { awaitCondition } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { syncPillOverlap } from './lib/sync-pill-clearance.mjs';
import { reachAtRest, resumeExclusions } from './lib/reach-at-rest.mjs';
import { waitForValueSettled } from './lib/settle-value.mjs';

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
const INSTANT_MS = 300;

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const textOf = (page, selector) => page.$eval(selector, (el) => (el.textContent ?? '').trim()).catch(() => null);
const attrOf = (page, selector, name) => page.getAttribute(selector, name).catch(() => null);
const ids = (page, selector, attribute) => page.$$eval(selector, (els, a) => els.map((el) => el.getAttribute(a)), attribute);
/** Les points de présence peints HORS de la ligne d'un ami : la ligne d'un ami porte le sien (#22495, A1), rien d'autre. */
const presenceDots = (page) => page.$$eval('[data-presence]', (els) => els.filter((el) => el.closest('[data-friend-row]') === null).length);

/**
 * LE RELEVÉ AU REPOS vit dans `lib/reach-at-rest.mjs`, SITE UNIQUE depuis #7040.
 *
 * Ce fichier en portait une copie, comme six autres gates. Toutes ouvraient sur
 * un `visible()` qui RENVOYAIT UN TABLEAU VIDE pour un élément dont le centre
 * sortait du viewport : un contrôle hors cadre ne cassait rien, n'apparaissait
 * nulle part, et le gate restait vert avec un contrôle de moins. Un tel élément
 * est désormais MESURÉ et rendu `ok: false` — et ce qui est légitimement hors
 * cadre (écrêté par un conteneur, déclaré `inert`/`aria-hidden`) s'écarte sous
 * une raison ÉCRITE, comptée par `resumeExclusions()`.
 */

/** `extra` : les contrôles mesurés à part, au même critère (les puces du rail, dont la cible vit dans `::before`). */
const expectReach = (label, where, rest, minimum, extra = 0) => {
  const blocked = rest.controls.filter((c) => !c.ok);
  const stolen = rest.texts.filter((t) => !t.ok);
  const small = rest.controls.filter((c) => c.hauteur < TAP_FLOOR);
  check(
    rest.controls.length + extra >= minimum,
    `${label} : ${where} — au moins ${minimum} contrôles mesurés au repos (${rest.controls.length} + ${extra} mesurés à part, ${resumeExclusions(rest)})`,
  );
  check(blocked.length === 0, `${label} : ${where} — aucun contrôle volé à son centre — ${JSON.stringify(blocked)}`);
  check(rest.texts.length >= 1 && stolen.length === 0, `${label} : ${where} — aucun texte volé à son centre (${rest.texts.length}) — ${JSON.stringify(stolen)}`);
  check(small.length === 0, `${label} : ${where} — chaque contrôle fait au moins ${TAP_FLOOR} de haut — ${JSON.stringify(small)}`);
};

/** Tape une recherche et attend que les résultats portent `userId`. */
const searchFor = async (page, query, userId) => {
  await page.fill('[data-discover-search]', query);
  return page.waitForSelector(`[data-person="${userId}"]`, { timeout: 3000 }).then(() => true, () => false);
};

const relationshipOf = (page, userId) => attrOf(page, `[data-person="${userId}"]`, 'data-relationship');

const FRIENDS_DOOR = 'a[data-friends-door]';

/** La porte « Amis » de l'écran courant : son compte, son nom, son encre, et si son centre lui revient. */
const friendsDoor = async (page) => {
  await page.waitForSelector(FRIENDS_DOOR);
  const state = await page.evaluate((selector) => {
    const door = document.querySelector(selector);
    const badge = door?.querySelector('[data-badge-pose="door"]') ?? null;
    const r = door?.getBoundingClientRect();
    const hit = r === undefined ? null : document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      count: badge?.getAttribute('data-unread') ?? null,
      text: badge?.textContent ?? null,
      label: door?.getAttribute('aria-label') ?? null,
      href: door?.getAttribute('href') ?? null,
      height: r?.height ?? 0,
      reachable: hit !== null && door !== null && (hit === door || door.contains(hit)),
    };
  }, FRIENDS_DOOR);
  const ink = state.count === null ? null : await contrastOf(page, `${FRIENDS_DOOR} [data-badge-pose="door"]`);
  return { ...state, ink };
};

/** La suggestion `userId` prend la relation `kind` dans sa section, dans le délai d'un geste. */
const suggestionBecomes = (page, userId, kind) =>
  page
    .waitForFunction(
      ([id, expected]) => document.querySelector(`[data-friends-section="suggestions"] [data-suggestion="${id}"]`)?.dataset.relationship === expected,
      [userId, kind],
      { timeout: INSTANT_MS, polling: 16 },
    )
    .then(() => true, () => false);

const sectionsOf = (page) => ids(page, '[data-friends-section]', 'data-friends-section');

const within = (page, predicate, arg, ms) =>
  page.waitForFunction(predicate, arg, { timeout: ms, polling: 16 }).then(() => true, () => false);

/**
 * UN DOUBLE TAP RÉEL (#6417) — deux clics au MÊME point, à 120 ms. Un geste
 * optimiste REMPLACE ce qu'il touche : le second clic tombe sur la ligne qui
 * remonte ou le bouton qui a pris la place. `page.dblclick` n'attrape rien, il
 * enchaîne ses deux clics avant le rendu. La porte (`tap-gate.ts`) retient
 * 350 ms ; `TAP_SETTLE_MS` laisse passer la fenêtre avant le geste VOULU suivant.
 */
const TAP_SETTLE_MS = 400;
const doubleTap = async (page, selector) => {
  const point = await page.$eval(selector, (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(120);
  await page.mouse.click(point.x, point.y);
};

const browser = await launchChromium();
try {
  for (const scheme of ['light', 'dark']) {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ]) {
      const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
      const slug = `${scheme}-${width}x${height}`;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR' });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      // ------------------------------------------------ 1 bis. la porte « Amis » de la liste porte les demandes reçues (#6321, #21315)
      await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
      await page.waitForSelector(`${FRIENDS_DOOR} [data-unread]`);
      /* Les cercles qui attendent viennent d'une lecture du même panier, composée après la pastille
         (`use-friends-door-signals.ts`) : lire l'étiquette dès la pastille rendait une annonce incomplète sous
         charge (#22264). On attend que l'annonce dise le cercle, sans lever : si elle ne le dit jamais, le témoin
         ci-dessous nomme le défaut. */
      await awaitCondition(page, (selector) => document.querySelector(selector)?.getAttribute('aria-label')?.endsWith('nouveaux amis suggérés : 2, à voir dans tes cercles : Ami') === true, FRIENDS_DOOR);
      const doorAtStart = await friendsDoor(page);
      /* L'ÉTIQUETTE EST UNE CONCATÉNATION, PAS UNE PHRASE (#21712, depuis #21586).
         `friendsDoorLabel` (`src/components/friends-door.tsx`) compose
         `friends.door.requests.{one,other}` puis, selon l'état du jeu,
         `friends.door.duo.invited` (`, une invitation en duo`), puis les cercles
         qui attendent, `friends.door.circles` (#22738). La recette porte trois
         demandes d'ami, deux personnes suggérées depuis la dernière ouverture (#26118), un duo EN COURS (que le bouton ne dit plus : la flamme
         « jouer » l'a quitté) et aucune invitation : l'annonce dit donc les
         demandes puis le cercle Ami. Geler la seule moitié « demandes » a rendu
         ce témoin rouge le jour où l'annonce s'est enrichie — si elle change
         encore, c'est ici, et le producteur est nommé pour qu'on le trouve. */
      check(
        doorAtStart.count === '5' && doorAtStart.text === '5' && doorAtStart.label === 'Amis, 3 demandes reçues, nouveaux amis suggérés : 2, à voir dans tes cercles : Ami' && doorAtStart.href === '/discover',
        `${label} : la porte « Amis » porte « 5 » (trois demandes, deux nouveaux amis suggérés), l'annonce et mène à la vue Amis (${JSON.stringify(doorAtStart)})`,
      );
      check(doorAtStart.reachable && doorAtStart.height >= TAP_FLOOR, `${label} : la porte « Amis » fait 44 et sa pastille ne lui vole pas son centre`);
      check(doorAtStart.ink !== null && doorAtStart.ink >= WCAG_AA, `${label} : le chiffre de la porte « Amis » tient AA (${doorAtStart.ink})`);
      await page.waitForSelector('[data-floating-menu]');
      await page.click('[data-floating-menu]');
      await page.waitForSelector('[role="menu"] [role="menuitem"]');
      check((await page.$('[role="menuitem"][href="/discover"]')) === null, `${label} : l'échelle n'a plus de barreau « Découvrir »`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('[role="menu"]') === null);

      // ------------------------------------------------ 1. la vue Amis : une liste, sans onglets
      await page.click(FRIENDS_DOOR);
      await page.waitForSelector('[data-friends-section]');
      check(new URL(page.url()).pathname === '/discover', `${label} : la porte ouvre /discover (${page.url()})`);
      const menus = await page.waitForSelector('.floating-menus', { timeout: 8000 }).then(() => true, () => false);
      /* LE RAIL DE SECTIONS (#22495, G1) : la vue s'ouvre sur « Amis » — les amis, « En attente » dessous ; « Tout »
         rend les quatre sections, dans l'ordre. */
      await page.waitForSelector('[data-friends-rail="friends"] [data-friends-chip]');
      await page.waitForSelector('[data-friends-section="sent"]');
      const chips = await ids(page, '[data-friends-chip]', 'data-friends-chip');
      check(JSON.stringify(chips) === JSON.stringify(['all', 'received', 'friends', 'suggestions']), `${label} : les puces « Tout », « À répondre », « Amis », « Suggestions » (${JSON.stringify(chips)})`);
      const opened = await sectionsOf(page);
      check(JSON.stringify(opened) === JSON.stringify(['friends', 'sent']), `${label} : à l'ouverture, la puce « Amis » — les amis puis « En attente » (${JSON.stringify(opened)})`);
      check((await page.$('[data-friends-section="friends"] [data-friend-row="u-bruno"] [data-friend-write]')) !== null, `${label} : la ligne d'un ami et son « Écrire »`);
      await page.click('[data-friends-chip="all"]');
      await page.waitForSelector('[data-friends-section="suggestions"]');
      await page.waitForTimeout(300);
      check(menus, `${label} : les disques flottants sont posés — l'atteignabilité se mesure contre eux`);
      check((await textOf(page, 'header h1')) === 'Amis', `${label} : le titre de l'écran`);
      check((await page.$('[role="tablist"], [role="tab"]')) === null, `${label} : aucun onglet`);
      const sections = await sectionsOf(page);
      check(
        JSON.stringify(sections) === JSON.stringify(['received', 'friends', 'sent', 'suggestions']),
        `${label} : « Tout » — « À répondre », « Amis » et « En attente », « Suggestions », dans l'ordre (${JSON.stringify(sections)})`,
      );
      const searchFirst = await page.evaluate(() => {
        const search = document.querySelector('[data-discover-search]');
        const first = document.querySelector('[data-friends-section]');
        return search !== null && first !== null && (search.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      });
      check(searchFirst, `${label} : la recherche est en tête, avant les sections`);
      check((await page.$('header [data-friends-list]')) === null, `${label} : au repos, l'en-tête ne porte aucune liste à part`);
      check((await page.$('header [data-friends-more] button[aria-haspopup="menu"]')) !== null, `${label} : « Bloqués » reste atteignable derrière ⋯ de l'en-tête, comme iOS`);
      check((await page.$('[data-friends-network]')) === null, `${label} : plus de tuiles « Mon réseau » (#22495, G1)`);
      check((await attrOf(page, 'header button[data-friends-circles]', 'aria-label')) === 'Cercles', `${label} : « Cercles » est un bouton de l'en-tête`);
      check((await presenceDots(page)) === 0, `${label} : aucun point de présence hors des lignes d'amis au premier rendu`);
      await capture(page, `amis-${slug}`);

      // ------------------------------------------------ 2. atteignabilité au repos
      /* LES PUCES DU RAIL : une pastille du kit porte sa cible dans son `::before`, élargi au plancher (`--target-min`) —
         le cadre peint fait 36, la zone qu'un doigt touche 44 (même mesure que `check-profile.mjs`). Chacune retombe sur
         elle-même à son centre ; celle que le rail, qui défile de côté, écrête à son bord est écartée et comptée. */
      const chipReach = await page.$$eval('[data-friends-chip]', (els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          const row = el.closest('.kit-chip-row')?.getBoundingClientRect();
          const clipped = row === undefined || x < row.left || x > row.right || x < 0 || x > innerWidth;
          const hit = clipped ? null : document.elementFromPoint(x, y);
          return {
            puce: el.getAttribute('data-friends-chip'),
            ecrete: clipped,
            ok: clipped || (hit !== null && (hit === el || el.contains(hit))),
            hauteur: Math.max(r.height, Number.parseFloat(getComputedStyle(el, '::before').height) || 0),
          };
        }),
      );
      const chipsAtRest = chipReach.filter((chip) => !chip.ecrete);
      check(
        chipReach.length === 4 && chipsAtRest.length >= 2 && chipReach.every((chip) => chip.ok && chip.hauteur >= TAP_FLOOR),
        `${label} : chaque puce du rail retombe sur elle-même et offre une cible de ${TAP_FLOOR} (${JSON.stringify(chipReach)})`,
      );
      expectReach(
        label,
        'Amis',
        await reachAtRest(page, {
          controls:
            'header a, header button[data-friends-circles], [data-discover-search], #contenu [data-friend-row] button, #contenu [data-request] button, #contenu [data-suggestion] button',
          texts: 'header h1, [data-friends-section] [role="heading"], [data-request] [data-person-name]',
        }),
        4,
        chipsAtRest.length,
      );

      // ------------------------------------------------ 3. la recherche rend chaque relation par son geste
      const relations = {};
      for (const [query, id] of [
        ['amina', 'u-amina'],
        ['chloé', 'u-chloe'],
        ['bruno', 'u-bruno'],
        ['yann', 'u-yann'],
        ['léa', 'u-lea'],
      ]) {
        relations[id] = (await searchFor(page, query, id)) ? await relationshipOf(page, id) : null;
      }
      check(
        JSON.stringify(relations) === JSON.stringify({ 'u-amina': 'pendingReceived', 'u-chloe': 'pendingSent', 'u-bruno': 'friend', 'u-yann': 'blocked', 'u-lea': 'none' }),
        `${label} : chaque relation a SON geste dans la recherche — ${JSON.stringify(relations)}`,
      );
      check((await page.$('[data-friends-section]')) === null, `${label} : pendant une recherche, ses résultats remplacent les sections`);
      check((await attrOf(page, '[data-person="u-lea"] [data-connection="none"]', 'aria-label')) === 'Ajouter Léa Martin', `${label} : « Ajouter » nomme la personne`);
      check((await presenceDots(page)) === 0, `${label} : la recherche ne peint aucun point de présence`);
      const addInk = await contrastOf(page, '[data-person="u-lea"] [data-connection="none"] span');
      await doubleTap(page, '[data-person="u-lea"] [data-connection="none"]');
      const addedInstantly = await within(page, () => document.querySelector('[data-person="u-lea"]')?.getAttribute('data-relationship') === 'pendingSent', null, INSTANT_MS);
      check(addedInstantly, `${label} : « Ajouter » passe « En attente » au geste (< ${INSTANT_MS} ms)`);
      await page.waitForTimeout(TAP_SETTLE_MS);
      check((await relationshipOf(page, 'u-lea')) === 'pendingSent', `${label} : le second tap d'un double tap n'annule pas la demande qu'il vient d'envoyer (#6417)`);
      await searchFor(page, 'bruno', 'u-bruno');
      const friendInk = await contrastOf(page, '[data-person="u-bruno"] [data-connection="friend"]');
      await searchFor(page, 'yann', 'u-yann');
      const blockedInk = await contrastOf(page, '[data-person="u-yann"] [data-connection="blocked"]');
      await capture(page, `amis-recherche-${slug}`);
      await page.fill('[data-discover-search]', '');
      await page.waitForSelector('[data-friends-section="received"]');

      // ------------------------------------------------ 7. inviter par e-mail
      await page.fill('[data-discover-invite-email]', 'pas-une-adresse');
      await page.click('[data-discover-invite-send]');
      check((await page.waitForSelector('[data-discover-invite-feedback="invalid"][role="alert"]', { timeout: 2000 }).then(() => true, () => false)), `${label} : une adresse invalide est refusée sous le champ`);
      await page.fill('[data-discover-invite-email]', 'ada@example.org');
      await page.click('[data-discover-invite-send]');
      check((await page.waitForSelector('[data-discover-invite-feedback="sent"]', { timeout: 3000 }).then(() => true, () => false)), `${label} : l'invitation part et le dit`);
      const inviteInk = await contrastOf(page, '[data-discover-invite-feedback="sent"]');
      await page.$eval('#contenu', (el) => el.scrollTo({ top: 0 }));

      // ------------------------------------------------ 4. « À répondre » : les gestes au tap
      const received = await ids(page, '[data-request-list="received"] [data-request]', 'data-request');
      check(JSON.stringify(received) === JSON.stringify(['fx-fr-amina', 'fx-fr-kwame', 'fx-fr-fatou']), `${label} : les trois demandes reçues, dans l'ordre servi (${JSON.stringify(received)})`);
      await page.waitForTimeout(200);
      const inks = {
        'titre de section': await contrastOf(page, '[data-friends-section="received"] [data-kit-section-title]'),
        nom: await contrastOf(page, '[data-request="fx-fr-amina"] [data-person-name]'),
        identifiant: await contrastOf(page, '[data-request="fx-fr-amina"] [data-person-handle]'),
        message: await contrastOf(page, '[data-request="fx-fr-amina"] [data-request-message]'),
        heure: await contrastOf(page, '[data-request="fx-fr-amina"] time'),
        'raison de suggestion': await contrastOf(page, '[data-suggestion="u-selma"] [data-suggestion-reason]'),
        'Ajouter': addInk,
        Contact: friendInk,
        'Bloqué': blockedInk,
        invitation: inviteInk,
      };
      // « Écrire » n'est plus un texte : c'est le disque de verre du kit (#21983), le même que celui de « Mes amis ».
      // Son encre et son verre sont tenus par le kit (`check-kit.mjs`) ; ici, qu'il EST ce disque, et qu'il se nomme.
      const writeDisc = await page.$eval('[data-suggestion="u-selma"] [data-suggestion-message]', (el) => ({ glass: el.hasAttribute('data-kit-btn-glass'), label: el.getAttribute('aria-label') }));
      check(writeDisc.glass && writeDisc.label === 'Écrire à Selma Okoye', `${label} : « Écrire » d'une suggestion est le disque du kit, nommé (${JSON.stringify(writeDisc)})`);
      await capture(page, `amis-sections-${slug}`);

      await doubleTap(page, '[data-request="fx-fr-kwame"] [data-request-reject]');
      const rejected = await within(page, () => document.querySelector('[data-request="fx-fr-kwame"]:not([data-row-exiting])') === null, null, INSTANT_MS);
      check(rejected, `${label} : refuser retire la ligne au geste (< ${INSTANT_MS} ms)`);
      await page.waitForTimeout(TAP_SETTLE_MS);
      const afterDoubleTap = await ids(page, '[data-request-list="received"] [data-request]', 'data-request');
      check(
        JSON.stringify(afterDoubleTap) === JSON.stringify(['fx-fr-amina', 'fx-fr-fatou']),
        `${label} : le second tap d'un double tap ne refuse pas la demande qui remonte sous le doigt (${JSON.stringify(afterDoubleTap)})`,
      );
      await page.click('[data-request="fx-fr-amina"] [data-request-accept]');
      const acceptedTap = await within(page, () => document.querySelector('[data-request="fx-fr-amina"]:not([data-row-exiting])') === null, null, INSTANT_MS);
      check(acceptedTap, `${label} : accepter retire la ligne au geste (< ${INSTANT_MS} ms)`);
      await page.waitForSelector('[data-discover-announce]:not(:empty)', { timeout: 2000 }).catch(() => null);
      check(((await textOf(page, '[data-discover-announce]')) ?? '').length > 0, `${label} : le geste s'annonce (« ${await textOf(page, '[data-discover-announce]')} »)`);

      // ------------------------------------------------ 4 ter. « Suggestions »
      const suggested = await ids(page, '[data-friends-section="suggestions"] [data-suggestion]', 'data-suggestion');
      check(JSON.stringify(suggested) === JSON.stringify(['u-selma', 'u-tiago', 'u-nora']), `${label} : les trois suggestions du jour (${JSON.stringify(suggested)})`);
      const reasons = await page.$$eval('[data-friends-section="suggestions"] [data-suggestion-reason]', (els) => els.map((el) => el.textContent));
      check(
        JSON.stringify(reasons) === JSON.stringify(['3 amis en commun', 'Aussi dans Dakar Tech', 'Dans les contacts de 2 amis']),
        `${label} : chaque suggestion dit sa raison la plus forte (${JSON.stringify(reasons)})`,
      );
      await page.waitForTimeout(TAP_SETTLE_MS);
      await page.click('[data-suggestion="u-selma"] [data-connection="none"]');
      check(await suggestionBecomes(page, 'u-selma', 'pendingSent'), `${label} : « Ajouter » passe la suggestion « En attente » SUR PLACE, au geste (< ${INSTANT_MS} ms)`);
      const sentNames =
        (await waitForValueSettled(page, () => [...document.querySelectorAll('[data-request-list="sent"] [data-person-name]')].map((el) => el.textContent))) ?? ['(liste instable)'];
      check(!sentNames.includes('Selma Okoye') && sentNames.length > 0, `${label} : la personne ajoutée depuis « Suggestions » n'est pas doublée dans « En attente » (${JSON.stringify(sentNames)})`);
      await page.waitForTimeout(TAP_SETTLE_MS);
      await page.click('[data-suggestion="u-tiago"] [data-suggestion-dismiss]');
      check(await within(page, () => document.querySelector('[data-suggestion="u-tiago"]:not([data-row-exiting])') === null, null, INSTANT_MS), `${label} : écarter retire la suggestion au geste`);

      // ------------------------------------------------ 5. « En attente »
      const sent = await ids(page, '[data-request-list="sent"] [data-request]', 'data-request');
      check(sent.includes('fx-fr-chloe') && sent.some((id) => id !== null && id.includes('u-lea')), `${label} : « En attente » porte Chloé et la demande envoyée à Léa depuis la recherche (${JSON.stringify(sent)})`);
      check((await page.$('[data-request="fx-fr-chloe"] [data-connection="pendingSent"]')) === null, `${label} : la ligne d'une demande envoyée ne redit pas « En attente » — le titre de la section le dit (#22118)`);
      const cancelDisc = await page.$eval('[data-request="fx-fr-chloe"] [data-request-cancel]', (el) => {
        const box = el.getBoundingClientRect();
        return { width: Math.round(box.width), height: Math.round(box.height), glyph: el.querySelector('svg') !== null, text: (el.textContent ?? '').trim() };
      });
      check(cancelDisc.width >= 44 && cancelDisc.height >= 44 && cancelDisc.glyph && cancelDisc.text === '', `${label} : « Annuler » est un rond de 44 px à glyphe, comme dans Mes cercles (${JSON.stringify(cancelDisc)})`);
      await page.waitForTimeout(TAP_SETTLE_MS);
      await page.click('[data-request="fx-fr-chloe"] [data-request-cancel]');
      check(await within(page, () => document.querySelector('[data-request="fx-fr-chloe"]:not([data-row-exiting])') === null, null, INSTANT_MS), `${label} : « Annuler » retire la demande envoyée au geste`);

      // ------------------------------------------------ 4 bis. une seule source : Amina est désormais un contact
      const amina = (await searchFor(page, 'amina', 'u-amina')) ? await relationshipOf(page, 'u-amina') : null;
      check(amina === 'friend', `${label} : la personne acceptée est « Contact » dans la recherche (${amina})`);
      await page.fill('[data-discover-search]', '');

      // ------------------------------------------------ 6. « Bloqués », derrière ⋯ de l'en-tête
      // Prise UNIQUE (revue-correction #6149, issue #7858) : `ConfirmDialog`,
      // partagée avec Réglages › Déconnexion et Mes liens › Supprimer.
      await page.click('header [data-friends-more] button');
      await page.click('[data-friends-more-menu] [data-friends-list="blocked"]');
      await page.waitForSelector('[data-blocked="u-yann"]');
      check(new URL(page.url()).search === '?onglet=blocked', `${label} : « Bloqués » garde son adresse d'avant (${new URL(page.url()).search})`);
      check((await textOf(page, 'header h1')) === 'Bloqués', `${label} : la liste des bloqués porte son titre`);
      check((await attrOf(page, 'header [data-discover-back]', 'href')) === '/discover', `${label} : depuis « Bloqués », le retour ramène à la vue Amis`);
      const unblockInk = await contrastOf(page, '[data-blocked="u-yann"] [data-unblock] span');
      await page.click('[data-blocked="u-yann"] [data-unblock]');
      const dialogOpen = await page.waitForSelector('dialog[data-confirm-dialog="unblock"][open]', { timeout: 2000 }).then(() => true, () => false);
      check(dialogOpen, `${label} : « Débloquer » ouvre une confirmation modale`);
      await capture(page, `amis-debloquer-${slug}`);
      await page.click('[data-confirm-dialog="unblock"] [data-confirm="cancel"]');
      await page.waitForSelector('dialog[data-confirm-dialog="unblock"]', { state: 'detached', timeout: 2000 }).catch(() => null);
      check((await page.$('[data-blocked="u-yann"]')) !== null, `${label} : « Annuler » ferme la confirmation sans débloquer`);
      await page.click('[data-blocked="u-yann"] [data-unblock]');
      await page.click('[data-confirm-dialog="unblock"] [data-confirm="confirm"]');
      check(await within(page, () => document.querySelector('[data-blocked="u-yann"]:not([data-row-exiting]):not([data-row-exiting] *)') === null, null, INSTANT_MS), `${label} : confirmer retire la personne au geste`);
      check((await page.waitForSelector('[data-discover-empty="blocked"]', { timeout: 2000 }).then(() => true, () => false)), `${label} : la liste vide se dessine`);
      const emptyInk = await contrastOf(page, '[data-discover-empty="blocked"] p');
      await page.click('header [data-discover-back]');
      await page.waitForSelector('[data-friends-section]');
      check(new URL(page.url()).search === '', `${label} : le retour rend la vue Amis (${page.url()})`);

      // ------------------------------------------------ 8. contraste AA
      const allInks = { ...inks, 'Débloquer': unblockInk, 'état vide': emptyInk };
      const faibles = Object.entries(allInks).filter(([, ratio]) => ratio === null || ratio < WCAG_AA);
      check(faibles.length === 0, `${label} : chaque texte de la vue Amis tient AA — ${JSON.stringify(allInks)}`);

      // ------------------------------------------------ 1 ter. la porte « Amis » a suivi les gestes
      /* Par le retour de l'en-tête, jamais par un rechargement : le port de
         recette oublie ses gestes avec le processus de la page. */
      await page.click('header [data-discover-back]');
      await page.waitForSelector(`${FRIENDS_DOOR} [data-unread]`);
      const doorAfter = await friendsDoor(page);
      check(doorAfter.count === '1' && doorAfter.label === 'Amis, 1 demande reçue, à voir dans tes cercles : Ami', `${label} : la porte « Amis » a suivi les deux gestes — « 1 », le cercle toujours dit (${JSON.stringify(doorAfter)})`);

      // ------------------------------------------------ 6 bis. les adresses d'avant
      await page.goto(`${BASE}/discover?onglet=requests&demandes=sent`, { waitUntil: 'load' });
      await page.waitForSelector('[data-friends-section="sent"]');
      /* Le FAIT attendu, jamais un délai : la section visée entre dans le champ
         (les sections du dessus arrivent après elle et la repoussent d'abord). */
      await page
        .waitForFunction(
          () => {
            const frameBox = document.getElementById('contenu')?.getBoundingClientRect();
            const box = document.querySelector('[data-friends-section="sent"]')?.getBoundingClientRect();
            return frameBox !== undefined && box !== undefined && document.querySelector('[data-friend-row]') !== null && box.top >= frameBox.top - 1 && box.top < frameBox.bottom;
          },
          null,
          { timeout: 3000 },
        )
        .catch(() => null);
      const oldAddress = await page.evaluate(() => {
        const frame = document.getElementById('contenu');
        const target = document.querySelector('[data-friends-section="sent"]');
        const frameBox = frame?.getBoundingClientRect();
        const box = target?.getBoundingClientRect();
        return {
          panel: frame?.getAttribute('data-discover-panel') ?? null,
          tabs: document.querySelector('[role="tab"]') !== null,
          visible: frameBox !== undefined && box !== undefined && box.top >= frameBox.top - 1 && box.top < frameBox.bottom,
        };
      });
      check(
        oldAddress.panel === 'friends' && !oldAddress.tabs && oldAddress.visible,
        `${label} : l'ancienne adresse des demandes envoyées ouvre la liste, « En attente » dans le champ (${JSON.stringify(oldAddress)})`,
      );
      await page.goto(`${BASE}/discover?onglet=requests`, { waitUntil: 'load' });
      await page.waitForSelector('[data-request="fx-fr-fatou"]');
      await page.waitForLoadState('networkidle');

      // ------------------------------------------------ 10. hors ligne
      await context.setOffline(true);
      await page.waitForSelector('[data-discover-offline]');
      check((await ids(page, '[data-request-list="received"] [data-request]', 'data-request')).length >= 1, `${label} : hors ligne, les demandes restent lisibles et le disent`);
      await page.click('[data-request="fx-fr-fatou"] [data-request-reject]');
      await page.waitForTimeout(150);
      check((await page.$('[data-request="fx-fr-fatou"]')) !== null, `${label} : hors ligne, un geste ne retire rien — rien ne part`);

      // -------------------------------- 10 bis. la pastille ne recouvre pas l'en-tête (#6401)
      await page.waitForSelector('.sync-pill');
      const discoverOverlap = await syncPillOverlap(page, ['header [data-friends-more]', 'header [data-discover-back]']);
      check(discoverOverlap.pill !== null, `${label} : hors ligne, la pastille de synchronisation est posée`);
      check(
        discoverOverlap.covers.length === 0,
        `${label} : hors ligne, la pastille ne recouvre aucun lien de l'en-tête — ${JSON.stringify(discoverOverlap.covers)}`,
      );

      await capture(page, `amis-hors-ligne-${slug}`);
      await context.setOffline(false);

      check((await presenceDots(page)) === 0, `${label} : aucun point de présence hors des lignes d'amis, dans aucun état`);
      check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
      await context.close();

      // ------------------------------------------------ 11. hors ligne à cache FROID (#6419)
      /* La coupure telle que l'application la VOIT (`navigator.onLine`,
         événement `offline`), comme une coque qui garde ses fichiers : le
         chunk se charge, la requête des bloqués est MISE EN PAUSE. */
      const cold = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR' });
      const coldPage = await cold.newPage();
      coldPage.setDefaultTimeout(10_000);
      const coldErrors = [];
      coldPage.on('pageerror', (error) => coldErrors.push(error.message));
      /* Depuis le FLUX, jamais depuis `/chats` (#10593) : la liste lit
         désormais le panier des bloqués (son menu dit « Bloquer » ou
         « Débloquer »), et le cache n'y serait plus froid. */
      await coldPage.goto(`${BASE}/feed`, { waitUntil: 'load' });
      await coldPage.waitForSelector(FRIENDS_DOOR);
      const setNetwork = (online) =>
        coldPage.evaluate((value) => {
          Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => value });
          window.dispatchEvent(new Event(value ? 'online' : 'offline'));
        }, online);
      await setNetwork(false);
      await coldPage.click(FRIENDS_DOOR);
      await coldPage.waitForSelector('header [data-friends-more] button');
      await coldPage.click('header [data-friends-more] button');
      await coldPage.click('[data-friends-more-menu] [data-friends-list="blocked"]');
      const saysOffline = await coldPage.waitForSelector('[data-discover-blocked] [data-discover-offline]', { timeout: 3000 }).then(() => true, () => false);
      const coldState = await coldPage.evaluate(() => ({
        squelette: document.querySelector('[data-discover-skeleton]') !== null,
        occupe: document.getElementById('contenu')?.getAttribute('aria-busy') ?? null,
      }));
      check(saysOffline && !coldState.squelette && coldState.occupe === null, `${label} : à cache froid hors ligne, « Bloqués » dit la coupure — ni squelette, ni aria-busy (${JSON.stringify(coldState)})`);
      const coldCopy = (await coldPage.textContent('[data-discover-blocked] [data-discover-offline]').catch(() => null)) ?? '';
      check(
        coldCopy.includes('La liste se chargera dès le retour du réseau.') && !coldCopy.includes('dernier chargement'),
        `${label} : à cache froid, l'annonce ne promet aucune liste déjà chargée (« ${coldCopy} »)`,
      );
      await capture(coldPage, `amis-hors-ligne-froid-${slug}`);
      await setNetwork(true);
      const resumed = await coldPage.waitForSelector('[data-blocked="u-yann"]', { timeout: 5000 }).then(() => true, () => false);
      check(resumed, `${label} : au retour du réseau, les bloqués se chargent seuls`);
      check(coldErrors.length === 0, `${label} : aucune erreur de page à cache froid — ${JSON.stringify(coldErrors)}`);
      await cold.close();
    }
  }

  /* L'EN-TÊTE TIENT DANS SA LARGEUR (#18196, #21317, #22495) — le titre, « Cercles » et le
     disque ⋯ qui range « Bloqués » restent dans l'en-tête à 320, sans
     défilement horizontal de la page, dans les langues les plus longues. */
  for (const locale of ['es', 'pt', 'de', 'it', 'ar', 'fr']) {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, locale });
    const page = await context.newPage();
    await page.goto(`${BASE}/discover`, { waitUntil: 'load' });
    await page.waitForSelector('header [data-friends-more]');
    await page.evaluate(() => document.fonts.ready);
    const layout = await waitForValueSettled(page, () => {
      const header = document.querySelector('header');
      const box = header?.getBoundingClientRect();
      return {
        spill:
          box === undefined
            ? ['(aucun en-tête)']
            : [...document.querySelectorAll('header [data-friends-more], header [data-friends-circles], header [data-discover-back]')]
                .map((part) => ({ part, rect: part.getBoundingClientRect() }))
                .filter(({ rect }) => rect.left < box.left - 0.5 || rect.right > box.right + 0.5)
                .map(({ part }) => part.textContent.trim()),
        titleWidth: document.querySelector('header h1')?.getBoundingClientRect().width ?? 0,
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    const spill = layout?.spill ?? ['(mise en page instable)'];
    const pageWidth = layout?.pageWidth ?? Number.POSITIVE_INFINITY;
    check(spill.length === 0, `${locale} 320×568 : les liens de l'en-tête tiennent dans l'en-tête (${JSON.stringify(spill)})`);
    check((layout?.titleWidth ?? 0) >= 40, `${locale} 320×568 : le titre garde de la place (${layout?.titleWidth})`);
    check(pageWidth <= 320, `${locale} 320×568 : aucun défilement horizontal de la page (${pageWidth})`);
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
console.log('\n  La vue Amis se lit, se manipule, s’atteint et tient AA.\n');
