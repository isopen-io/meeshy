/**
 * Tests — SequenceService.nextSeq / currentSeq (SyncEngine A1).
 *
 * Le compteur DOIT être strictement croissant et par-utilisateur : c'est
 * l'invariant sur lequel repose la détection EXACTE des gaps côté client.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { SequenceService } from '../../../services/SequenceService';

type FindAndModify = {
  readonly findAndModify: string;
  readonly query: { readonly _id: { readonly $oid: string } };
  readonly update: { readonly $inc: { readonly lastSeq: { readonly $numberLong: string } } };
  readonly upsert: boolean;
  readonly new: boolean;
};

/**
 * `user_event_seq` en mémoire. La réponse a la forme que MongoDB 8.0.40 rend à
 * travers Prisma : un NumberLong y sort en nombre ordinaire.
 */
function makePrisma() {
  const store = new Map<string, number>();
  return {
    $runCommandRaw: jest.fn(async (command: FindAndModify) => {
      if (command.findAndModify !== 'user_event_seq' || !command.upsert || !command.new) throw new Error('commande inattendue');
      const userId = command.query._id.$oid;
      const next = (store.get(userId) ?? 0) + Number(command.update.$inc.lastSeq.$numberLong);
      store.set(userId, next);
      return { value: { _id: { $oid: userId }, lastSeq: next }, ok: 1 };
    }),
    userEventSeq: {
      findUnique: jest.fn(async (args: { where: { userId: string } }) => {
        const v = store.get(args.where.userId);
        return v === undefined ? null : { lastSeq: BigInt(v) };
      }),
    },
  } as unknown as ConstructorParameters<typeof SequenceService>[0];
}

const [ALICE, BOB, CHLOE, BURST] = ['1', '2', '3', '4'].map((digit) => digit.repeat(24)) as [string, string, string, string];

describe('SequenceService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let svc: SequenceService;

  beforeEach(() => {
    prisma = makePrisma();
    svc = new SequenceService(prisma);
  });

  it('nextSeq starts at 1 for a fresh user and is strictly monotonic', async () => {
    expect(await svc.nextSeq(ALICE)).toBe(1);
    expect(await svc.nextSeq(ALICE)).toBe(2);
    expect(await svc.nextSeq(ALICE)).toBe(3);
  });

  it('nextSeq is independent per user', async () => {
    expect(await svc.nextSeq(ALICE)).toBe(1);
    expect(await svc.nextSeq(BOB)).toBe(1);
    expect(await svc.nextSeq(ALICE)).toBe(2);
    expect(await svc.nextSeq(BOB)).toBe(2);
  });

  it('concurrent nextSeq calls for the same user yield distinct, gapless values', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => svc.nextSeq(BURST)),
    );
    const sorted = [...results].sort((a, b) => a - b);
    expect(sorted).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(new Set(results).size).toBe(20); // no duplicate
  });

  // #26453 — l'`upsert` de Prisma ouvrait une transaction et trois opérations
  // par numéro : 50 demandes simultanées prenaient 745 ms, contre 30 ms ici.
  it('un numéro coûte UNE commande', async () => {
    await svc.nextSeq(ALICE);

    expect(prisma.$runCommandRaw).toHaveBeenCalledTimes(1);
  });

  it.each([[{ $ne: null }], ['pas-un-identifiant'], ['']])('%p n’est pas un compte : aucune commande ne part', async (userId) => {
    await expect(svc.nextSeq(userId as string)).rejects.toThrow('identifiant de compte invalide');
    expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
  });

  it('une réponse sans numéro lève : l’appelant émet alors sans `_seq`', async () => {
    (prisma.$runCommandRaw as unknown as jest.Mock<any>).mockResolvedValue({ value: null, ok: 1 });

    await expect(svc.nextSeq(ALICE)).rejects.toThrow('user_event_seq');
  });

  it('currentSeq returns 0 before any emission and the last value after', async () => {
    expect(await svc.currentSeq(CHLOE)).toBe(0);
    await svc.nextSeq(CHLOE);
    await svc.nextSeq(CHLOE);
    expect(await svc.currentSeq(CHLOE)).toBe(2);
  });
});
