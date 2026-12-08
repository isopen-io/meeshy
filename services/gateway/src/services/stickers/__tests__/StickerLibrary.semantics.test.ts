/**
 * UN STICKER COPIÉ GARDE CE QU'IL VEUT DIRE (#22809) — « Copier » sur un
 * Instant reçu le range dans « Mes stickers » avec son gabarit, ses valeurs,
 * son humeur et ses mots-clés : il reste trouvable par le sens.
 *
 * @jest-environment node
 */
import sharp from 'sharp';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { StickerLibrary } from '../StickerLibrary';

type Row = Record<string, unknown> & { id: string; userId: string; contentHash: string; lastUsedAt: Date };
const ALICE = '65f0c0ffee0000000000a11c';

function memoryLibrary() {
  const rows: Row[] = [];
  const matches = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => row[key] === value);
  const userSticker = {
    findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)),
    count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)).length,
    findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => matches(row, where)) ?? null,
    create: async ({ data }: { data: Omit<Row, 'id'> }) => {
      const row = { ...data, id: `65f0c0ffee00000000${String(rows.length + 1).padStart(6, '0')}` } as Row;
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const index = rows.findIndex((row) => row.id === where.id);
      rows[index] = { ...rows[index], ...data } as Row;
      return rows[index];
    },
  };
  let t = Date.parse('2026-12-08T10:00:00Z');
  const lib = new StickerLibrary({
    prisma: { userSticker } as unknown as PrismaClient,
    files: { write: async () => undefined, remove: async () => undefined },
    now: () => new Date((t += 1000)),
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
