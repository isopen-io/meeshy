import { describe, expect, test } from 'bun:test';

import { copiedStickerPick } from './copied-sticker';

/**
 * LE STICKER COPIÉ (#22809, #22968) — le lien `meeshy-sticker:` refait
 * l'image et repart avec son gabarit et ses valeurs. La même loi sert la
 * feuille de stickers, le champ d'un message et celui d'un commentaire.
 */

const fileDeps = {
  fetchText: async () => '<svg viewBox="0 0 10 10"></svg>',
  rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
};

describe('copiedStickerPick', () => {
  test('un lien de sticker refait l’image et rend le gabarit avec ses valeurs', async () => {
    const pending = copiedStickerPick('meeshy-sticker:cat.instants.heure-cadran?time=18%3A42', { fileDeps });
    if (pending === null) throw new Error('lien non reconnu');
    const picked = await pending;
    expect(picked?.sticker).toEqual({ templateId: 'cat.instants.heure-cadran', slots: { time: '18:42' } });
    expect(picked?.file.type).toBe('image/png');
  });

  test('un texte sans lien n’est pas un sticker : la réponse est immédiate, le texte se colle comme du texte', () => {
    expect(copiedStickerPick('Bonjour à tous', { fileDeps })).toBeNull();
    expect(copiedStickerPick('', { fileDeps })).toBeNull();
  });

  test('dans un champ de saisie, seul le lien SEUL devient un sticker : une phrase qui en contient un reste du texte', async () => {
    expect(copiedStickerPick('regarde meeshy-sticker:cat.fait-main.jeune-jpp', { fileDeps, alone: true })).toBeNull();
    expect(copiedStickerPick('regarde meeshy-sticker:cat.fait-main.jeune-jpp', { fileDeps })).not.toBeNull();
    const pending = copiedStickerPick('  meeshy-sticker:cat.fait-main.jeune-jpp\n', { fileDeps, alone: true });
    expect((await pending)?.sticker).toEqual({ templateId: 'cat.fait-main.jeune-jpp' });
  });

  test('un lien dont l’image ne se refait pas est bien un sticker, mais rien ne part', async () => {
    const pending = copiedStickerPick('meeshy-sticker:pack.tiers.x', { fileDeps });
    expect(pending).not.toBeNull();
    expect(await pending).toBeNull();
  });
});
