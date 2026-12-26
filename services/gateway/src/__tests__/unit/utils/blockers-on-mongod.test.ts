/**
 * « Qui a bloqué ces comptes ? » ne lit que les bloqueurs : le reste de la table des comptes n'entre pas (#26459).
 *
 * @jest-environment node
 */
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { findBlockerIds, findBlockersOfAny } from '../../../utils/blocking';
import { createSeparatedRoomsResolver, resetSeparationCacheForTests } from '../../../socketio/separatedRooms';

jest.setTimeout(120_000);

const id = (n: number): string => n.toString(16).padStart(24, '0');
const [AUTHOR, COMMENTER, BLOCKS_BOTH, BLOCKS_AUTHOR, BLOCKED_BY_AUTHOR] = [1, 2, 3, 4, 5].map(id);

describeWithMongod('les séparations par blocage, sur un vrai MongoDB', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  const account = (userId: string, blockedUserIds: readonly string[] = []) => ({
    id: userId, username: `compte-${userId}`, displayName: 'Compte', firstName: 'C', lastName: 'C', email: `${userId}@exemple.test`,
    password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr', blockedUserIds: [...blockedUserIds],
  });

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('blocages'));
    await prisma.user.createMany({ data: [
      account(AUTHOR, [BLOCKED_BY_AUTHOR]),
      account(COMMENTER),
      account(BLOCKS_BOTH, [AUTHOR, COMMENTER]),
      account(BLOCKS_AUTHOR, [AUTHOR, id(99)]),
      account(BLOCKED_BY_AUTHOR),
      ...Array.from({ length: 300 }, (_, n) => account(id(1_000 + n))),
    ] as never });
    await prisma.$runCommandRaw({ createIndexes: 'User', indexes: [{ key: { blockedUserIds: 1 }, name: 'User_blockedUserIds_idx' }] });
  });
  beforeEach(resetSeparationCacheForTests);
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('nomme chaque bloqueur avec sa liste, et la version à un sujet rend les mêmes', async () => {
    const rows = await findBlockersOfAny(prisma, [AUTHOR, COMMENTER]);

    expect(new Map(rows.map((row) => [row.id, row.blockedUserIds]))).toEqual(new Map([
      [BLOCKS_BOTH, [AUTHOR, COMMENTER]],
      [BLOCKS_AUTHOR, [AUTHOR, id(99)]],
    ]));
    expect((await findBlockerIds(prisma, AUTHOR)).sort()).toEqual([BLOCKS_BOTH, BLOCKS_AUTHOR].sort());
    expect(await findBlockersOfAny(prisma, [])).toEqual([]);
  });

  it('une diffusion sépare les bons lecteurs en lisant les seuls comptes concernés', async () => {
    const separation = createSeparatedRoomsResolver({ prisma });
    let pairs: Awaited<ReturnType<typeof separation.pairsAround>> = null;

    const { User } = await examinedBy(prisma, async () => { pairs = await separation.pairsAround([AUTHOR, COMMENTER]); });

    expect(pairs).toEqual(new Map([
      [BLOCKS_BOTH, [AUTHOR, COMMENTER]],
      [BLOCKS_AUTHOR, [AUTHOR]],
      [BLOCKED_BY_AUTHOR, [AUTHOR]],
    ]));
    expect(User).toBe(4);
  });
});
