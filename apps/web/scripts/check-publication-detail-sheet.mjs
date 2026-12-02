#!/usr/bin/env node
/**
 * LA CARTE D'UNE PUBLICATION, DANS UN VRAI NAVIGATEUR (#21167, refondu par
 * #21307, parapluie #21305, directive porteur du 2026-12-02 : « toucher la
 * carte ouvre le FLUX positionné, jamais le détail »). Le nom du fichier est
 * resté celui du gate qu'il remplace : la CI l'appelle par ce chemin.
 *
 * Les témoins `bun test` prouvent les LOIS sous happy-dom ; ce gate mesure dans
 * Chromium, sur le fil hors liste `c-carte-publication`
 * (`fixtures-content-card.ts`) :
 *
 *  1. **LE LIEN NE DOUBLE PAS LA CARTE** : la bulle montre la carte, et le
 *     texte lu ne porte plus l'adresse qu'elle représente ;
 *  2. **UN TOUCHER SUR LA FACE OUVRE LE FIL** positionné sur la publication
 *     (`/feed?post=<id>`), la publication EN TÊTE — jamais une feuille de
 *     détail ;
 *  3. **LE RETOUR DU NAVIGATEUR** ramène à la conversation, carte présente ;
 *  4. **AU CLAVIER** : la carte s'atteint par son lien nommé, Entrée ouvre le
 *     même fil ;
 *  5. **CMD/CTRL+CLIC** reste au navigateur : un nouvel onglet, et la
 *     conversation ne bouge pas ;
 *  6. **AUCUNE BARRE DU BAS** : ni copier, ni ouvrir, ni titre ; « Envoyer »
 *     se tient dans la rangée des compteurs, juste avant le favori, et ouvre
 *     la vue d'envoi, dont « Partager » (hors Meeshy) vient en tête ;
 *  7. **LES GESTES DE LA BULLE PASSENT D'ABORD** : un glissé commencé sur la
 *     face ne navigue pas, un appui long ouvre le menu du message ;
 *  8. **AUCUNE ERREUR DE PAGE**, dans les deux schémas.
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
const SHEET = 'dialog[data-publication-detail]';
const SEND_SHEET = '[data-send-sheet-frame]';

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const pathOf = (page) => new URL(page.url()).pathname;
const inFeedOnPost = (page) =>
  awaitCondition(
    page,
    (post) => {
      const url = new URL(window.location.href);
      if (url.pathname !== '/feed' || url.searchParams.get('post') !== post) return false;
      const first = document.querySelector('[data-feed-card-id]');
      return first?.getAttribute('data-feed-card-id') === post;
    },
    POST,
  );
const faceCenter = async (page) => {
  const box = await (await page.$(`${CARD} [data-content-card-face]`))?.boundingBox();
  return box === null || box === undefined ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const stillHere = async (page, address) => {
  await page.waitForTimeout(400);
  return pathOf(page) === address && (await page.$(SHEET)) === null;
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
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // ------------------------------------------------ la carte dans la conversation
    await page.goto(`${BASE}/c/${CONVERSATION}`, { waitUntil: 'load' });
    check(await awaitFact(page.locator(CARD_LINK)), `${label} : la bulle déplie la carte de la publication`);
    const address = pathOf(page);
    await capture(page, `carte-${scheme}-${width}x${height}`);

    // ------------------------------------------------ 1. le lien ne double pas la carte
    const bubbleText = await page.$eval('[data-message="cc-1"]', (el) => [...el.querySelectorAll('[data-rich-text]')].map((n) => n.textContent ?? '').join(' '));
    check(!bubbleText.includes(`/post/${POST}`) && !bubbleText.includes('/l/'), `${label} : le texte de la bulle ne répète pas l'adresse de la carte (${JSON.stringify(bubbleText)})`);

    // ------------------------------------------------ 6. aucune barre du bas ; Envoyer avant le favori
    check((await page.$(`${CARD} [data-content-card-copy], ${CARD} [data-content-card-title], ${CARD} .content-card-actions`)) === null, `${label} : la carte n'a plus de barre du bas (copier, titre, ouvrir)`);
    const stats = await page.$$eval(`${CARD} [data-band="stats"] [data-stat]`, (nodes) => nodes.map((n) => n.getAttribute('data-stat')));
    const send = stats.indexOf('send');
    check(send >= 0 && stats[send + 1] === 'favorites', `${label} : « Envoyer » se tient juste avant le favori (${JSON.stringify(stats)})`);
    await page.click(`${CARD} [data-content-card-send]`);
    check(await awaitFact(page.locator(SEND_SHEET)), `${label} : « Envoyer » ouvre la vue d'envoi`);
    const first = await page.$eval(`${SEND_SHEET} [data-send-action]`, (el) => ({ id: el.getAttribute('data-send-action'), text: el.textContent?.trim() })).catch(() => null);
    check(first?.id === 'share-out' && first?.text === 'Partager', `${label} : dans la vue d'envoi, « Partager » vient en tête (${JSON.stringify(first)})`);
    await capture(page, `envoyer-${scheme}-${width}x${height}`);
    await page.keyboard.press('Escape');
    check(await awaitCondition(page, (selector) => document.querySelector(selector) === null, SEND_SHEET), `${label} : Échap ferme la vue d'envoi`);
    check(pathOf(page) === address, `${label} : et la conversation est toujours là`);

    // ------------------------------------------------ 7. les gestes de la bulle
    const center = await faceCenter(page);
    check(center !== null, `${label} : la face se mesure`);
    if (center !== null) {
      await page.mouse.move(center.x, center.y);
      await page.mouse.down();
      await page.mouse.move(center.x + 70, center.y + 2, { steps: 6 });
      await page.mouse.up();
      check(await stillHere(page, address), `${label} : un glissé commencé sur la face ne navigue pas`);
      await page.mouse.move(center.x, center.y);
      await page.mouse.down();
      await page.waitForTimeout(600);
      await page.mouse.up();
      check(await awaitFact(page.locator(MESSAGE_MENU)), `${label} : un appui long sur la face ouvre le menu du message`);
      check(await stillHere(page, address), `${label} : et ne navigue pas`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }

    // ------------------------------------------------ 5. Cmd/Ctrl+clic
    const [opened] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }).catch(() => null),
      page.click(CARD_LINK, { modifiers: ['ControlOrMeta'], position: { x: 8, y: 8 }, force: true }),
    ]);
    const openedUrl = opened === null ? '' : await opened.waitForLoadState('domcontentloaded').then(() => opened.url(), () => opened.url());
    check(openedUrl.includes(`post=${POST}`), `${label} : Cmd/Ctrl+clic ouvre le fil positionné dans un nouvel onglet (${openedUrl})`);
    check(await stillHere(page, address), `${label} : et la conversation ne bouge pas`);
    await opened?.close();

    // ------------------------------------------------ 2. un toucher ouvre le fil positionné
    check(await tapFace(page), `${label} : la face de la carte se touche`);
    check(await inFeedOnPost(page), `${label} : toucher la face ouvre le fil, la publication en tête (${page.url()})`);
    check((await page.$(SHEET)) === null, `${label} : et jamais la feuille de détail`);
    await capture(page, `fil-${scheme}-${width}x${height}`);

    // ------------------------------------------------ 3. le retour du navigateur
    await page.goBack();
    check(await awaitFact(page.locator(CARD_LINK)), `${label} : le retour ramène à la conversation, carte présente`);
    check(pathOf(page) === address, `${label} : à son adresse (${pathOf(page)})`);

    // ------------------------------------------------ 4. au clavier
    await page.focus(CARD_LINK);
    await page.keyboard.press('Enter');
    check(await inFeedOnPost(page), `${label} : au clavier, Entrée sur la carte ouvre le même fil`);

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
console.log('\n  La carte remplace son lien, n\'a plus de barre du bas, s\'envoie depuis ses compteurs et ouvre le fil positionné.\n');
