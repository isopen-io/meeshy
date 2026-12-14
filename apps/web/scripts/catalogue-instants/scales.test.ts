import { describe, expect, test } from 'bun:test';

import type { CatalogueInstant, CatalogueInstantLine } from '@meeshy/shared/types/sticker-catalogue-instants';

import { scalesOf } from './scales';

const line = (datum: string, text: string, slot: string | null = 'ligne.1'): CatalogueInstantLine => ({
  slot,
  datum,
  text,
  part: null,
  up: false,
  font: 'f',
  size: 12,
  x: 0,
  y: 0,
  w: 10,
  ls: 0,
  m: [1, 0, 0, 1, 0, 0],
  layers: [],
  pd: '0',
});
const drawing = (...lines: CatalogueInstantLine[]): CatalogueInstant => ({ src: '0', freeze: [], lines });

describe('une famille de dessins à paliers devient une échelle (#23608)', () => {
  test('la pile : ses paliers rangés par valeur, « en charge » à la fin', () => {
    const scales = scalesOf({
      'fait-main.batterie-pile-2': drawing(line('batterie', '12 %')),
      'fait-main.batterie-pile-0': drawing(line('batterie', '1%')),
      'fait-main.batterie-pile-7': drawing(line('batterie', 'en charge')),
      'fait-main.batterie-pile-5': drawing(line('batterie', '87 %'), line('texte', 'BATTERIE', null)),
    });
    expect(scales).toEqual({
      'fait-main.batterie-pile': {
        datum: 'batterie',
        slot: 'ligne.1',
        steps: [
          { id: 'fait-main.batterie-pile-0', value: 1, text: '1%' },
          { id: 'fait-main.batterie-pile-2', value: 12, text: '12 %' },
          { id: 'fait-main.batterie-pile-5', value: 87, text: '87 %' },
          { id: 'fait-main.batterie-pile-7', value: null, text: 'en charge' },
        ],
      },
    });
  });

  test('moins de trois valeurs, une donnée sans niveau, deux emplacements ou deux valeurs égales : pas d’échelle', () => {
    expect(
      scalesOf({
        'a.pile-0': drawing(line('batterie', '5%')),
        'a.pile-1': drawing(line('batterie', '50%')),
        'b.compte-0': drawing(line('duree', 'J-3')),
        'b.compte-1': drawing(line('duree', 'J-1')),
        'b.compte-2': drawing(line('duree', 'J-7')),
        'c.fiche-0': drawing(line('temperature', '7°'), line('lieu', 'Lyon', 'ligne.2')),
        'c.fiche-1': drawing(line('temperature', '12°')),
        'c.fiche-2': drawing(line('temperature', '20°')),
        'd.gros-0': drawing(line('temperature', '7°')),
        'd.gros-1': drawing(line('temperature', '7 °')),
        'd.gros-2': drawing(line('temperature', '20°')),
      }),
    ).toEqual({});
  });
});
