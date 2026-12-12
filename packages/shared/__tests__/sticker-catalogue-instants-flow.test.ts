import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  catalogueInstantFlow,
  catalogueInstantLineText,
  catalogueInstantSlots,
  type CatalogueInstant,
  type CatalogueInstantLine,
} from '../types/sticker-catalogue-instants';

const line = (over: Partial<CatalogueInstantLine>): CatalogueInstantLine => ({
  slot: 'ligne.1',
  datum: 'texte',
  text: 'Touche pas à',
  part: null,
  up: false,
  font: 'patrick-hand',
  size: 50,
  x: 120,
  y: 60,
  w: 120,
  ls: 0,
  m: [1, 0, 0, 1, 0, 0],
  layers: [{ fill: '#1c1941', stroke: null, sw: 0, opacity: 1 }],
  pd: '00000000',
  ...over,
});

const bulle: CatalogueInstant = {
  src: '00000000',
  freeze: [],
  lines: [
    line({ text: 'Touche pas à', w: 120, flow: { index: 0, widths: [120, 90] } }),
    line({ text: 'mon frère', w: 90, flow: { index: 1, widths: [120, 90] } }),
  ],
};

const written = (value: string): readonly string[] => bulle.lines.map((l) => catalogueInstantLineText(l, { 'ligne.1': value }));

describe('« Ton texte » se répartit sur les lignes de son contenant, comme le dessin le fait (#23609)', () => {
  it('le texte du dessin est la valeur par défaut de son emplacement, ses lignes rejointes', () => {
    expect(catalogueInstantSlots(bulle)).toEqual([{ slot: 'ligne.1', datum: 'texte', text: 'Touche pas à mon frère' }]);
  });

  it('le texte saisi se coupe entre deux mots, au plus près de la largeur de chaque ligne', () => {
    expect(written('Touche pas à mon frère')).toEqual(['Touche pas à', 'mon frère']);
    expect(written('On se voit ce soir ?')).toEqual(['On se voit', 'ce soir ?']);
    expect(catalogueInstantFlow('Parce que c’est comme ça', [80, 50, 70])).toEqual(['Parce que', 'c’est', 'comme ça']);
  });

  it('un texte plus court que le contenant remplit ses premières lignes, mot à mot', () => {
    expect(written('Coucou')).toEqual(['Coucou', '']);
    expect(catalogueInstantFlow('Bon courage', [60, 60, 60])).toEqual(['Bon', 'courage', '']);
  });

  it('une ligne en capitales écrit sa part en capitales ; sans valeur, le dessin garde son texte', () => {
    const tampon = line({ text: 'FIN DE', up: true, flow: { index: 0, widths: [80, 80] } });
    expect(catalogueInstantLineText(tampon, { 'ligne.1': 'bien joué' })).toBe('BIEN');
    expect(written('')).toEqual(['Touche pas à', 'mon frère']);
  });

  it('les espaces en trop ne comptent pas', () => {
    expect(written('  Bonne   nuit  ')).toEqual(['Bonne', 'nuit']);
  });

  it('une répartition sans ligne n’écrit rien, au lieu de chercher sans fin une coupe', () => {
    expect(catalogueInstantFlow('On se voit ce soir ?', [])).toEqual([]);
    expect(catalogueInstantLineText(line({ text: 'x', flow: { index: 0, widths: [] } }), { 'ligne.1': 'On se voit ce soir ?' })).toBe('');
  });
});

describe('le miroir Swift répartit le texte par la même règle', () => {
  it('la répartition est lue sous la clé que le relevé écrit', () => {
    const sdk = join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers');
    const flow = readFileSync(join(sdk, 'StickerCatalogueInstantFlow.swift'), 'utf8');
    expect(readFileSync(join(sdk, 'StickerCatalogueInstant.swift'), 'utf8')).toContain('public let flow: StickerCatalogueInstantFlow?');
    ['public let index: Int', 'public let widths: [Double]', 'static func pieces(of value: String, widths: [Double]) -> [String]'].forEach((field) =>
      expect(flow, field).toContain(field),
    );
  });
});
