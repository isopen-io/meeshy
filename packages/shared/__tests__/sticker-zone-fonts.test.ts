import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  fitStickerText,
  isStickerZoneFont,
  layoutStickerText,
  stickerGlyphAdvance,
  stickerTextWidth,
  stickerZoneFont,
  stickerZoneGlyphClass,
  validateStickerPackManifest,
} from '../types/sticker-pack';
import { STICKER_ZONE_FONTS } from '../types/sticker-zone-fonts';

const relevé = JSON.parse(readFileSync(new URL('../../../apps/web/public/stickers/catalogue/instants-lignes.json', import.meta.url), 'utf8')) as {
  readonly fonts: Readonly<Record<string, { readonly file: string; readonly weight: number | null }>>;
};

const bungee = STICKER_ZONE_FONTS['bungee']!;
const zoneOf = (font?: string) => ({
  box: { x: 56, y: 200, width: 400, height: 112 },
  maxLines: 1,
  minFontSize: 14,
  maxFontSize: 96,
  weight: 'black' as const,
  ...(font === undefined ? {} : { font }),
});

describe('la classe d’un glyphe dans une police de zone (#23530)', () => {
  it.each([
    [' ', 'space'],
    ['i', 'narrow'],
    ['’', 'narrow'],
    ['M', 'wide'],
    ['Æ', 'wide'],
    ['ß', 'wide'],
    ['A', 'capital'],
    ['É', 'capital'],
    ['Ø', 'capital'],
    ['a', 'small'],
    ['é', 'small'],
    ['7', 'small'],
    ['#', 'symbol'],
    ['°', null],
    ['×', null],
    ['÷', null],
    ['Œ', null],
    ['ж', null],
    ['ص', null],
    ['漢', null],
  ])('« %s » est de la classe %s', (glyph, expected) => {
    expect(stickerZoneGlyphClass(glyph)).toBe(expected);
  });
});

describe('la mise en page mesure avec la police déclarée (#23530)', () => {
  it('un glyphe de classe prend la chasse de sa police', () => {
    expect(stickerGlyphAdvance('i', 'bungee')).toBe(bungee.advances.narrow);
    expect(stickerGlyphAdvance('H', 'bungee')).toBe(bungee.advances.capital);
    expect(stickerGlyphAdvance('h', 'bungee')).toBe(bungee.advances.small);
  });

  it('un glyphe que la police ne mesure pas garde la chasse de la loi', () => {
    expect(stickerGlyphAdvance('°', 'bungee')).toBe(stickerGlyphAdvance('°'));
    expect(stickerGlyphAdvance('漢', 'bungee')).toBe(1.12);
  });

  it('une police inconnue du lecteur vaut une zone sans police, même un nom d’Object', () => {
    for (const font of ['comic-sans', 'constructor', 'hasownproperty']) {
      expect(stickerZoneFont(font)).toBeUndefined();
      expect(isStickerZoneFont(font)).toBe(false);
      expect(stickerTextWidth('Bonjour', 20, 'black', font)).toBe(stickerTextWidth('Bonjour', 20, 'black'));
    }
  });

  it('dans une police connue, la largeur est la somme de ses chasses fois la taille, sans facteur de poids', () => {
    const sum = [...'Il fait 12'].reduce((total, glyph) => total + stickerGlyphAdvance(glyph, 'bungee'), 0);
    expect(stickerTextWidth('Il fait 12', 20, 'black', 'bungee')).toBe(sum * 20);
    expect(stickerTextWidth('Il fait 12', 20, 'regular', 'bungee')).toBe(sum * 20);
  });

  it('une police large pose le même texte plus petit, et il tient dans la boîte selon ses chasses', () => {
    const text = 'Il fait beau à Lyon';
    const plain = fitStickerText(text, zoneOf());
    const wide = fitStickerText(text, zoneOf('bungee'));
    expect(plain).not.toBeNull();
    expect(wide).not.toBeNull();
    expect(wide!.fontSize).toBeLessThan(plain!.fontSize);
    for (const line of wide!.lines) expect(stickerTextWidth(line, wide!.fontSize, 'black', 'bungee')).toBeLessThanOrEqual(400);
  });

  it('une police étroite le pose plus grand', () => {
    const text = 'Il fait beau à Lyon';
    expect(layoutStickerText(text, zoneOf('bebas-neue')).fontSize).toBeGreaterThan(layoutStickerText(text, zoneOf()).fontSize);
  });
});

describe('la liste fermée des polices (#23530)', () => {
  it('ce sont les polices du relevé des Instants, au même fichier et à la même graisse', () => {
    expect(Object.keys(STICKER_ZONE_FONTS).sort()).toEqual(Object.keys(relevé.fonts).sort());
    for (const [id, font] of Object.entries(STICKER_ZONE_FONTS)) {
      expect({ id, file: font.file, weight: font.weight }).toEqual({ id, ...relevé.fonts[id] });
    }
  });

  const pack = (font: string) => ({
    slug: 'meteo-du-jour',
    name: 'Météo du jour',
    description: 'Le temps qu’il fait.',
    author: 'Studio Minou',
    items: Array.from({ length: 3 }, (_, i) => ({
      key: `meteo-${i}`,
      title: `Météo ${i}`,
      emoji: '☀️',
      kind: 'instant',
      asset: `meteo-${i}.webp`,
      zones: [{ slot: 'temperature', label: 'Température', box: { x: 56, y: 200, width: 400, height: 112 }, defaultText: '21 °C', maxLength: 12, maxLines: 1, minFontSize: 14, maxFontSize: 64, font }],
    })),
  });

  it('un pack déclare une police de la liste', () => {
    expect(validateStickerPackManifest(pack('bungee')).ok).toBe(true);
  });

  it('un pack qui déclare une autre police est refusé, et le refus nomme la zone', () => {
    const validation = validateStickerPackManifest(pack('comic-sans'));
    expect(validation.ok).toBe(false);
    expect(validation.ok ? [] : validation.problems).toContainEqual({ path: 'items.0.zones.0.font', code: 'invalid' });
  });
});
