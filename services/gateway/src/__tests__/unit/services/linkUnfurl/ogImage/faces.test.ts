/**
 * @jest-environment node
 *
 * LA FACE D'UNE IMAGE D'APERÇU (#21169) — ce que la planche validée
 * (`docs/product/planche-carte-publication-en-conversation.html` § « L'image
 * d'aperçu ») dessine, réduit à des fonctions pures : le cadre, le fond Imager
 * tiré de la graine de l'identifiant, l'habillage, et les seuls textes qui
 * partent — jamais un compteur ni une date.
 */

import { describe, it, expect } from '@jest/globals';
import { publicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';
import { PUBLICATION_VISUAL_PALETTE_COLORS } from '@meeshy/shared/utils/publication-visual-palettes';
import {
  OG_FRAMES,
  bodyFontSizePx,
  gradientLine,
  imagerBackgroundSvg,
  initialsOf,
  needsBlurredBackdrop,
  ogTextRuns,
  ogWaveform,
  withoutPictographs,
  type OgCard
} from '../../../../../services/linkUnfurl/ogImage/faces';

const TEXT_ID = '66f0c0ffee0000000000c0de';

const carte = (face: OgCard['face'], o: Partial<OgCard> = {}): OgCard => ({
  seedId: o.seedId ?? TEXT_ID,
  authorName: o.authorName ?? 'Amani Diallo',
  authorAvatar: o.authorAvatar ?? null,
  authorMood: o.authorMood ?? null,
  authorRing: o.authorRing ?? null,
  kindLabel: o.kindLabel ?? 'Publication',
  face
});

describe('Le cadre', () => {
  it('a deux formats : 1200 × 630 et 1200 × 1200', () => {
    expect(OG_FRAMES.wide).toEqual({ width: 1200, height: 630 });
    expect(OG_FRAMES.square).toEqual({ width: 1200, height: 1200 });
  });
});

describe('Le fond Imager tiré de la graine', () => {
  it('peint le dégradé de la palette que la graine de l’identifiant désigne', () => {
    const palette = PUBLICATION_VISUAL_PALETTE_COLORS[publicationVisualSeed({ id: TEXT_ID }).paletteIndex];
    const svg = imagerBackgroundSvg(TEXT_ID, OG_FRAMES.wide);
    palette.background.forEach(([, color]) => expect(svg).toContain(color));
    expect(svg).not.toContain('<text');
  });

  it('deux identifiants de palettes différentes peignent deux fonds différents, le même identifiant toujours le même', () => {
    const autre = Array.from({ length: 40 }, (_, i) => `66f0c0ffee00000000${String(i).padStart(6, '0')}`)
      .find((id) => publicationVisualSeed({ id }).paletteIndex !== publicationVisualSeed({ id: TEXT_ID }).paletteIndex) as string;
    expect(imagerBackgroundSvg(TEXT_ID, OG_FRAMES.wide)).toBe(imagerBackgroundSvg(TEXT_ID, OG_FRAMES.wide));
    expect(imagerBackgroundSvg(autre, OG_FRAMES.wide)).not.toBe(imagerBackgroundSvg(TEXT_ID, OG_FRAMES.wide));
  });

  it('oriente le dégradé à 160° comme CSS : vers le bas, un peu vers la droite', () => {
    const { x1, y1, x2, y2 } = gradientLine(160, OG_FRAMES.square);
    expect(y2).toBeGreaterThan(y1);
    expect(x2).toBeGreaterThan(x1);
    expect(y2 - y1).toBeGreaterThan(x2 - x1);
  });
});

describe('La forme d’onde d’un son', () => {
  it('a 48 barres stables, tirées de la graine, plus hautes au centre qu’aux bords', () => {
    const bars = ogWaveform(TEXT_ID);
    expect(bars).toHaveLength(48);
    expect(ogWaveform(TEXT_ID)).toEqual(bars);
    bars.forEach((bar) => expect(bar).toBeGreaterThan(0));
    bars.forEach((bar) => expect(bar).toBeLessThanOrEqual(1));
    const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(bars.slice(18, 30))).toBeGreaterThan(mean([...bars.slice(0, 6), ...bars.slice(42)]));
  });
});

