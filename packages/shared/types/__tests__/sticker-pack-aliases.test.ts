import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  canonicalStickerId,
  isStickerSort,
  parseCanonicalStickerId,
  parseStickerPackAliases,
  resolveStickerIdentity,
  stickerPackSuccessors,
} from '../sticker-pack-aliases';

type Vectors = {
  readonly table: unknown;
  readonly identities: readonly { readonly input: string; readonly expected: { readonly pack: string; readonly key: string } | null }[];
  readonly packs: readonly { readonly slug: string; readonly expected: readonly string[] }[];
  readonly canonical: readonly { readonly input: string; readonly expected: { readonly publisher: string; readonly pack: string; readonly key: string } | null }[];
};

const vectors = JSON.parse(
  readFileSync(join(__dirname, '../../fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json'), 'utf8'),
) as Vectors;
const table = parseStickerPackAliases(vectors.table)!;

describe('les alias des stickers (#23999) — les vecteurs communs aux quatre lecteurs', () => {
  it('lit la table des vecteurs', () => {
    expect(table).not.toBeNull();
  });

  it.each(vectors.identities.map((vector) => [vector.input, vector.expected] as const))('résout « %s »', (input, expected) => {
    expect(resolveStickerIdentity(table, input)).toEqual(expected);
  });

  it.each(vectors.packs.map((vector) => [vector.slug, vector.expected] as const))('rend les successeurs de « %s »', (slug, expected) => {
    expect(stickerPackSuccessors(table, slug)).toEqual(expected);
  });

  it.each(vectors.canonical.map((vector) => [vector.input, vector.expected] as const))('lit l’identifiant canonique « %s »', (input, expected) => {
    expect(parseCanonicalStickerId(input)).toEqual(expected);
  });

  it('écrit l’identifiant canonique que le lecteur relit', () => {
    expect(canonicalStickerId({ publisher: 'meeshy', pack: 'humour', key: 'fou-rire' })).toBe('meeshy.humour.fou-rire');
  });
});

describe('une table qui n’a pas la forme', () => {
  it.each([null, [], { version: 2, publisher: 'meeshy', packs: {}, items: {} }, { version: 1, publisher: 'meeshy', packs: [], items: {} }])(
    'ne se lit pas (%j)',
    (input) => {
      expect(parseStickerPackAliases(input)).toBeNull();
    },
  );

  it('écarte une entrée mal formée sans perdre les autres', () => {
    const read = parseStickerPackAliases({
      version: 1,
      publisher: 'meeshy',
      packs: { 'meeshy-fait-main': { dir: 'fait-main', successors: ['humour', 'Pas Un Slug', 3] }, vide: { dir: 'x', successors: [] } },
      items: { 'fait-main.a': 'humour/a', 'fait-main.b': 'pas une adresse', 'fait-main.c': 7 },
    });
    expect(read?.packs).toEqual({ 'meeshy-fait-main': { dir: 'fait-main', successors: ['humour'] } });
    expect(read?.items).toEqual({ 'fait-main.a': 'humour/a' });
  });

  it('ne lit jamais une clé héritée du prototype', () => {
    const read = parseStickerPackAliases({ version: 1, publisher: 'meeshy', packs: {}, items: {} })!;
    expect(resolveStickerIdentity(read, 'toString')).toBeNull();
    expect(resolveStickerIdentity(read, 'constructor/x')).toEqual({ pack: 'constructor', key: 'x' });
    expect(stickerPackSuccessors(read, 'constructor')).toEqual(['constructor']);
  });
});

describe('la sorte d’un sticker', () => {
  it('ne connaît que fixe, animé, instant et live', () => {
    expect(['fixed', 'animated', 'instant', 'live'].every(isStickerSort)).toBe(true);
    expect(isStickerSort('cinematic')).toBe(false);
  });
});
