/**
 * LE CHOIX DU MODE D'AFFICHAGE, AVEC LE FOND (#24154) — les blocs « --- 2 »,
 * « --- 7 » et « --- 3 » de `check-reading-mode.mjs`, extraits de leur hôte :
 * il dépassait le plafond dur de 1 200 lignes (1 437 avant ce lot), et
 * `CLAUDE.md` interdit d'y ajouter — « on extrait d'abord, on ajoute ensuite ».
 * Même dispositif que `check-summary.mjs` et `check-river-menu.mjs` : ce module
 * reçoit LE compteur de défauts (`expect`), il n'en fabrique aucun.
 *
 * CE QUI A CHANGÉ, ET CE QUI NE CHANGE PAS. La puce « Mode de lecture » a
 * quitté l'en-tête : le mode se choisit dans « Fond et couleur », section
 * « Affichage des messages », un `radiogroup` (« Automatique » en tête, puis
 * les cinq modes, un mode indisponible grisé avec sa raison). Ce garde mesure
 * toujours l'EFFET, pas le rendu du contrôle — le choix change réellement le
 * fil, il survit au rechargement, « Automatique » rend la main à la loi, et le
 * clavier suffit. Seule la forme du clavier suit le contrôle : un `radiogroup`
 * a UN arrêt de tabulation, sur le choix coché, et ses flèches déplacent ET
 * choisissent (`appearance-reading-mode-section.tsx`).
 */
import { join } from 'node:path';

import { assertRiverBelowThreshold } from './check-river-menu.mjs';
import { pageAtFrozenInstant } from './instant.mjs';
import { MODE_CHOICE_COUNT, modeChoiceInks, unreadableLines } from './mode-choice-inks.mjs';
import { chooseReadingMode, closeReadingModeChoices, openReadingModeChoices, readingModeChoice } from './reading-mode-choice.mjs';

/** Chaque ligne du choix ouvert tient AA, titre et sous-titre, ligne grisée comprise (#5788) ; rend les mesures. */
async function assertEveryLineReads({ page, expect, AA_THRESHOLD, scheme }) {
  const lines = (await modeChoiceInks(page)) ?? [];
  expect(lines.length === MODE_CHOICE_COUNT, `schéma ${scheme} : l'encre des ${MODE_CHOICE_COUNT} lignes du choix est mesurée (${lines.length})`);
  const failing = unreadableLines(lines, AA_THRESHOLD);
  expect(
    failing.length === 0,
    `schéma ${scheme} : chaque ligne du choix tient AA, titre et sous-titre (${JSON.stringify(failing.length === 0 ? lines : failing)})`,
  );
  return lines;
}

/** Le même choix en schéma CLAIR, capturé et mesuré ligne à ligne (#5788). */
export async function checkModeChoiceInLight({ browser, BASE, CAPTURES, setScheme, expect, AA_THRESHOLD }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await setScheme(context, 'light');
  const page = await pageAtFrozenInstant(context);
  await page.goto(`${BASE}/c/c-deploiement`, { waitUntil: 'load' });
  await page.waitForSelector('main li');
  const choices = await openReadingModeChoices(page);
  expect(choices !== null, 'schéma clair : le choix du mode s’ouvre depuis les détails du fil');
  if (choices !== null) {
    await assertEveryLineReads({ page, expect, AA_THRESHOLD, scheme: 'clair' });
    await page.screenshot({ path: join(CAPTURES, 'thread-menu-light.png') });
  }
  await context.close();
}

