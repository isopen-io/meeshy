/**
 * UN STICKER COPIÉ GARDE CE QU'IL VEUT DIRE (#22809) — « Copier » sur un
 * Instant reçu le range dans « Mes stickers » avec son gabarit, ses valeurs,
 * son humeur et ses mots-clés : il reste trouvable par le sens.
 *
 * @jest-environment node
 */
import sharp from 'sharp';
import { StickerLibrary } from '../StickerLibrary';
import { memoryStickerDb, stickerClock } from './stickerLibraryMemoryDb';

const ALICE = '65f0c0ffee0000000000a11c';

function memoryLibrary() {
  const { prisma, rows } = memoryStickerDb();
  const lib = new StickerLibrary({
    prisma,
    files: { write: async () => undefined, remove: async () => undefined },
    now: stickerClock(Date.parse('2026-12-08T10:00:00Z')),
    newFileId: () => `file-${rows.length + 1}`,
  });
  return { lib, rows };
}

const png = (red: number) => sharp({ create: { width: 64, height: 64, channels: 4, background: { r: red, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer();

const instant = {
  templateId: 'cat.instants.heure-cadran',
  slots: { time: '18:42' },
  mood: 'cool',
  category: 'temps',
  keywords: { fr: ['heure', 'il est tard'], en: ['time', 'late'] },
  titles: { fr: 'Heure', en: 'Time' },
} as const;

describe('StickerLibrary — la sémantique gardée', () => {
  it('un Instant copié garde son gabarit, ses valeurs, son humeur et ses mots-clés, et les rend à la lecture', async () => {
    const { lib } = memoryLibrary();
    const outcome = await lib.create(ALICE, { bytes: await png(1), origin: 'received', semantics: instant });

    expect(outcome.kind === 'created' && outcome.sticker.semantics).toEqual(instant);
    expect((await lib.list(ALICE))[0]?.semantics).toEqual(instant);
  });

  it('ce que le client envoie à côté de la sémantique n’atteint jamais la base', async () => {
    const { lib, rows } = memoryLibrary();
    await lib.create(ALICE, {
      bytes: await png(2),
      origin: 'received',
      semantics: { ...instant, mood: 'inventée', forged: { $where: 'x' } } as unknown as typeof instant,
    });

    expect(rows[0]?.['semantics']).toEqual({
      templateId: instant.templateId,
      slots: instant.slots,
      category: instant.category,
      keywords: instant.keywords,
      titles: instant.titles,
    });
  });

  it('sans sémantique, rien n’est écrit et rien n’est servi : un sticker ordinaire ne change pas', async () => {
    const { lib, rows } = memoryLibrary();
    const outcome = await lib.create(ALICE, { bytes: await png(3), origin: 'upload' });

    expect(rows[0]?.['semantics']).toBeUndefined();
    expect(outcome.kind === 'created' && 'semantics' in outcome.sticker).toBe(false);
  });

  it('recopier la même image apporte sa sémantique au sticker qui n’en avait pas, sans écraser celle qu’il avait', async () => {
    const { lib } = memoryLibrary();
    const bytes = await png(4);
    await lib.create(ALICE, { bytes, origin: 'upload' });

    const enriched = await lib.create(ALICE, { bytes, origin: 'received', semantics: instant });
    expect(enriched.kind === 'existing' && enriched.sticker.semantics).toEqual(instant);

    const again = await lib.create(ALICE, { bytes, origin: 'received', semantics: { mood: 'rage' } });
    expect(again.kind === 'existing' && again.sticker.semantics).toEqual(instant);
  });

  it('une sémantique illisible en base est ignorée, le sticker reste servi', async () => {
    const { lib, rows } = memoryLibrary();
    await lib.create(ALICE, { bytes: await png(5), origin: 'upload' });
    rows[0]!['semantics'] = 'pas un objet';

    const [sticker] = await lib.list(ALICE);
    expect(sticker?.id).toBeDefined();
    expect(sticker && 'semantics' in sticker).toBe(false);
  });
});
