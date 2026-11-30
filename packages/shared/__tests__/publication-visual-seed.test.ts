/**
 * La graine STABLE du visuel Imager d'une publication sans média (#21166).
 *
 * Une publication sans média se montre, dans une conversation (#21165) comme
 * dans son image d'aperçu hors Meeshy (#21169), par un visuel façon « Imager » :
 * un fond, une orientation, un motif. « Aléatoire mais STABLE » : deux clients,
 * deux plateformes et le serveur doivent rendre le MÊME visuel pour la même
 * publication — d'où une fonction pure, un hachage documenté (FNV-1a 32 bits),
 * et des vecteurs partagés que les miroirs Swift et Kotlin rejoueront.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  PUBLICATION_VISUAL_MOTIFS,
  PUBLICATION_VISUAL_ORIENTATIONS,
  PUBLICATION_VISUAL_PALETTES,
  fnv1a32,
  publicationVisualSeed,
  type PublicationVisualSeed,
} from '../utils/publication-visual-seed';
import type { PostType } from '../types/post';

type Vector = { readonly id: string; readonly type: PostType; readonly hash: number; readonly seed: PublicationVisualSeed };
type Vectors = {
  readonly palettes: readonly string[];
  readonly orientations: readonly string[];
  readonly motifs: readonly string[];
  readonly vectors: readonly Vector[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/publication-visual-seed.vectors.json', import.meta.url), 'utf8'),
) as Vectors;

const objectIdAt = (n: number) => `65a1b2c3d4e5f6${n.toString(16).padStart(10, '0')}`;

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
});

describe('publicationVisualSeed — un visuel aléatoire mais STABLE par publication', () => {
  it('rend le même visuel pour la même publication, à chaque appel', () => {
    const id = '65a1b2c3d4e5f60718293a4b';
    expect(publicationVisualSeed({ id, type: 'POST' })).toEqual(publicationVisualSeed({ id, type: 'POST' }));
  });

  it('puise ses fonds dans les palettes RÉELLES de l’Imager, dans leur ordre', () => {
    expect(PUBLICATION_VISUAL_PALETTES).toEqual([
      'aurore', 'minuit', 'lagon', 'braise', 'foret', 'velours', 'ardoise',
      'editorial', 'manuscrit', 'neige', 'peche', 'menthe', 'citron', 'lavande',
    ]);
  });

  it('dérive palette, orientation et motif de tranches DISTINCTES du hachage', () => {
    const id = '65a1b2c3d4e5f60718293a4b';
    const hash = fnv1a32(id);
    const seed = publicationVisualSeed({ id, type: 'POST' });
    expect(seed.palette).toBe(PUBLICATION_VISUAL_PALETTES[hash % 14]);
    expect(seed.paletteIndex).toBe(hash % 14);
    expect(seed.orientation).toBe(PUBLICATION_VISUAL_ORIENTATIONS[Math.floor(hash / 14) % 3]);
    expect(seed.motif).toBe(PUBLICATION_VISUAL_MOTIFS[Math.floor(hash / 42) % 4]);
  });

  it('une story et un réel sont toujours verticaux, quelle que soit la graine', () => {
    const ids = Array.from({ length: 40 }, (_, n) => objectIdAt(n));
    ids.forEach((id) => {
      expect(publicationVisualSeed({ id, type: 'STORY' }).orientation).toBe('story');
      expect(publicationVisualSeed({ id, type: 'REEL' }).orientation).toBe('story');
    });
  });

  it('le type ne change ni le fond ni le motif : la même publication garde sa couleur partout', () => {
    const id = objectIdAt(7);
    const post = publicationVisualSeed({ id, type: 'POST' });
    const story = publicationVisualSeed({ id, type: 'STORY' });
    expect(story.palette).toBe(post.palette);
    expect(story.motif).toBe(post.motif);
  });

  it('une humeur et une publication varient leur orientation parmi portrait, carré et paysage', () => {
    const orientations = new Set(
      Array.from({ length: 200 }, (_, n) => publicationVisualSeed({ id: objectIdAt(n), type: 'STATUS' }).orientation),
    );
    expect([...orientations].sort()).toEqual(['landscape', 'portrait', 'square']);
  });

  it('couvre TOUTES les palettes et tous les motifs sur un échantillon d’identifiants réels', () => {
    const seeds = Array.from({ length: 400 }, (_, n) => publicationVisualSeed({ id: objectIdAt(n), type: 'POST' }));
    expect(new Set(seeds.map((seed) => seed.palette)).size).toBe(PUBLICATION_VISUAL_PALETTES.length);
    expect(new Set(seeds.map((seed) => seed.motif)).size).toBe(PUBLICATION_VISUAL_MOTIFS.length);
  });
});

describe('les vecteurs partagés — ce que Swift et Kotlin rejoueront', () => {
  it('portent les mêmes listes que la loi, dans le même ordre', () => {
    expect(vectors.palettes).toEqual(PUBLICATION_VISUAL_PALETTES);
    expect(vectors.orientations).toEqual(PUBLICATION_VISUAL_ORIENTATIONS);
    expect(vectors.motifs).toEqual(PUBLICATION_VISUAL_MOTIFS);
  });

  it('couvrent les quatre types et au moins chaque palette une fois', () => {
    expect(new Set(vectors.vectors.map((vector) => vector.type))).toEqual(new Set(['POST', 'REEL', 'STORY', 'STATUS']));
    expect(new Set(vectors.vectors.map((vector) => vector.seed.palette)).size).toBe(PUBLICATION_VISUAL_PALETTES.length);
  });

  it('chaque vecteur est rendu à l’identique par la loi TS', () => {
    vectors.vectors.forEach((vector) => {
      expect(fnv1a32(vector.id)).toBe(vector.hash);
      expect(publicationVisualSeed({ id: vector.id, type: vector.type })).toEqual(vector.seed);
    });
  });
});
