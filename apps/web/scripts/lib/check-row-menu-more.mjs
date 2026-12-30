/**
 * 15 — LES ENTRÉES D'iOS DU MENU D'UNE LIGNE ONT UN EFFET (#10593).
 *
 * `bun test` prouve les lois (les entrées et leurs conditions, les sous-menus,
 * l'optimiste et son retour arrière) ; il ne traverse pas le CÂBLAGE de
 * l'écran. Ce témoin, sur le `dist` construit, touche chaque entrée et lit
 * l'écran :
 *
 *  a. « Favori › 🔥 » pose l'emoji à côté du nom, et la puce « Favoris » ne
 *     rend que cette conversation ;
 *  b. « Déplacer vers… › Proches » range la ligne dans la section de la
 *     catégorie ;
 *  c. « Renommer » change le nom lu, et un champ vide rend le nom d'origine ;
 *  d. « Bloquer » sur un direct passe par la confirmation, puis la ligne part
 *     aux archives, où son menu dit « Débloquer » ;
 *  e. au clavier, la flèche vers la fin de ligne entre dans un sous-menu (le
 *     focus sur « Retour »), la flèche inverse en sort, Échap referme.
 *
 * Extrait dès sa naissance : l'hôte (`check-list-actions.mjs`) est au seuil
 * de découpage de 1000 lignes. `check` est REMIS par l'hôte.
 */
import { FACT_CEILING_MS, awaitCondition } from './await-fact.mjs';
import { revealRow } from './reveal-row.mjs';

const GROUP = 'c-deploiement';
/** Le groupe que le lecteur a créé (`READER_CREATED_GROUP_ID`, `fixtures-pagination.ts`) : le seul où il renomme (#11211). */
const CREATED_GROUP = 'c-page-04';
const DIRECT = 'c-amina';
const BUTTON = 'button[aria-label="Actions de conversation"]';

const openMenuOf = async (page, row) => {
  await revealRow(page, row);
  await page.evaluate(({ row, button }) => document.querySelector(`[data-row="${row}"] ${button}`)?.focus(), { row, button: BUTTON });
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role="menu"]');
};

/**
 * La section d'une rangée, lue APRÈS l'avoir ramenée à l'écran (#22244) : déplacée vers sa catégorie, la rangée peut
 * quitter le champ, et la liste virtualisée la démonte. Une attente qui exige la rangée MONTÉE expirait alors, puis la
 * lecture levait — un rouge du témoin, pas de l'écran. Ne lève jamais : rend la dernière section lue, ou `null`.
 */
const sectionOnceSettled = async (page, row, expected) => {
  const readSection = () =>
    page.$eval(`[data-row="${row}"]`, (el) => el.closest('[data-section]')?.getAttribute('data-section') ?? null).catch(() => null);
  const deadline = Date.now() + FACT_CEILING_MS;
  let section = null;
  while (Date.now() < deadline) {
    await revealRow(page, row);
    section = await readSection();
    if (section === expected) return section;
    await page.waitForTimeout(25);
  }
  return section;
};

const pick = async (page, label) => {
  await page.click(`[role="menu"] button:text-is("${label}")`);
};

const rowIds = (page) => page.$$eval('[data-row]', (els) => els.map((el) => el.dataset.row));

