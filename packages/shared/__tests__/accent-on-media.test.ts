/**
 * `accentOnMedia(hex)` (#21166) : le liseré à l'accent de la conversation posé
 * sur la face blanche d'une carte de publication (like, favori, vue déjà faits)
 * doit tenir 3:1 contre le blanc (WCAG 1.4.11). Un accent qui tient garde sa
 * teinte ; sinon il est mêlé au noir du plus PETIT pas qui atteint 3:1.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { ACCENT_ON_MEDIA_MIN_CONTRAST, ACCENT_ON_MEDIA_STEP, accentOnMedia } from '../utils/accent-on-media';
import { contrastRatio, mixHex } from '../utils/author-ink';

type Vector = { readonly input: string; readonly output: string };
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/accent-on-media.vectors.json', import.meta.url), 'utf8'),
) as { readonly minContrast: number; readonly step: number; readonly vectors: readonly Vector[] };

describe('accentOnMedia — l’accent lisible sur la face d’une carte', () => {
  it('garde un accent qui tient déjà 3:1 contre le blanc, normalisé en #RRGGBB majuscule', () => {
    expect(accentOnMedia('#6366F1')).toBe('#6366F1');
    expect(accentOnMedia('#0d9488')).toBe('#0D9488');
    expect(accentOnMedia('7c3aed')).toBe('#7C3AED');
  });

  it('assombrit un accent jaune jusqu’à 3:1, et pas plus loin que nécessaire', () => {
    const out = accentOnMedia('#FACC15');
    expect(out).not.toBe('#FACC15');
    expect(contrastRatio(out, '#FFFFFF')).toBeGreaterThanOrEqual(3);
    const steps = Array.from({ length: Math.ceil(1 / ACCENT_ON_MEDIA_STEP) + 1 }, (_, i) => Math.min(1, i * ACCENT_ON_MEDIA_STEP));
    const index = steps.findIndex((t) => mixHex('#FACC15', '#000000', t).toUpperCase() === out);
    expect(index).toBeGreaterThan(0);
    expect(contrastRatio(mixHex('#FACC15', '#000000', steps[index - 1]!), '#FFFFFF')).toBeLessThan(3);
  });

  it('rend un accent blanc lisible lui aussi', () => {
    expect(contrastRatio(accentOnMedia('#FFFFFF'), '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });

  it('est idempotent', () => {
    ['#FACC15', '#A3E635', '#34D399', '#6366F1'].forEach((hex) => {
      expect(accentOnMedia(accentOnMedia(hex))).toBe(accentOnMedia(hex));
    });
  });

  it('une couleur illisible ne casse pas le rendu : le noir, qui tient toujours', () => {
    expect(accentOnMedia('rouge')).toBe('#000000');
    expect(accentOnMedia('#FFF')).toBe('#000000');
  });

  it('expose ses constantes et ses vecteurs aux miroirs Swift et Kotlin', () => {
    expect(ACCENT_ON_MEDIA_MIN_CONTRAST).toBe(3);
    expect(fixture.minContrast).toBe(ACCENT_ON_MEDIA_MIN_CONTRAST);
    expect(fixture.step).toBe(ACCENT_ON_MEDIA_STEP);
    expect(fixture.vectors.length).toBeGreaterThanOrEqual(20);
    expect(fixture.vectors.some((vector) => vector.input.toUpperCase() !== vector.output)).toBe(true);
    fixture.vectors.forEach((vector) => expect(accentOnMedia(vector.input)).toBe(vector.output));
  });
});
