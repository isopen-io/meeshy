import { describe, expect, it } from 'vitest';

import { STICKER_MOODS, type StickerCatalogueCore, type StickerCatalogueEntry, type StickerCatalogueLanguageDoc, type StickerCataloguePackSlug, type StickerMood } from '../types/sticker-catalogue';
import { buildStickerSearchIndex, searchStickersInstalledFirst } from '../utils/sticker-search';

/**
 * La recherche montre d'abord les stickers des packs INSTALLÉS, puis le contenu des autres packs (#23736,
 * directive du porteur du 2026-12-13). Elle se fait sur l'appareil : aucun texte tapé ne part au serveur.
 */
const sticker = (id: string, pack: StickerCataloguePackSlug, keywords: readonly string[], mood: StickerMood = 'salut'): StickerCatalogueEntry => ({
  id,
  f: pack,
  t: id,
  m: mood,
  c: 'bonjour',
  k: keywords,
  e: '🙂',
  r: 'svg',
});

const core: StickerCatalogueCore = {
  version: 1,
  count: 5,
  moods: ['salut', 'faim'],
  stickers: [
    sticker('kawaii.chat', 'meeshy-kawaii', ['chat mignon']),
    sticker('mee.chat', 'mee', ['chat']),
    sticker('archive.chat', 'meeshy-v1', ['chat']),
    sticker('geek.chat', 'meeshy-geek', ['chat']),
    sticker('mee.chien', 'mee', ['chien'], 'faim'),
  ],
};

const french: StickerCatalogueLanguageDoc = {
  lang: 'fr',
  moods: Object.fromEntries(STICKER_MOODS.map((mood) => [mood, { label: mood, words: [] }])) as Record<StickerMood, { label: string; words: string[] }>,
  categories: {},
  packs: {},
  titles: {},
  keywords: {},
};

const index = buildStickerSearchIndex(core, [french]);
const served = (hits: ReturnType<typeof searchStickersInstalledFirst>) => hits.map((hit) => [hit.entry.id, hit.installed]);

describe('searchStickersInstalledFirst — les packs installés d’abord, puis les autres', () => {
  it('rend les stickers installés d’abord, puis ceux des packs non installés, chacun marqué', () => {
    const hits = searchStickersInstalledFirst(index, 'chat', { installed: new Set(['mee', 'meeshy-geek']) });
    expect(served(hits)).toEqual([
      ['mee.chat', true],
      ['geek.chat', true],
      ['archive.chat', false],
      ['kawaii.chat', false],
    ]);
  });

  it('n’offre jamais un pack masqué qui n’est pas installé', () => {
    const hits = searchStickersInstalledFirst(index, 'chat', { installed: new Set(['mee']), hidden: new Set(['meeshy-v1']) });
    expect(served(hits)).toEqual([
      ['mee.chat', true],
      ['geek.chat', false],
      ['kawaii.chat', false],
    ]);
  });

  it('un pack masqué mais installé reste servi avec les installés', () => {
    const hits = searchStickersInstalledFirst(index, 'chat', { installed: new Set(['meeshy-v1']), hidden: new Set(['meeshy-v1']) });
    expect(hits[0]).toMatchObject({ entry: { id: 'archive.chat' }, installed: true });
  });

  it('la borne s’applique au total, les installés passant d’abord', () => {
    const hits = searchStickersInstalledFirst(index, 'chat', { installed: new Set(['meeshy-geek']), limit: 2 });
    expect(served(hits)).toEqual([
      ['geek.chat', true],
      ['mee.chat', false],
    ]);
  });

  it('une requête vide ne rend rien', () => {
    expect(searchStickersInstalledFirst(index, '   ', { installed: new Set(['mee']) })).toEqual([]);
  });
});
