#!/usr/bin/env node
/**
 * LA FEUILLE DE DÉTAIL D'UNE PUBLICATION, DANS UN VRAI NAVIGATEUR (#21167,
 * planche `docs/product/planche-carte-publication-en-conversation.html`
 * § 1 et 7.2).
 *
 * Les témoins `bun test` prouvent les LOIS sous happy-dom : le clic simple est
 * retenu, la feuille se monte, la vue porte sa provenance. Ce que happy-dom ne
 * sait pas dire, et que ce gate mesure dans Chromium, sur le fil hors liste
 * `c-carte-publication` (`fixtures-content-card.ts`) :
 *
 *  1. **UN TOUCHER SUR LA FACE OUVRE LA FEUILLE** au-dessus de la conversation,
 *     sans changer d'adresse : la carte du fil entière et son fil de
 *     commentaires, dans un `<dialog>` MODAL (`:modal`), nommé « Publication » ;
 *  2. **ÉCHAP LA FERME ET REND LE FOCUS À LA CARTE** — jamais à `<body>` ;
 *  3. **LE RETOUR DU NAVIGATEUR** (celui de la coque Android) ferme la feuille,
 *     PAS la conversation ;
 *  4. **LE ✕ LA FERME** aussi, focus rendu ;
 *  5. **AU CLAVIER** : la carte s'atteint et Entrée ouvre la même feuille ;
 *  6. **CMD/CTRL+CLIC** reste au navigateur : un nouvel onglet sur l'adresse
 *     du contenu, et aucune feuille dans la conversation ;
 *  7. **SUR UN TÉLÉPHONE ELLE PREND L'ÉCRAN, SUR UN ORDINATEUR C'EST UNE
 *     FENÊTRE** bornée (`Sheet`, `fullscreen`) — mesuré au rectangle ;
 *  8. **LA RANGÉE D'ACTION** (#21175, planche § 7.3) : « Copier le lien »
 *     écrit l'adresse canonique du contenu et le dit, sans ouvrir ; toucher le
 *     titre n'ouvre rien ;
 *  9. **LES GESTES DE LA BULLE PASSENT D'ABORD** : un glissé commencé sur la
 *     face n'ouvre pas la feuille, et un appui long y ouvre le menu du
 *     message, jamais la feuille ;
 * 10. **AUCUNE ERREUR DE PAGE**, dans les deux schémas.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { awaitCondition, awaitFact } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });

const failures = [];
const check = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else {
    console.log(`  ÉCHEC ${what}`);
    failures.push(what);
  }
};

const CONVERSATION = 'c-carte-publication';
const POST = '6650a1c0ffee0000000ca7d0';
const CARD = '[data-message="cc-1"] article[data-content-card="card"]';
const CARD_LINK = `${CARD} a[data-content-card-open]`;
const MESSAGE_MENU = '[data-message-menu-rail]';
const SHEET = `dialog[data-publication-detail="${POST}"]`;

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const sheetOpen = (page) => awaitCondition(page, (selector) => document.querySelector(selector)?.matches(':modal') === true, SHEET);
/**
 * FERMÉE, ET SON ENTRÉE D'HISTOIRE RENDUE : la feuille pose une entrée au
 * même adresse (`useBackDismiss`) et, fermée par Échap ou le ✕, la rend par un
 * `history.back()` dont le `popstate` arrive un instant plus tard. Un toucher
 * plus rapide que ce retour serait refermé par lui — aucun doigt ne l'est, un
 * script si : le gate attend donc l'état que le lecteur trouve.
 */
const sheetGone = (page) =>
  awaitCondition(
    page,
    (selector) => document.querySelector(selector) === null && (window.history.state === null || typeof window.history.state !== 'object' || !('backDismiss' in window.history.state)),
    SHEET,
  );
