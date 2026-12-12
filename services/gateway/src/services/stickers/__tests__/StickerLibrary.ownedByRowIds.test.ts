/**
 * `StickerLibrary.ownedByRowIds` (#23142, GL) — les stickers de LIGNE qu'un compte garde, sur une base où
 * `deletedAt` et `moderationHiddenAt` sont ABSENTS d'une ligne jamais retirée (la création ne les pose pas) :
 * sous Mongo, `champ: null` ne trouve pas un champ absent. Le double évalue les clauses comme Mongo
 * (`mongo-where.ts`), donc ce témoin rougit sur ce piège.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { StickerLibrary } from '../StickerLibrary';
import { memoryStickerDb, memoryStickerFiles } from './stickerLibraryMemoryDb';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const PUBLIC_ID = '0123456789abcdef0123456789abcdef';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: ALICE, contentHash: id, mimeType: 'image/webp', filePath: `stickers/${ALICE}/${id}.webp`, width: 512, height: 512,
  animated: false, lastUsedAt: new Date(0), createdAt: new Date(0), ...over,
});

const libraryWith = (rows: readonly Record<string, unknown>[]) => {
  const db = memoryStickerDb();
  db.rows.push(...(rows as never[]));
  return { db, library: new StickerLibrary({ prisma: db.prisma, files: memoryStickerFiles().files, newPublicId: () => 'f'.repeat(32) }) };
};

describe('StickerLibrary.ownedByRowIds — la bibliothèque d’un compte, par identifiant de ligne', () => {
  it('trouve une ligne jamais retirée, dont deletedAt et moderationHiddenAt sont ABSENTS', async () => {
    const id = '68b00000000000000000aa01';
    const { library } = libraryWith([row(id, { publicId: PUBLIC_ID, description: 'chat' })]);

    const owned = await library.ownedByRowIds(ALICE, [id]);

    expect([...owned.entries()]).toEqual([[id, { publicId: PUBLIC_ID, description: 'chat' }]]);
  });

  it('attribue à la volée l’identifiant opaque d’une ligne d’avant la référence', async () => {
    const id = '68b00000000000000000aa02';
    const { library, db } = libraryWith([row(id)]);

    const owned = await library.ownedByRowIds(ALICE, [id]);

    expect(owned.get(id)).toEqual({ publicId: 'f'.repeat(32), description: null });
    expect((db.rows.find((candidate) => candidate.id === id) as { publicId?: string }).publicId).toBe('f'.repeat(32));
  });

  it('ne rend ni la ligne d’un autre compte, ni une ligne retirée par son propriétaire ou par la modération', async () => {
    const ids = ['68b00000000000000000aa03', '68b00000000000000000aa04', '68b00000000000000000aa05'];
    const { library } = libraryWith([
      row(ids[0]!, { userId: BOB, publicId: 'a'.repeat(32) }),
      row(ids[1]!, { publicId: 'b'.repeat(32), deletedAt: new Date(1) }),
      row(ids[2]!, { publicId: 'c'.repeat(32), moderationHiddenAt: new Date(1) }),
    ]);

    expect((await library.ownedByRowIds(ALICE, ids)).size).toBe(0);
  });
});
