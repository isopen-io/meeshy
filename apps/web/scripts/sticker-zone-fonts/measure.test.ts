import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

import { STICKER_ZONE_FONTS } from '@meeshy/shared/types/sticker-zone-fonts';

import { CATALOGUE_FONTS } from '../catalogue-instants/fonts';
import { measureZoneFonts, measuredGlyphs, zoneFontOutputs } from './measure';

describe('les chasses des polices de zone (#23530)', () => {
  const fonts = measureZoneFonts();

  test('chaque police servie au catalogue est mesurée, une fois', () => {
    expect(fonts.map((font) => font.id).sort()).toEqual(CATALOGUE_FONTS.map((font) => font.id).sort());
  });

  test('la table, ses vecteurs et ses miroirs Swift et Kotlin sont ceux que la mesure écrit : un fichier changé se rejoue', () => {
    const stale = zoneFontOutputs(fonts).filter(([path, text]) => readFileSync(path, 'utf8') !== text).map(([path]) => path);
    expect(stale).toEqual([]);
    expect(Object.keys(STICKER_ZONE_FONTS).length).toBe(fonts.length);
  });

  test('une chasse de classe majore au millième près chaque glyphe que la police dessine dans sa classe', () => {
    const bungee = fonts.find((font) => font.id === 'bungee');
    expect(bungee?.font.advances.narrow).toBeGreaterThan(0.36);
    expect(measuredGlyphs('narrow')).toContain('i');
    expect(measuredGlyphs('capital')).toContain('É');
    expect(measuredGlyphs('symbol')).not.toContain('°');
  });

  test('une police à chasse fixe a la même chasse dans toutes ses classes', () => {
    const mono = fonts.find((font) => font.id === 'share-tech-mono')?.font.advances;
    expect(new Set(Object.values(mono ?? {})).size).toBe(1);
  });
});