const focusOnCard = (page) => awaitCondition(page, (selector) => document.activeElement === document.querySelector(selector), CARD_LINK);
const pathOf = (page) => new URL(page.url()).pathname;
const faceCenter = async (page) => {
  const box = await (await page.$(`${CARD} [data-content-card-face]`))?.boundingBox();
  return box === null || box === undefined ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const noSheetAfter = async (page) => {
  await page.waitForTimeout(400);
  return (await page.$(SHEET)) === null;
};

/** Toucher la FACE : le lien étiré est dessous, les bandes posées dessus. */
const tapFace = async (page) => {
  const face = await page.$(`${CARD} [data-content-card-face]`);
  const box = await face?.boundingBox();
  if (box === null || box === undefined) return false;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  return true;
};

const browser = await launchChromium();
try {
  for (const [scheme, width, height] of [
    ['light', 390, 844],
    ['dark', 1280, 800],
  ]) {
    const label = `${scheme === 'light' ? 'clair' : 'sombre'} ${width}×${height}`;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'fr-FR' });
    await context.addInitScript(() => {
      window.__copied = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => void window.__copied.push(text) } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // ------------------------------------------------ la carte dans la conversation
    await page.goto(`${BASE}/c/${CONVERSATION}`, { waitUntil: 'load' });
    check(await awaitFact(page.locator(CARD_LINK)), `${label} : la bulle déplie la carte de la publication`);
    const address = pathOf(page);

    // ------------------------------------------------ 1. un toucher ouvre la feuille
    check(await tapFace(page), `${label} : la face de la carte se touche`);
    check(await sheetOpen(page), `${label} : toucher la face ouvre la feuille de détail, en <dialog> modal`);
    check(pathOf(page) === address, `${label} : l'adresse reste celle de la conversation (${pathOf(page)})`);
    check(await awaitFact(page.locator(`${SHEET} [data-feed-card-id="${POST}"]`)), `${label} : la feuille montre la carte entière de la publication`);
    check((await page.textContent(`${SHEET} [data-sheet-title]`))?.trim() === 'Publication', `${label} : la feuille est nommée « Publication »`);
    check(((await page.textContent(SHEET)) ?? '').includes('Commentaires'), `${label} : la feuille porte le fil de commentaires`);

    // ------------------------------------------------ 7. géométrie
    const box = await page.$eval(SHEET, (el) => {
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height };
    });
    if (width < 768) check(box.width >= width - 1 && box.height >= height - 1, `${label} : sur un téléphone la feuille prend l'écran (${JSON.stringify(box)})`);
    else check(box.width <= 641 && box.width < width && box.height < height, `${label} : sur un ordinateur la feuille est une fenêtre bornée (${JSON.stringify(box)})`);
    await capture(page, `feuille-${scheme}-${width}x${height}`);

    // ------------------------------------------------ 2. Échap
    await page.keyboard.press('Escape');
    check(await sheetGone(page), `${label} : Échap ferme la feuille`);
    check(await focusOnCard(page), `${label} : le focus revient à la carte, jamais à <body>`);
    check(pathOf(page) === address, `${label} : la conversation est toujours là après Échap`);

    // ------------------------------------------------ 3. le retour du navigateur
    await tapFace(page);
    check(await sheetOpen(page), `${label} : la feuille se rouvre`);
    await page.goBack();
    check(await sheetGone(page), `${label} : le retour du navigateur ferme la feuille`);
    check(pathOf(page) === address && (await awaitFact(page.locator(CARD_LINK))), `${label} : le retour ne quitte PAS la conversation (${pathOf(page)})`);

    // ------------------------------------------------ 4. le ✕
    await tapFace(page);
    check(await sheetOpen(page), `${label} : la feuille se rouvre encore`);
    await page.click(`${SHEET} [data-sheet-close]`);
    check(await sheetGone(page), `${label} : le ✕ ferme la feuille`);
    check(await focusOnCard(page), `${label} : après le ✕, le focus revient à la carte`);

    // ------------------------------------------------ 5. au clavier
    await page.focus(CARD_LINK);
    await page.keyboard.press('Enter');
    check(await sheetOpen(page), `${label} : au clavier, Entrée sur la carte ouvre la même feuille`);
    await page.keyboard.press('Escape');
    check(await sheetGone(page), `${label} : et Échap la referme`);

    // ------------------------------------------------ 6. Cmd/Ctrl+clic
    const [opened] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }).catch(() => null),
      page.click(CARD_LINK, { modifiers: ['ControlOrMeta'], position: { x: 8, y: 8 }, force: true }),
    ]);
    const openedUrl = opened === null ? '' : (await opened.waitForLoadState('domcontentloaded').then(() => opened.url(), () => opened.url()));
    check(openedUrl.includes(`/post/${POST}`), `${label} : Cmd/Ctrl+clic ouvre l'adresse du contenu dans un nouvel onglet (${openedUrl})`);
    check((await page.$(`${SHEET}[open]`)) === null, `${label} : et n'ouvre aucune feuille dans la conversation`);
    await opened?.close();

    // ------------------------------------------------ 8. la rangée d'action
    await page.click(`${CARD} button[data-content-card-copy]`);
    const copied = await awaitCondition(page, () => window.__copied.length > 0);
    const written = await page.evaluate(() => window.__copied[0] ?? '');
    check(copied && written.endsWith(`/post/${POST}`) && !written.includes('/l/'), `${label} : Copier le lien écrit l'adresse canonique du contenu (${written})`);
    check(await awaitFact(page.locator(`${CARD} [data-content-card-notice]`, { hasText: 'Lien copié' })), `${label} : et le dit sur la carte`);
    check(await noSheetAfter(page), `${label} : Copier le lien n'ouvre aucune feuille`);
    await page.click(`${CARD} [data-content-card-title]`);
    check(await noSheetAfter(page), `${label} : toucher le titre n'ouvre rien`);

    // ------------------------------------------------ 9. les gestes de la bulle
    const center = await faceCenter(page);
    check(center !== null, `${label} : la face se mesure`);
    if (center !== null) {
      await page.mouse.move(center.x, center.y);
      await page.mouse.down();
      await page.mouse.move(center.x + 70, center.y + 2, { steps: 6 });
      await page.mouse.up();
      check(await noSheetAfter(page), `${label} : un glissé commencé sur la face n'ouvre pas la feuille`);
      await page.mouse.move(center.x, center.y);
      await page.mouse.down();
      await page.waitForTimeout(600);
      await page.mouse.up();
      check(await awaitFact(page.locator(MESSAGE_MENU)), `${label} : un appui long sur la face ouvre le menu du message`);
      check((await page.$(SHEET)) === null, `${label} : et jamais la feuille`);
      await page.keyboard.press('Escape');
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
console.log('\n  La carte ouvre sa feuille au-dessus de la conversation ; Échap, ✕ et retour la ferment, le focus revient à la carte.\n');
