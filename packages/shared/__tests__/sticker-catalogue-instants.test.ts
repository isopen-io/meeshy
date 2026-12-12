import { describe, expect, it } from 'vitest';

import {
  CATALOGUE_INSTANT_MIN_SCALE,
  catalogueInstantFittedSize,
  catalogueInstantLineText,
  catalogueInstantSlots,
  type CatalogueInstant,
  type CatalogueInstantLine,
} from '../types/sticker-catalogue-instants';

const line = (over: Partial<CatalogueInstantLine>): CatalogueInstantLine => ({
  slot: 'ligne.1',
  datum: 'texte',
  text: 'RÉVEIL',
  part: null,
  up: false,
  font: 'quicksand-700',
  size: 15,
  x: 120,
  y: 60,
  w: 50,
  ls: 0,
  m: [1, 0, 0, 1, 0, 0],
  layers: [{ fill: '#1c1941', stroke: null, sw: 0, opacity: 1 }],
  pd: '00000000',
  ...over,
});

const flip: CatalogueInstant = {
  src: '00000000',
  freeze: [],
  lines: [
    line({ slot: 'ligne.1', datum: 'heure', text: '12', part: { separator: ':', index: 0 } }),
    line({ slot: 'ligne.1', datum: 'heure', text: '00', part: { separator: ':', index: 1 } }),
    line({ slot: null, text: 'FLIP' }),
  ],
};

describe('un Instant du catalogue écrit sa donnée dans son style', () => {
  it('ses emplacements sont ceux de ses lignes, les volets d’une heure n’en font qu’un', () => {
    expect(catalogueInstantSlots(flip)).toEqual([{ slot: 'ligne.1', datum: 'heure', text: '12:00' }]);
  });

  it('une ligne écrit la valeur saisie, ou le texte du dessin quand rien n’est saisi', () => {
    expect(catalogueInstantLineText(line({}), { 'ligne.1': 'DEBOUT' })).toBe('DEBOUT');
    expect(catalogueInstantLineText(line({}), {})).toBe('RÉVEIL');
    expect(catalogueInstantLineText(line({}), { 'ligne.1': '   ' })).toBe('RÉVEIL');
  });

  it('un volet écrit SA partie de la valeur', () => {
    const [hours, minutes] = flip.lines;
    expect(catalogueInstantLineText(hours as CatalogueInstantLine, { 'ligne.1': '07:45' })).toBe('07');
    expect(catalogueInstantLineText(minutes as CatalogueInstantLine, { 'ligne.1': '07:45' })).toBe('45');
    expect(catalogueInstantLineText(minutes as CatalogueInstantLine, { 'ligne.1': '7' })).toBe('00');
  });

  it('une ligne écrite en capitales écrit la valeur saisie en capitales', () => {
    expect(catalogueInstantLineText(line({ text: 'RÉVISIONS', up: true }), { 'ligne.1': 'contrôle de maths' })).toBe('CONTRÔLE DE MATHS');
  });

  it('une ligne fixe garde son texte', () => {
    expect(catalogueInstantLineText(flip.lines[2] as CatalogueInstantLine, { 'ligne.1': 'x' })).toBe('FLIP');
  });

  it('la taille d’origine tient tant que la valeur a la place, puis rétrécit sans passer sous son plancher', () => {
    const l = line({ size: 60, w: 100 });
    expect(catalogueInstantFittedSize(l, 110)).toBe(60);
    expect(catalogueInstantFittedSize(l, 150)).toBeCloseTo(46, 5);
    expect(catalogueInstantFittedSize(l, 10_000)).toBeCloseTo(60 * CATALOGUE_INSTANT_MIN_SCALE, 5);
  });
});