export async function checkModeChoice({ page, expect, CAPTURES, AA_THRESHOLD }) {
  // --- 2 : le choix du mode s'ouvre depuis les détails du fil, dans « Fond et couleur ».
  const choices = await openReadingModeChoices(page);
  expect(choices !== null, 'les détails du fil ouvrent « Fond et couleur », qui porte le choix du mode (#24154)');
  if (choices === null) return;

  // --- 7 : le choix tient dans l'écran.
  const groupBox = await choices.evaluate((group) => {
    const r = group.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), viewport: window.innerWidth };
  });
  expect(
    groupBox.left >= 0 && groupBox.right <= groupBox.viewport,
    `le choix tient ENTIÈREMENT dans l'écran (${JSON.stringify(groupBox)})`,
  );

  expect(
    (await choices.locator('[role="radio"]:not([data-reading-mode-choice="auto"])').count()) === 5,
    'le choix liste les CINQ modes',
  );
  expect(
    (await choices.locator('[role="radio"]').first().getAttribute('data-reading-mode-choice')) === 'auto',
    '« Automatique » est un choix à part, en tête',
  );

  const summaryRow = readingModeChoice(page, /Résumé/);
  const riverRow = readingModeChoice(page, /Rivière/);
  /**
   * Le Résumé Vivant est RENDU depuis #5695 (D-21) : pour le lecteur de
   * fixture (inscrit), « Résumé » est SÉLECTIONNABLE, comme « Focal » et
   * « Script ». Seule « Rivière » reste désactivée et motivée.
   */
  expect((await summaryRow.isDisabled()) === false, 'Résumé est DISPONIBLE (#5695) — plus jamais désactivé pour un inscrit');
  await assertRiverBelowThreshold({ riverRow, expect });

  /**
   * ET une raison LISIBLE, pas seulement présente : la barre n'est pas un
   * chiffre choisi ici — c'est l'encre des lignes DISPONIBLES, mesurée sur la
   * même page : un mode indisponible dit pourquoi dans la même encre qu'un
   * mode disponible.
   */
  const lines = await assertEveryLineReads({ page, expect, AA_THRESHOLD, scheme: 'sombre' });
  const subtitleOf = (key) => lines.find((line) => line.key === key)?.subtitle ?? null;
  // « Résumé » est DISPONIBLE (#5695) : « Rivière » est la seule ligne désactivée et motivée.
  const reasonInk = { available: subtitleOf('script'), unavailable: subtitleOf('river') };
  expect(
    reasonInk.unavailable !== null && reasonInk.unavailable === reasonInk.available,
    `la raison d'un mode indisponible est écrite dans la MÊME encre qu'une ligne disponible (${JSON.stringify(reasonInk)})`,
  );

  await page.screenshot({ path: join(CAPTURES, 'thread-menu-dark.png') });

  // --- 3 : choisir « Bulles » a un EFFET, qui PERSISTE.
  await readingModeChoice(page, /^Bulles/).click();
  expect(await closeReadingModeChoices(page), 'les feuilles du choix se referment sur le fil');
  expect((await page.locator('main li .rounded-bubble').count()) > 0, "choisir « Bulles » rend RÉELLEMENT des bulles");
  expect((await page.locator('main li [data-reading-mode]').count()) === 0, 'plus aucune rangée plate en mode bulles');

  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('main li .rounded-bubble');
  expect((await page.locator('main li .rounded-bubble').count()) > 0, 'le choix « Bulles » SURVIT à un rechargement');

  expect(await chooseReadingMode(page, /^Automatique/), '« Automatique » se choisit, et les feuilles se referment');
  expect(
    (await page.locator('main li [data-reading-mode="script"]').count()) > 0,
    '« Automatique » revient au Script (#8147)',
  );

  /**
   * AU CLAVIER, de bout en bout : le `radiogroup` n'a qu'UN arrêt de
   * tabulation, et c'est la ligne COCHÉE (« Automatique » ici) ; chaque flèche
   * DÉPLACE le focus et CHOISIT la ligne atteinte — trois flèches mènent de
   * « Automatique » à « Bulles », et le fil derrière la feuille suit.
   */
  const keyboard = await openReadingModeChoices(page);
  expect(keyboard !== null, 'le choix se rouvre pour le parcours au clavier');
  if (keyboard === null) return;
  const stops = await keyboard.locator('[role="radio"]').evaluateAll((radios) =>
    radios.filter((radio) => radio.tabIndex === 0).map((radio) => radio.getAttribute('aria-checked')),
  );
  expect(
    stops.length === 1 && stops[0] === 'true',
    `le choix n'a qu'UN arrêt de tabulation, sur la ligne COCHÉE (${JSON.stringify(stops)})`,
  );
  await keyboard.locator('[role="radio"][tabindex="0"]').focus();
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowDown');
  const reached = await page.evaluate(() => ({
    text: document.activeElement?.textContent ?? '',
    checked: document.activeElement?.getAttribute('aria-checked'),
  }));
  expect(
    reached.text.startsWith('Bulles') && reached.checked === 'true',
    `trois flèches déplacent RÉELLEMENT le focus et choisissent la ligne atteinte (${JSON.stringify(reached)})`,
  );
  expect(await closeReadingModeChoices(page), 'les feuilles du choix se referment après le parcours au clavier');
  expect(
    (await page.locator('main li .rounded-bubble').count()) > 0,
    'au clavier, la ligne atteinte par les flèches change RÉELLEMENT le mode (Bulles)',
  );
}
