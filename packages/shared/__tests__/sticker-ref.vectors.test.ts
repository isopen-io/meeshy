import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  STICKER_REF_RESERVED_PACKS,
  emojiGlyphFromStickerKey,
  emojiStickerKey,
  parseStickerRef,
  stickerRefHasStoredAsset,
} from '../types/sticker-ref';
import { isReservedPackSlug } from '../types/content-pack';

type ParseVector = { readonly _label: string; readonly input: unknown; readonly requireDigest: boolean; readonly expected: unknown };
type StoredAssetVector = { readonly _label: string; readonly pack: string; readonly expected: boolean };
type EmojiVector = { readonly _label: string; readonly glyph: string; readonly key: string };
type EmojiRefusedVector = { readonly _label: string; readonly glyph: string };

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-ref/sticker-ref.vectors.json', import.meta.url), 'utf8'),
) as {
  readonly parse: readonly ParseVector[];
  readonly storedAsset: readonly StoredAssetVector[];
  readonly emojiKey: readonly EmojiVector[];
  readonly emojiKeyRefused: readonly EmojiRefusedVector[];
};

describe('StickerRef — un sticker est une référence à un item de pack (#23141)', () => {
  it.each(vectors.parse.map((v) => [v._label, v] as const))('lecture : %s', (_label, v) => {
    expect(parseStickerRef(v.input, { requireDigest: v.requireDigest })).toEqual(v.expected);
  });

  it.each(vectors.storedAsset.map((v) => [v._label, v] as const))('actif gardé chez Meeshy : %s', (_label, v) => {
    expect(stickerRefHasStoredAsset(v.pack)).toBe(v.expected);
  });

  it.each(vectors.emojiKey.map((v) => [v._label, v] as const))('clé d’emoji, dans les deux sens : %s', (_label, v) => {
    expect(emojiStickerKey(v.glyph)).toBe(v.key);
    expect(emojiGlyphFromStickerKey(v.key)).toBe(v.glyph);
  });

  it.each(vectors.emojiKeyRefused.map((v) => [v._label, v] as const))('pas de clé d’emoji : %s', (_label, v) => {
    expect(emojiStickerKey(v.glyph)).toBeNull();
  });

  it('une clé d’emoji illisible ne rend aucun glyphe', () => {
    expect(emojiGlyphFromStickerKey('smile')).toBeNull();
    expect(emojiGlyphFromStickerKey('110000')).toBeNull();
  });

  it('les slugs réservés aux références ne peuvent être pris par aucun tiers', () => {
    expect(STICKER_REF_RESERVED_PACKS).toEqual(['user', 'emoji', 'klipy']);
    STICKER_REF_RESERVED_PACKS.forEach((slug) => {
      expect(isReservedPackSlug('sticker', slug, {})).toBe(true);
      expect(isReservedPackSlug('glory-frame', slug, {})).toBe(false);
    });
  });
});
