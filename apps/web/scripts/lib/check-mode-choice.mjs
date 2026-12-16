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
import { chooseReadingMode, closeReadingModeChoices, openReadingModeChoices, readingModeChoice } from './reading-mode-choice.mjs';

/** Le rapport de contraste du sous-titre de la ligne `title`, sur son fond réel, opacités des ancêtres comprises. */
const subtitleInks = (page) =>
  page.evaluate(() => {
    const parse = (v) => {
      const n = (v.match(/[\d.]+/g) ?? []).map(Number);
      return n.length >= 3 ? { r: n[0], g: n[1], b: n[2], a: n.length > 3 ? n[3] : 1 } : null;
    };
    const over = (t, b) => ({
      r: t.r * t.a + b.r * (1 - t.a),
      g: t.g * t.a + b.g * (1 - t.a),
      b: t.b * t.a + b.b * (1 - t.a),
      a: 1,
    });
    const lum = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const backdrop = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const bg = parse(getComputedStyle(n).backgroundColor);
        if (bg && bg.a > 0) layers.push(bg);
        if (bg && bg.a === 1) break;
      }
      return layers.reduceRight((u, l) => over(l, u), { r: 255, g: 255, b: 255, a: 1 });
    };
    const alpha = (el) => {
      let a = 1;
      for (let n = el; n; n = n.parentElement) {
        const o = Number(getComputedStyle(n).opacity);
        if (!Number.isNaN(o)) a *= o;
      }
      return a;
    };
    const ratio = (el) => {
      const bd = backdrop(el);
      const raw = parse(getComputedStyle(el).color);
      const text = over({ ...raw, a: raw.a * alpha(el) }, bd);
      const [a, b] = [lum(text), lum(bd)].sort((x, y) => y - x);
      return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
    };
    const subtitleOf = (key) => {
      const subtitle = document.querySelector(`[data-appearance-reading-mode] [data-reading-mode-choice="${key}"] .text-mini`);
      return subtitle ? ratio(subtitle) : null;
    };
    // « Résumé » est DISPONIBLE (#5695) : le témoin d'encre mesure « Rivière », la seule ligne désactivée et motivée.
    return { available: subtitleOf('script'), unavailable: subtitleOf('river') };
  });

export async function checkModeChoice({ page, expect, CAPTURES }) {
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
  const reasonInk = await subtitleInks(page);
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
