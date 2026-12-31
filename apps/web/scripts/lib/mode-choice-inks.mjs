/**
 * L'ENCRE DE CHAQUE LIGNE DU CHOIX DE LECTURE (#5788) — titre et sous-titre,
 * mesurés sur ce qui est RÉELLEMENT peint derrière eux, dans les deux schémas.
 *
 * `contrastOf` (`contrast.mjs`) lit UN sélecteur et la seule opacité de cet
 * élément ; ici, l'opacité des ancêtres compte aussi : une ligne grisée peut
 * l'être par son bouton comme par son titre, et l'œil ne fait pas la différence.
 * Une couleur illisible rend `null`, que `unreadableLines` refuse : une mesure
 * qui n'a pas eu lieu n'est jamais une ligne conforme.
 */
import { waitForValueSettled } from './settle-value.mjs';

/** Automatique, puis les cinq modes du catalogue. */
export const MODE_CHOICE_COUNT = 6;

/** `[{ key, disabled, title, subtitle }]` — les rapports de contraste ; `subtitle: undefined` sans sous-titre. */
export const modeChoiceInks = (page) =>
  waitForValueSettled(
    page,
    () => {
      const parse = (value) => {
        const n = (value.match(/[\d.]+/g) ?? []).map(Number);
        if (n.length < 3) return null;
        const scale = value.trimStart().startsWith('color(') ? 255 : 1;
        return { r: n[0] * scale, g: n[1] * scale, b: n[2] * scale, a: n.length > 3 ? n[3] : 1 };
      };
      const over = (top, bottom) => ({
        r: top.r * top.a + bottom.r * (1 - top.a),
        g: top.g * top.a + bottom.g * (1 - top.a),
        b: top.b * top.a + bottom.b * (1 - top.a),
        a: 1,
      });
      const luminance = (c) => {
        const f = (v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
      };
      const ancestry = (el) => (el === null ? [] : [el, ...ancestry(el.parentElement)]);
      const backdropOf = (el) => {
        const layers = ancestry(el).map((node) => parse(getComputedStyle(node).backgroundColor)).filter((bg) => bg !== null && bg.a > 0);
        const opaque = layers.findIndex((bg) => bg.a === 1);
        return (opaque === -1 ? layers : layers.slice(0, opaque + 1)).reduceRight((under, layer) => over(layer, under), { r: 255, g: 255, b: 255, a: 1 });
      };
      const contrast = (el) => {
        const raw = parse(getComputedStyle(el).color);
        if (raw === null) return null;
        const alpha = ancestry(el).reduce((product, node) => product * Number(getComputedStyle(node).opacity), raw.a);
        const backdrop = backdropOf(el);
        const [light, dark] = [luminance(over({ ...raw, a: alpha }, backdrop)), luminance(backdrop)].sort((x, y) => y - x);
        return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
      };
      return [...document.querySelectorAll('[data-appearance-reading-mode] [data-reading-mode-choice]')].map((choice) => {
        const title = choice.querySelector('.text-title');
        const subtitle = choice.querySelector('.text-mini');
        return {
          key: choice.getAttribute('data-reading-mode-choice'),
          disabled: choice.getAttribute('aria-disabled') === 'true',
          title: title === null ? null : contrast(title),
          ...(subtitle === null ? {} : { subtitle: contrast(subtitle) }),
        };
      });
    },
    undefined,
    { pret: (lines) => lines.length > 0 },
  );

/** Les lignes dont le titre ou le sous-titre ne tient pas `threshold` — une mesure absente en fait partie. */
export const unreadableLines = (lines, threshold) => {
  const holds = (ratio) => typeof ratio === 'number' && ratio >= threshold;
  return lines.filter((line) => !holds(line.title) || ('subtitle' in line && !holds(line.subtitle)));
};
