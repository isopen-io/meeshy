/**
 * Les 14 palettes d'Imager en couleurs (#21166), pour qu'Android et la
 * passerelle (image d'aperçu) n'aient pas à les recopier à la main. Elles sont
 * la JUMELLE de `CARD_PALETTES` (web) et de `MessageCardPaletteID` (iOS) : un
 * témoin lit les deux sources et rougit dès qu'une teinte diverge.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PUBLICATION_VISUAL_PALETTE_COLORS, type PublicationVisualPaletteColors } from '../utils/publication-visual-palettes';
import { PUBLICATION_VISUAL_PALETTES } from '../utils/publication-visual-seed';

const REPO_ROOT = join(__dirname, '..', '..', '..');
const WEB = readFileSync(join(REPO_ROOT, 'apps/web/src/lib/export/message-card-templates.ts'), 'utf8');
const IOS = readFileSync(join(REPO_ROOT, 'packages/MeeshySDK/Sources/MeeshySDK/MessageCard/MessageCardTemplates.swift'), 'utf8');

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/publication-visual-palettes.json', import.meta.url), 'utf8'),
) as { readonly palettes: readonly PublicationVisualPaletteColors[] };

const lineOf = (source: string, pattern: RegExp): string => {
  const line = source.split('\n').find((candidate) => pattern.test(candidate));
  if (line === undefined) throw new Error(`ligne introuvable : ${pattern}`);
  return line;
};

const hexes = (line: string): readonly string[] => [...line.matchAll(/#[0-9A-Fa-f]{6}/g)].map((match) => match[0].toUpperCase());

const expectedHexes = (palette: PublicationVisualPaletteColors): readonly string[] => [
  ...palette.background.map(([, color]) => color),
  ...(palette.scheme === 'light' ? [palette.ink] : []),
];

describe('PUBLICATION_VISUAL_PALETTE_COLORS — les teintes d’Imager, une seule fois', () => {
  it('suit l’ordre de la graine : l’index de la graine désigne la bonne palette', () => {
    expect(PUBLICATION_VISUAL_PALETTE_COLORS.map((palette) => palette.id)).toEqual(PUBLICATION_VISUAL_PALETTES);
  });

  it('une palette sombre écrit en blanc, une claire avec son encre sombre', () => {
    PUBLICATION_VISUAL_PALETTE_COLORS.forEach((palette) => {
      expect(palette.ink === '#FFFFFF').toBe(palette.scheme === 'dark');
    });
  });

  it.each(PUBLICATION_VISUAL_PALETTES.map((id) => [id]))('%s coïncide avec CARD_PALETTES (web)', (id) => {
    const palette = PUBLICATION_VISUAL_PALETTE_COLORS.find((candidate) => candidate.id === id)!;
    const line = lineOf(WEB, new RegExp(`^\\s+${id}: `));
    const found = hexes(line);
    expect(found.slice(0, expectedHexes(palette).length)).toEqual(expectedHexes(palette));
    expect(found).toContain(palette.accent);
    expect(line).toContain(`${palette.scheme === 'dark' ? 'dark' : 'light'}('${palette.name}'`);
    expect(line).toContain(palette.glow === null ? ', null,' : `'${palette.glow}'`);
    palette.background.forEach(([offset, color]) => expect(line).toContain(`[${offset}, '${color}']`));
  });

  it.each(PUBLICATION_VISUAL_PALETTES.map((id) => [id]))('%s coïncide avec MessageCardPaletteID (iOS)', (id) => {
    const palette = PUBLICATION_VISUAL_PALETTE_COLORS.find((candidate) => candidate.id === id)!;
    const line = lineOf(IOS, new RegExp(`case \\.${id}: return|case \\.${id}:$`));
    const block = id === 'neige' ? IOS.slice(IOS.indexOf(line), IOS.indexOf(line) + 400) : line;
    const found = hexes(block);
    expect(found.slice(0, expectedHexes(palette).length)).toEqual(expectedHexes(palette));
    expect(found).toContain(palette.accent);
  });

  it('le fichier partagé que lisent Android et la passerelle est la même table', () => {
    expect(fixture.palettes).toEqual(PUBLICATION_VISUAL_PALETTE_COLORS);
  });
});
