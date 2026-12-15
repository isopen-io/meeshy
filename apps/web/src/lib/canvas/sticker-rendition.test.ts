import { describe, expect, test } from 'bun:test';

import { STICKER_IMAGE_FALLBACK_EMOJI } from './sticker';
import { stickerRenditions } from './sticker-rendition';

/*
 * #22969 — un sticker posé sur iOS ne porte souvent qu'un `templateId` (et le
 * repli emoji que son gabarit déclare). Le lecteur web peignait ce repli, ou
 * 🖼️ : le dessin, lui, n'arrivait jamais. La cascade est celle de la bulle
 * (`message-body-blocks.tsx`) : le gabarit vectoriel, puis l'image jointe,
 * puis l'emoji, puis le repli générique.
 */
describe('stickerRenditions — le gabarit vectoriel avant tout repli (#22969)', () => {
  test('cat.<id> ⇒ le SVG du catalogue, puis l’image jointe, puis l’emoji', () => {
    expect(stickerRenditions({ templateId: 'cat.animes.calin', emoji: '🤗', postMediaId: 'm1' }, '/media/m1.png')).toEqual([
      { kind: 'catalogue', asset: '/stickers/catalogue/svg/animes/calin.svg' },
      { kind: 'image', src: '/media/m1.png' },
      { kind: 'glyph', glyph: '🤗' },
    ]);
  });

  test('mee.<id> ⇒ le moteur Mee, avec les seules valeurs textuelles posées', () => {
    expect(stickerRenditions({ templateId: 'mee.mee-coucou', slots: { name: 'Ana', age: 3 } }, undefined)).toEqual([
      { kind: 'mee', templateId: 'mee.mee-coucou', slots: { name: 'Ana' } },
      { kind: 'glyph', glyph: STICKER_IMAGE_FALLBACK_EMOJI },
    ]);
  });

  test('un gabarit que ce binaire ne dessine pas ⇒ l’image jointe, puis l’emoji', () => {
    expect(stickerRenditions({ templateId: 'confetti', emoji: '🎉', postMediaId: 'm1' }, '/media/m1.png')).toEqual([
      { kind: 'image', src: '/media/m1.png' },
      { kind: 'glyph', glyph: '🎉' },
    ]);
  });

  test('un identifiant de catalogue mal formé n’est pas un SVG à charger', () => {
    expect(stickerRenditions({ templateId: 'cat.../etc/passwd' }, undefined)).toEqual([{ kind: 'glyph', glyph: STICKER_IMAGE_FALLBACK_EMOJI }]);
  });

  test('sans gabarit, l’emoji EST le sticker : le glyphe seul, même si une image est jointe', () => {
    expect(stickerRenditions({ emoji: '🔥', postMediaId: 'm1' }, '/media/m1.png')).toEqual([{ kind: 'glyph', glyph: '🔥' }]);
  });

  test('sans gabarit ni emoji, une image ⇒ elle, puis le repli générique si elle manque', () => {
    expect(stickerRenditions({ postMediaId: 'm1' }, '/media/m1.png')).toEqual([
      { kind: 'image', src: '/media/m1.png' },
      { kind: 'glyph', glyph: STICKER_IMAGE_FALLBACK_EMOJI },
    ]);
  });

  test('aucune source désignée ⇒ rien (l’objet est rejeté, comme avant)', () => {
    expect(stickerRenditions({}, undefined)).toEqual([]);
  });
});

describe('une scène pose un sticker par sa RÉFÉRENCE (#23218, #22969)', () => {
  const pack = { kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙' } as const;

  test('la référence d’abord, puis l’image attachée, puis le glyphe', () => {
    expect(stickerRenditions({ ref: pack, postMediaId: 'm1' }, 'https://cdn/x.png')).toEqual([
      { kind: 'ref', ref: pack },
      { kind: 'image', src: 'https://cdn/x.png' },
      { kind: 'glyph', glyph: STICKER_IMAGE_FALLBACK_EMOJI },
    ]);
    expect(stickerRenditions({ ref: pack, emoji: '🌙' }, undefined)).toEqual([{ kind: 'ref', ref: pack }, { kind: 'glyph', glyph: '🌙' }]);
  });

  test('une référence seule, sans emoji ni image : son alt tient lieu de glyphe', () => {
    expect(stickerRenditions({ ref: pack }, undefined)).toEqual([{ kind: 'ref', ref: pack }, { kind: 'glyph', glyph: '🌙' }]);
  });

  test('une référence emoji se dessine par le glyphe de sa clé', () => {
    expect(stickerRenditions({ ref: { kind: 'emoji', key: '1f600' } }, undefined)).toEqual([{ kind: 'glyph', glyph: '😀' }]);
  });

  test('sans référence, la scène d’avant à l’identique ; une référence illisible est ignorée', () => {
    expect(stickerRenditions({ emoji: '🔥' }, undefined)).toEqual([{ kind: 'glyph', glyph: '🔥' }]);
    expect(stickerRenditions({ emoji: '🔥', ref: { kind: 'pack' } }, undefined)).toEqual([{ kind: 'glyph', glyph: '🔥' }]);
  });
});