describe('L’image d’un post', () => {
  it('se pose entière sur son propre flou quand son format s’écarte de plus de 25 % du cadre', () => {
    expect(needsBlurredBackdrop({ width: 3024, height: 4032 }, OG_FRAMES.wide)).toBe(true);
    expect(needsBlurredBackdrop({ width: 4032, height: 3024 }, OG_FRAMES.wide)).toBe(true);
    expect(needsBlurredBackdrop({ width: 1920, height: 1080 }, OG_FRAMES.wide)).toBe(false);
    expect(needsBlurredBackdrop({ width: 1080, height: 1080 }, OG_FRAMES.square)).toBe(false);
  });
});

describe('Le texte', () => {
  it('suit la règle de la planche : plus court, plus grand ; la typographie de la graine le module', () => {
    const court = bodyFontSizePx({ text: 'Journée parfaite.', typefaceScale: 1, frameWidth: 1200 });
    const moyen = bodyFontSizePx({ text: 'x'.repeat(80), typefaceScale: 1, frameWidth: 1200 });
    const long = bodyFontSizePx({ text: 'x'.repeat(150), typefaceScale: 1, frameWidth: 1200 });
    expect(court).toBeCloseTo(76.8);
    expect(moyen).toBeCloseTo(60);
    expect(long).toBeCloseTo(48);
    expect(bodyFontSizePx({ text: 'x'.repeat(150), typefaceScale: 1.12, frameWidth: 1200 })).toBeCloseTo(53.76);
  });

  it('retire les pictogrammes, que l’image n’a pas de police pour dessiner', () => {
    expect(withoutPictographs('🌞 Journée parfaite. ❤️')).toBe('Journée parfaite.');
    expect(withoutPictographs('🎉🎉')).toBe('');
    expect(withoutPictographs('مرحبا بالعالم')).toBe('مرحبا بالعالم');
  });

  it('nomme l’auteur par ses initiales dans la pastille', () => {
    expect(initialsOf('Amani Diallo')).toBe('AD');
    expect(initialsOf('@amani')).toBe('A');
    expect(initialsOf('Kofi Yaw Owusu')).toBe('KY');
  });
});

describe('Ce qui s’écrit dans l’image — jamais un compteur ni une date', () => {
  it('un texte : l’auteur, ses initiales, le type, la marque et le texte servi', () => {
    const runs = ogTextRuns(carte({ kind: 'text', text: 'On ne traduit pas une langue.' }));
    expect(runs).toEqual([
      { role: 'initials', text: 'AD' },
      { role: 'author', text: 'Amani Diallo' },
      { role: 'kind', text: 'Publication' },
      { role: 'mark', text: 'meeshy' },
      { role: 'body', text: 'On ne traduit pas une langue.' }
    ]);
  });

  it('une vidéo et un son disent leur durée, un diaporama sa position — rien d’autre', () => {
    expect(ogTextRuns(carte({ kind: 'video', poster: null, durationMs: 42_000 })).filter((run) => run.role === 'duration'))
      .toEqual([{ role: 'duration', text: '0:42' }]);
    expect(ogTextRuns(carte({ kind: 'audio', durationMs: 72_000 })).filter((run) => run.role === 'duration'))
      .toEqual([{ role: 'duration', text: '1:12' }]);
    expect(ogTextRuns(carte({ kind: 'image', image: { key: 'a.webp', width: 1200, height: 630 }, count: 4 })).filter((run) => run.role === 'position'))
      .toEqual([{ role: 'position', text: '1/4' }]);
    expect(ogTextRuns(carte({ kind: 'image', image: { key: 'a.webp', width: 1200, height: 630 }, count: 1 })).map((run) => run.role))
      .toEqual(['initials', 'author', 'kind', 'mark']);
  });

  it('un son sans durée connue ne dit pas de durée ; un texte vide n’écrit pas de corps', () => {
    expect(ogTextRuns(carte({ kind: 'audio', durationMs: null })).map((run) => run.role)).not.toContain('duration');
    expect(ogTextRuns(carte({ kind: 'text', text: '🎉' })).map((run) => run.role)).not.toContain('body');
  });
});
