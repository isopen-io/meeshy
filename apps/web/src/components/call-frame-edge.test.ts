import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

/**
 * **LES PETITS CADRES D'UN APPEL N'ONT PLUS DE CONTOUR, SEULEMENT UNE OMBRE DE BORDURE** (#24324, jumelle de #24304 —
 * `CallFrameEdgeGuardTests.swift`) : « Vous » (sur la scène comme devant l'écran reçu), les tuiles de groupe, la fiche entrante, la vignette réduite et son
 * incrustation, l'aperçu de la bannière. Chacun se détache du fond par la MÊME ombre.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** La balise qui porte `mark`, de son `<` à la fin de la ligne. */
const lineWith = (file: string, mark: string): string =>
  source(file)
    .split('\n')
    .find((line) => line.includes(mark)) ?? '';

const FRAMES: readonly (readonly [string, string])[] = [
  ['./call-duo-corner.tsx', 'className={`relative z-10 grid size-full'],
  ['./call-incoming-answer.tsx', 'data-call-incoming-self=""'],
  ['./call-grid.tsx', '<Tag className='],
  ['./call-incoming-banner.tsx', 'data-call-banner-preview=""'],
  ['./call-bubble.tsx', 'data-call-bubble-self=""'],
  ['./call-screen-zoom-surface.tsx', 'data-call-corner=""'],
];

describe('les petits cadres d’un appel', () => {
  for (const [file, mark] of FRAMES) {
    test(`${file} : aucun contour, l’ombre partagée`, () => {
      const line = lineWith(file, mark);
      expect(line).toContain('call-frame-edge');
      expect(line).not.toMatch(/\bborder(-\d)?\b|borderColor|borderWidth|\bshadow-(md|lg)\b|\bring-/);
    });
  }

  test('la vignette réduite n’a plus de liseré et porte la même ombre', () => {
    const bubble = source('./call-bubble.tsx');
    expect(bubble).not.toContain('data-call-bubble-ring');
    expect(bubble).toContain("boxShadow: 'var(--call-frame-edge)'");
  });

  test('une seule recette d’ombre', () => {
    const css = source('../styles/app.css');
    expect(css).toContain('--call-frame-edge: 0 4px 16px rgb(0 0 0 / 0.3);');
    expect(css).toMatch(/@utility call-frame-edge \{\s*box-shadow: var\(--call-frame-edge\);/);
  });
});
