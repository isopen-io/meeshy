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