export async function checkRowMenuMore({ browser, base, check }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'fr-FR' });
  const page = await context.newPage();
  await page.goto(`${base}/chats`, { waitUntil: 'load' });
  await page.waitForSelector(`[data-row="${GROUP}"] [data-name]`);

  // a. le favori
  await openMenuOf(page, GROUP);
  await pick(page, 'Favori');
  await pick(page, '🔥');
  await awaitCondition(page, (row) => document.querySelector(`[data-row="${row}"] [data-favorite]`) !== null, GROUP);
  const favorite = await page.$eval(`[data-row="${GROUP}"]`, (row) => row.querySelector('[data-favorite]')?.textContent ?? null);
  check(favorite === '🔥', `« Favori › 🔥 » pose l'emoji à côté du nom (${JSON.stringify(favorite)})`);
  /* « Favoris » est rangé derrière « Plus » (épure #18361) : on l'ouvre comme la personne, si la puce n'est pas là. */
  if ((await page.locator('nav[data-list-filters] button[data-list-filter="favorites"]').count()) === 0) await page.click('nav[data-list-filters] [data-list-filters-more]');
  await page.click('nav[data-list-filters] button[data-list-filter="favorites"]');
  await awaitCondition(page, () => document.querySelectorAll('[data-row]').length === 1);
  const favorites = await rowIds(page);
  check(JSON.stringify(favorites) === JSON.stringify([GROUP]), `la puce « Favoris » ne rend que la conversation au favori (${JSON.stringify(favorites)})`);
  await page.click('button:text-is("Tous")');
  await page.waitForSelector(`[data-row="${DIRECT}"]`);

  // b. déplacer vers une catégorie
  await openMenuOf(page, GROUP);
  await pick(page, 'Déplacer vers…');
  await pick(page, 'Proches');
  const section = await sectionOnceSettled(page, GROUP, 'category:cat-proches');
  check(section === 'category:cat-proches', `« Déplacer vers… › Proches » range la ligne dans la section de la catégorie (${section})`);

  // c. un membre ne renomme pas, il quitte (#11211) ; le créateur renomme, puis rend le nom d'origine
  await openMenuOf(page, GROUP);
  const memberLabels = await page.$$eval('[role="menu"] button', (els) => els.map((el) => el.textContent));
  check(
    !memberLabels.includes('Renommer') && memberLabels.includes('Quitter'),
    `un simple membre de « ${GROUP} » n'a pas « Renommer », il a « Quitter » (${JSON.stringify(memberLabels)})`,
  );
  await page.keyboard.press('Escape');
  await revealRow(page, CREATED_GROUP);
  const nameOf = () => page.$eval(`[data-row="${CREATED_GROUP}"] [data-name]`, (el) => el.textContent);
  const original = await nameOf();
  for (const [typed, expected] of [
    ['  Projet X  ', 'Projet X'],
    ['', original],
  ]) {
    await openMenuOf(page, CREATED_GROUP);
    await pick(page, 'Renommer');
    await page.waitForSelector('dialog[data-rename-dialog] input');
    await page.fill('dialog[data-rename-dialog] input', typed);
    await page.click('[data-rename="save"]');
    await awaitCondition(page, ({ row, name }) => document.querySelector(`[data-row="${row}"] [data-name]`)?.textContent === name, { row: CREATED_GROUP, name: expected });
    const name = await nameOf();
    check(name === expected, `« Renommer » avec ${JSON.stringify(typed)} : la ligne lit « ${expected} » (${JSON.stringify(name)})`);
  }

  // d. bloquer un direct, derrière « Plus d’options » comme sur iOS (#21704)
  await openMenuOf(page, DIRECT);
  const mainLabels = await page.$$eval('[role="menu"] button', (els) => els.map((el) => el.textContent));
  check(
    !mainLabels.includes('Bloquer') && !mainLabels.includes('Archiver') && mainLabels.includes('Plus d’options'),
    `Archiver et Bloquer vivent sous « Plus d’options », pas au premier niveau (${JSON.stringify(mainLabels)})`,
  );
  await pick(page, 'Plus d’options');
  await pick(page, 'Bloquer');
  const asked = await page.waitForSelector('dialog[data-confirm-dialog="conversation-block"]', { timeout: 2000 }).then(() => true, () => false);
  check(asked, '« Bloquer » passe par la confirmation');
  await page.click('dialog[data-confirm-dialog="conversation-block"] [data-confirm="confirm"]');
  await awaitCondition(page, (row) => document.querySelector(`[data-row="${row}"]`) === null, DIRECT);
  const afterBlock = await rowIds(page);
  check(!afterBlock.includes(DIRECT), `bloqué, le direct quitte la liste pour les archives (${JSON.stringify(afterBlock)})`);
  await page.click('button:text-is("Archivées")');
  await page.waitForSelector(`[data-row="${DIRECT}"]`);
  await openMenuOf(page, DIRECT);
  await pick(page, 'Plus d’options');
  const unblock = await page.$$eval('[role="menu"] button', (els) => els.map((el) => el.textContent));
  check(unblock.includes('Débloquer') && !unblock.includes('Bloquer'), `aux archives, son menu dit « Débloquer » (${JSON.stringify(unblock)})`);
  await page.keyboard.press('Escape');
  await page.click('button:text-is("Tous")');

  // e. le clavier entre et sort d'un sous-menu
  await openMenuOf(page, GROUP);
  await awaitCondition(page, () => document.querySelector('[role="menu"]')?.contains(document.activeElement) === true);
  for (let i = 0; i < 15; i += 1) {
    if ((await page.evaluate(() => document.activeElement?.textContent)) === 'Favori') break;
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('ArrowRight');
  await awaitCondition(page, () => document.activeElement?.getAttribute('aria-label') === 'Retour, Favori');
  const entered = await page.evaluate(() => ({
    menu: document.querySelector('[role="menu"]')?.getAttribute('aria-label'),
    focus: document.activeElement?.getAttribute('aria-label'),
  }));
  check(entered.menu === 'Favori' && entered.focus === 'Retour, Favori', `Flèche droite entre dans « Favori », le focus sur le retour (${JSON.stringify(entered)})`);
  await page.keyboard.press('ArrowLeft');
  await awaitCondition(page, () => document.activeElement?.textContent === 'Favori');
  const left = await page.evaluate(() => ({
    menu: document.querySelector('[role="menu"]')?.getAttribute('aria-label'),
    focus: document.activeElement?.textContent,
  }));
  check(left.menu === 'Actions de conversation' && left.focus === 'Favori', `Flèche gauche ramène au menu, le focus sur « Favori » (${JSON.stringify(left)})`);
  for (let i = 0; i < 15; i += 1) {
    if ((await page.evaluate(() => document.activeElement?.textContent)) === 'Plus d’options') break;
    await page.keyboard.press('ArrowDown');
  }
  const beforeMore = await page.evaluate(() => document.activeElement?.textContent ?? null);
  await page.keyboard.press('ArrowRight');
  const enteredMore = await awaitCondition(page, () => document.querySelector('[role="menu"]:not([data-leaving])')?.getAttribute('aria-label') === 'Plus d’options');
  check(enteredMore, `Flèche droite sur « Plus d’options » ouvre le sous-menu (focus avant : ${JSON.stringify(beforeMore)})`);
  await page.keyboard.press('Escape');
  await awaitCondition(page, () => document.activeElement?.textContent === 'Plus d’options');
  const backFromMore = await page.evaluate(() => document.querySelector('[role="menu"]:not([data-leaving])')?.getAttribute('aria-label') ?? null);
  check(backFromMore === 'Actions de conversation', `Échap dans « Plus d’options » ramène au menu sans le fermer (${JSON.stringify(backFromMore)})`);
  await page.keyboard.press('Escape');
  const closed = await page.evaluate((button) => ({ menu: document.querySelector('[role="menu"]:not([data-leaving])') !== null, focus: document.activeElement?.matches(button) === true }), BUTTON);
  check(!closed.menu && closed.focus, `Échap referme et rend le focus au bouton (${JSON.stringify(closed)})`);

  // f. tenir la ligne ouvre l'aperçu au-dessus des actions (#11211) — sans `contextmenu`, comme Safari iOS
  const rowBox = await page.$eval(`[data-row="${GROUP}"] [data-name]`, (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(rowBox.x, rowBox.y);
  await page.mouse.down();
  await page.waitForSelector('[data-conversation-peek] [data-peek-card]', { timeout: 4000 });
  await page.mouse.up();
  const peek = await page.evaluate(() => {
    const card = document.querySelector('[data-conversation-peek] [data-peek-card]');
    const style = card === null ? null : getComputedStyle(card);
    const box = card?.getBoundingClientRect();
    return {
      dialog: (card?.closest('[role="dialog"][aria-modal="true"]')?.querySelector('[role="menu"]') ?? null) !== null,
      transform: style?.transform ?? null,
      filter: style?.filter ?? null,
      rows: card?.querySelectorAll('[data-peek-row]').length ?? 0,
      left: box?.left ?? -1,
      right: box === undefined ? -1 : window.innerWidth - box.right,
      width: box?.width ?? 0,
      menu: document.querySelector('[data-conversation-peek] [role="menu"]') !== null,
      path: location.pathname,
    };
  });
  check(
    peek.dialog === true && peek.menu && peek.transform === 'none' && peek.filter === 'none' && Math.abs(peek.width - Math.round(0.8 * (390 - 24))) <= 1 && Math.abs(peek.left - peek.right) <= 1 && peek.left >= 40 && peek.path === '/chats',
    `tenir « ${GROUP} » ouvre l'aperçu net (ni transform ni filtre), dans une couche modale qui porte ses actions, à 80 % de la largeur utile et centré, la liste visible de chaque côté (#17274), au-dessus de ses actions, sans ouvrir le fil (${JSON.stringify(peek)})`,
  );
  await page.keyboard.press('Escape');
  // l'aperçu qui SORT (`data-leaving`, le temps du fondu — #18324) n'est plus ouvert
  const peekClosed = await page.evaluate((button) => ({ peek: document.querySelector('[data-conversation-peek-cluster]:not([data-leaving])') !== null, focus: document.activeElement?.matches(button) === true }), BUTTON);
  check(!peekClosed.peek && peekClosed.focus, `Échap referme l'aperçu et rend le focus au bouton ⋮ (${JSON.stringify(peekClosed)})`);

  // g. le voile qu'on voit autour de la carte se touche pour fermer (#17274) — l'aperçu d'avant a fini de sortir
  await awaitCondition(page, () => document.querySelector('[data-conversation-peek]') === null);
  await page.mouse.move(rowBox.x, rowBox.y);
  await page.mouse.down();
  await page.waitForSelector('[data-conversation-peek] [data-peek-card]', { timeout: 4000 });
  await page.mouse.up();
  const beside = await page.$eval('[data-conversation-peek] [data-peek-card]', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(beside.x, beside.y);
  await awaitCondition(page, () => document.querySelector('[data-conversation-peek]') === null).catch(() => {});
  const veilClosed = await page.evaluate(() => ({ peek: document.querySelector('[data-conversation-peek]') !== null, path: location.pathname }));
  check(!veilClosed.peek && veilClosed.path === '/chats', `toucher le voile à côté de la carte ferme l'aperçu sans ouvrir de fil (${JSON.stringify({ ...veilClosed, beside })})`);

  await context.close();
}
