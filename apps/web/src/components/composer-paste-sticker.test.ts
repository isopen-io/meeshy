import { describe, expect, test } from 'bun:test';

import type { CopiedStickerPick } from '@/lib/stickers/copied-sticker';

import { handleComposerPaste, type ComposerPasteDeps } from './composer-paste';

/**
 * #22968 — UN STICKER COPIÉ COLLÉ DANS LE CHAMP D'UN MESSAGE part comme un
 * sticker, avec son gabarit ; le reste du collage suit la loi #9037.
 */

const fileDeps = {
  fetchText: async () => '<svg viewBox="0 0 10 10"></svg>',
  rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
};

type Recorded = { stickers: CopiedStickerPick[]; inserted: string[]; files: File[]; prevented: boolean };

const pasteEvent = (text: string, recorded: Recorded) => ({
  currentTarget: { value: '', selectionStart: 0, selectionEnd: 0 } as HTMLTextAreaElement,
  clipboardData: { files: [] as unknown as FileList, items: [] as unknown as DataTransferItemList, getData: (type: string) => (type === 'text/plain' ? text : '') } as unknown as DataTransfer,
  preventDefault: () => {
    recorded.prevented = true;
  },
});

const depsFor = (recorded: Recorded): ComposerPasteDeps => ({
  maxLength: undefined,
  textOrigin: { current: 'typed' },
  addFiles: (files) => {
    recorded.files.push(...files);
  },
  onSticker: (picked) => {
    recorded.stickers.push(picked);
  },
  insertText: (text) => {
    recorded.inserted.push(text);
  },
  fileDeps,
});

const fresh = (): Recorded => ({ stickers: [], inserted: [], files: [], prevented: false });

const settled = async (recorded: Recorded): Promise<void> => {
  for (let tick = 0; tick < 100 && recorded.stickers.length + recorded.inserted.length === 0; tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('handleComposerPaste — un sticker copié', () => {
  test('un lien de sticker seul part comme le sticker, avec son gabarit et ses valeurs', async () => {
    const recorded = fresh();
    handleComposerPaste(pasteEvent('meeshy-sticker:cat.instants.heure-cadran?time=18%3A42', recorded), depsFor(recorded));
    await settled(recorded);
    expect(recorded.prevented).toBe(true);
    expect(recorded.stickers.map((s) => s.sticker)).toEqual([{ templateId: 'cat.instants.heure-cadran', slots: { time: '18:42' } }]);
    expect(recorded.inserted).toEqual([]);
  });

  test('une phrase qui contient un lien reste du texte, laissée au navigateur', () => {
    const recorded = fresh();
    handleComposerPaste(pasteEvent('regarde meeshy-sticker:cat.fait-main.jeune-jpp', recorded), depsFor(recorded));
    expect(recorded.prevented).toBe(false);
    expect(recorded.stickers).toEqual([]);
  });

  test('un lien dont l’image ne se refait pas entre comme du texte : rien n’est perdu', async () => {
    const recorded = fresh();
    handleComposerPaste(pasteEvent('meeshy-sticker:pack.tiers.x', recorded), depsFor(recorded));
    await settled(recorded);
    expect(recorded.stickers).toEqual([]);
    expect(recorded.inserted).toEqual(['meeshy-sticker:pack.tiers.x']);
  });

  test('un texte ordinaire suit la loi du collage : laissé au navigateur', () => {
    const recorded = fresh();
    handleComposerPaste(pasteEvent('Bonjour à tous', recorded), depsFor(recorded));
    expect(recorded.prevented).toBe(false);
    expect(recorded.files).toEqual([]);
  });
});
