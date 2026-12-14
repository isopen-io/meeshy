/**
 * LE RATTRAPAGE DES IDENTIFIANTS OPAQUES (#23143) — chaque `UserSticker` d'avant la bibliothèque par
 * référence reçoit son `publicId`, une fois. Joué à blanc d'abord, compté, idempotent ; la façade est
 * `scripts/backfill-user-sticker-ids.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { isStickerPublicId } from '@meeshy/shared/types/sticker-definition';
import { backfillUserStickerPublicIds } from '../StickerLibrary';
import { memoryStickerDb } from './stickerLibraryMemoryDb';

const ALICE = '65f0c0ffee0000000000a11c';
const KEPT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function seeded(withoutId: number) {
  const db = memoryStickerDb();
  db.rows.push(
    ...[...Array(withoutId)].map((_, i) => ({ id: `65f0c0ffee00000000${String(i).padStart(6, '0')}`, userId: ALICE, contentHash: `h-${i}` })),
    { id: '65f0c0ffee0000000099aaaa', userId: ALICE, contentHash: 'h-kept', publicId: KEPT },
    { id: '65f0c0ffee0000000099bbbb', userId: ALICE, contentHash: 'h-null', publicId: null },
  );
  return db;
}

describe('backfillUserStickerPublicIds', () => {
  it('donne à chaque ligne qui n’en a pas un identifiant opaque distinct, et garde ceux déjà posés', async () => {
    const { prisma, rows } = seeded(5);

    const report = await backfillUserStickerPublicIds(prisma, { dryRun: false, batchSize: 2 });

    expect(report).toEqual({ scanned: 6, assigned: 6, raced: 0, failed: 0, alreadySet: 1 });
    const ids = rows.map((row) => row.publicId as string);
    expect(ids.every(isStickerPublicId)).toBe(true);
    expect(new Set(ids).size).toBe(rows.length);
    expect(rows.find((row) => row.id === '65f0c0ffee0000000099aaaa')?.publicId).toBe(KEPT);
  });

  it('à blanc, compte ce qu’il ferait et n’écrit rien', async () => {
    const { prisma, rows } = seeded(3);

    const report = await backfillUserStickerPublicIds(prisma, { dryRun: true, batchSize: 2 });

    expect(report).toEqual({ scanned: 4, assigned: 0, raced: 0, failed: 0, alreadySet: 1 });
    expect(rows.filter((row) => isStickerPublicId(String(row.publicId ?? '')))).toHaveLength(1);
  });

  it('rejoué, ne réécrit rien', async () => {
    const { prisma, rows } = seeded(3);
    await backfillUserStickerPublicIds(prisma, { dryRun: false });
    const before = rows.map((row) => row.publicId);

    const report = await backfillUserStickerPublicIds(prisma, { dryRun: false });

    expect(report).toEqual({ scanned: 0, assigned: 0, raced: 0, failed: 0, alreadySet: 5 });
    expect(rows.map((row) => row.publicId)).toEqual(before);
  });

  it('compte, sans s’arrêter, une ligne dont l’identifiant tiré heurte un autre', async () => {
    const { prisma, rows } = seeded(2);
    const draws = [KEPT, '1'.repeat(32), '2'.repeat(32)];

    const report = await backfillUserStickerPublicIds(prisma, { dryRun: false, newPublicId: () => draws.shift() ?? '3'.repeat(32) });

    expect(report).toMatchObject({ scanned: 3, assigned: 2, failed: 1 });
    expect(rows.filter((row) => row.publicId === KEPT)).toHaveLength(1);
  });
});
