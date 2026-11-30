/**
 * La graine STABLE du visuel Imager d'une publication sans média (#21166).
 *
 * Une publication sans média se montre, dans une conversation (#21165) comme
 * dans son image d'aperçu hors Meeshy (#21169), par un visuel façon « Imager ».
 * La loi est celle de la planche validée par le porteur
 * (`docs/product/planche-carte-publication-en-conversation.html` § 5) :
 * h = FNV-1a 32 bits ; palette = h mod 14 ; typographie = (h ≫ 4) mod 8 ;
 * inclinaison = (h ≫ 8) mod 3 ; alignement = (h ≫ 11) mod 2 ;
 * motif = (h ≫ 13) mod 5. Aucun FORMAT : la hauteur de la bulle reste stable.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  PUBLICATION_VISUAL_ALIGNMENTS,
  PUBLICATION_VISUAL_MOTIFS,
  PUBLICATION_VISUAL_PALETTES,
  PUBLICATION_VISUAL_TILTS,
  PUBLICATION_VISUAL_TILT_DEGREES,
  PUBLICATION_VISUAL_TYPEFACES,
  fnv1a32,
  publicationVisualSeed,
  type PublicationVisualSeed,
} from '../utils/publication-visual-seed';

type Vector = { readonly id: string; readonly hash: number; readonly seed: PublicationVisualSeed };
type Vectors = {
  readonly palettes: readonly string[];
  readonly typefaces: readonly string[];
  readonly tilts: readonly string[];
  readonly tiltDegrees: Readonly<Record<string, number>>;
  readonly alignments: readonly string[];
  readonly motifs: readonly string[];
  readonly vectors: readonly Vector[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/publication-visual-seed.vectors.json', import.meta.url), 'utf8'),
) as Vectors;

const objectIdAt = (n: number) => `65a1b2c3d4e5f6${n.toString(16).padStart(10, '0')}`;

const PLANCHE_IDS = [
  '674b1f0e9c3a2d0012ab34cd',
  '674b20a17e5f8c0013cd56ef',
  '674b2233aa01bc0014ef7890',
  '674b23c45b62de00150a1b2c',
  '674b2555c9d3f000162c3d4e',
  '674b26e6e0a41200174e5f60',
] as const;

describe('fnv1a32 — le hachage est celui que les miroirs réécriront, pas une invention', () => {
  it('rend les valeurs de référence publiées de FNV-1a 32 bits', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });

  it('rend toujours un entier non signé sur 32 bits', () => {
    const hash = fnv1a32('ffffffffffffffffffffffff');
    expect(Number.isInteger(hash)).toBe(true);
    expect(hash).toBeGreaterThanOrEqual(0);
    expect(hash).toBeLessThan(2 ** 32);
  });

  it('hache un identifiant non ASCII unité de code par unité de code, comme les miroirs', () => {
    expect(fnv1a32('é')).toBe(Math.imul(0x811c9dc5 ^ 0xe9, 0x01000193) >>> 0);
  });
});

describe('publicationVisualSeed — la loi de la planche, tranche par tranche', () => {
  it('rend le même visuel pour la même publication, à chaque appel', () => {
    const id = '65a1b2c3d4e5f60718293a4b';
    expect(publicationVisualSeed({ id })).toEqual(publicationVisualSeed({ id }));
  });

  it('puise dans les catalogues d’Imager, dans leur ordre', () => {
    expect(PUBLICATION_VISUAL_PALETTES).toEqual([
      'aurore', 'minuit', 'lagon', 'braise', 'foret', 'velours', 'ardoise',
      'editorial', 'manuscrit', 'neige', 'peche', 'menthe', 'citron', 'lavande',
    ]);
    expect(PUBLICATION_VISUAL_TYPEFACES).toEqual(['rond', 'didone', 'plume', 'affiche', 'futur', 'machine', 'marqueur', 'systeme']);
    expect(PUBLICATION_VISUAL_TILTS).toEqual(['none', 'left', 'right']);
    expect(PUBLICATION_VISUAL_TILT_DEGREES).toEqual({ none: 0, left: -3, right: 3 });
    expect(PUBLICATION_VISUAL_ALIGNMENTS).toEqual(['start', 'center']);
    expect(PUBLICATION_VISUAL_MOTIFS).toEqual(['silence', 'filet', 'guillemets', 'panneau', 'cadre']);
  });

  it('dérive chaque dimension de SA tranche du hachage', () => {
    const ids = Array.from({ length: 60 }, (_, n) => objectIdAt(n));
    ids.forEach((id) => {
      const h = fnv1a32(id);
      expect(publicationVisualSeed({ id })).toEqual({
        palette: PUBLICATION_VISUAL_PALETTES[h % 14],
        paletteIndex: h % 14,
        typeface: PUBLICATION_VISUAL_TYPEFACES[(h >>> 4) % 8],
        tilt: PUBLICATION_VISUAL_TILTS[(h >>> 8) % 3],
        alignment: PUBLICATION_VISUAL_ALIGNMENTS[(h >>> 11) % 2],
        motif: PUBLICATION_VISUAL_MOTIFS[(h >>> 13) % 5],
      });
    });
  });

  it('ne tire aucun format : rien dans la graine ne change la hauteur de la bulle', () => {
    expect(Object.keys(publicationVisualSeed({ id: PLANCHE_IDS[0] })).sort()).toEqual(
      ['alignment', 'motif', 'palette', 'paletteIndex', 'tilt', 'typeface'],
    );
  });

  it('couvre toutes les valeurs de chaque dimension sur un échantillon d’identifiants réels', () => {
    const seeds = Array.from({ length: 400 }, (_, n) => publicationVisualSeed({ id: objectIdAt(n) }));
    expect(new Set(seeds.map((seed) => seed.palette)).size).toBe(14);
    expect(new Set(seeds.map((seed) => seed.typeface)).size).toBe(8);
    expect(new Set(seeds.map((seed) => seed.tilt)).size).toBe(3);
    expect(new Set(seeds.map((seed) => seed.alignment)).size).toBe(2);
    expect(new Set(seeds.map((seed) => seed.motif)).size).toBe(5);
  });
});

describe('les vecteurs partagés — ce que Swift, Kotlin et la passerelle rejoueront', () => {
  it('portent les mêmes catalogues que la loi, dans le même ordre', () => {
    expect(vectors.palettes).toEqual(PUBLICATION_VISUAL_PALETTES);
    expect(vectors.typefaces).toEqual(PUBLICATION_VISUAL_TYPEFACES);
    expect(vectors.tilts).toEqual(PUBLICATION_VISUAL_TILTS);
    expect(vectors.tiltDegrees).toEqual(PUBLICATION_VISUAL_TILT_DEGREES);
    expect(vectors.alignments).toEqual(PUBLICATION_VISUAL_ALIGNMENTS);
    expect(vectors.motifs).toEqual(PUBLICATION_VISUAL_MOTIFS);
  });

  it('contiennent les six identifiants de la planche', () => {
    expect(vectors.vectors.map((vector) => vector.id)).toEqual(expect.arrayContaining([...PLANCHE_IDS]));
  });

  it('couvrent chaque palette, typographie, inclinaison, alignement et motif', () => {
    const seeds = vectors.vectors.map((vector) => vector.seed);
    expect(new Set(seeds.map((seed) => seed.palette)).size).toBe(14);
    expect(new Set(seeds.map((seed) => seed.typeface)).size).toBe(8);
    expect(new Set(seeds.map((seed) => seed.tilt)).size).toBe(3);
    expect(new Set(seeds.map((seed) => seed.alignment)).size).toBe(2);
    expect(new Set(seeds.map((seed) => seed.motif)).size).toBe(5);
  });

  it('chaque vecteur est rendu à l’identique par la loi TS', () => {
    vectors.vectors.forEach((vector) => {
      expect(fnv1a32(vector.id)).toBe(vector.hash);
      expect(publicationVisualSeed({ id: vector.id })).toEqual(vector.seed);
    });
  });
});
