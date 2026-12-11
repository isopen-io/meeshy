/**
 * #8959 — un sticker NEUF fait par l'utilisateur (fichier, collage,
 * détourage) crédite `tool.sticker_created` ; une image déjà connue, un sticker
 * reçu et gardé ou un refus ne créditent rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import sharp from 'sharp';
import type { StickerOrigin } from '@meeshy/shared/types/sticker-definition';
import { StickerLibrary } from '../StickerLibrary';
import { memoryStickerDb, memoryStickerFiles } from './stickerLibraryMemoryDb';

const ALICE = '65f0c0ffee0000000000a11c';

function library() {
  const engagement = { recordActivity: jest.fn<any>(async () => undefined) };
  const lib = new StickerLibrary({ prisma: memoryStickerDb().prisma, files: memoryStickerFiles().files, engagement });
  return { lib, engagement };
}

const png = (red: number) =>
  sharp({ create: { width: 64, height: 64, channels: 4, background: { r: red, g: 10, b: 10, alpha: 0.4 } } }).png().toBuffer();

describe('#8959 — `tool.sticker_created`', () => {
  it.each<StickerOrigin>(['upload', 'paste', 'lift'])('crédite un sticker neuf créé par « %s »', async (origin) => {
    const { lib, engagement } = library();

    const outcome = await lib.create(ALICE, { bytes: await png(10), origin });

    expect(outcome.kind).toBe('created');
    expect(engagement.recordActivity).toHaveBeenCalledTimes(1);
    expect(engagement.recordActivity).toHaveBeenCalledWith(ALICE, 'tool.sticker_created');
  });

  it('ne crédite pas un sticker reçu et gardé', async () => {
    const { lib, engagement } = library();

    expect((await lib.create(ALICE, { bytes: await png(20), origin: 'received' })).kind).toBe('created');
    expect(engagement.recordActivity).not.toHaveBeenCalled();
  });

  it('ne recrédite pas une image déjà dans la bibliothèque', async () => {
    const { lib, engagement } = library();
    const bytes = await png(30);

    await lib.create(ALICE, { bytes, origin: 'upload' });
    const again = await lib.create(ALICE, { bytes, origin: 'upload' });

    expect(again.kind).toBe('existing');
    expect(engagement.recordActivity).toHaveBeenCalledTimes(1);
  });

  it("ne crédite rien pour ce qui n'est pas une image", async () => {
    const { lib, engagement } = library();

    expect((await lib.create(ALICE, { bytes: Buffer.from('pas une image'), origin: 'upload' })).kind).toBe('refused');
    expect(engagement.recordActivity).not.toHaveBeenCalled();
  });
});
