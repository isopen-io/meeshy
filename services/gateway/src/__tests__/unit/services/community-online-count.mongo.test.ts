/**
 * #26473 — « N en ligne » lu en langage Mongo, sur un MongoDB RÉEL : la forme des dates, le champ absent et le champ nul
 * ne se prouvent sur aucun double.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { countOnlineMembers, ONLINE_COUNT_ANONYMITY_FLOOR } from '../../../services/community-online-count';

const NOW = new Date('2026-12-25T12:00:00Z');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1_000);

/** Chaque compte, et s'il compte comme « en ligne ». */
const ACCOUNTS = [
  { username: 'connectee', isOnline: true, lastActiveAt: ago(1), counts: true },
  { username: 'active-a-l-instant', isOnline: false, lastActiveAt: ago(50), counts: true },
  { username: 'deconnectee-explicitement-vivante', isOnline: true, lastActiveAt: ago(1), deletedAt: null, deactivatedAt: null, counts: true },
  { username: 'absente', isOnline: false, lastActiveAt: ago(120), counts: false },
  { username: 'drapeau-reste-leve', isOnline: true, lastActiveAt: ago(600), counts: false },
  { username: 'partie', isOnline: false, lastActiveAt: ago(86_400), counts: false },
  { username: 'inactive', isOnline: true, lastActiveAt: ago(1), isActive: false, counts: false },
  { username: 'supprimee', isOnline: true, lastActiveAt: ago(1), deletedAt: NOW, counts: false },
  { username: 'desactivee', isOnline: true, lastActiveAt: ago(1), deactivatedAt: NOW, counts: false },
] as const;

describeWithMongod('countOnlineMembers', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('community_online'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const account = async (data: { readonly username: string; readonly isOnline: boolean; readonly lastActiveAt: Date }) =>
    (await prisma.user.create({
      data: { firstName: 'A', lastName: 'B', email: `${data.username}@example.test`, password: 'x', referralCode: data.username, ...data },
    })).id;

  const community = async (identifier: string, memberIds: readonly string[]) => {
    const { id } = await prisma.community.create({ data: { identifier, name: identifier, createdBy: memberIds[0]! } });
    await prisma.communityMember.createMany({ data: memberIds.map((userId) => ({ communityId: id, userId, isActive: true })) });
    return id;
  };

  const count = (communityId: string, viewerId: string) =>
    countOnlineMembers({
      prisma, communityId, viewerId, now: NOW,
      privacy: { getPreferencesForUsers: async (ids) => new Map(ids.map(({ id }) => [id, { showOnlineStatus: true }])) as never },
    });

  it('compte exactement les comptes vivants en ligne, et rien sous le plancher', async () => {
    const quiet = await Promise.all(Array.from({ length: ONLINE_COUNT_ANONYMITY_FLOOR }, (_, i) =>
      account({ username: `calme-${i}`, isOnline: false, lastActiveAt: ago(86_400) })));
    const people = await Promise.all(ACCOUNTS.map(({ counts: _counts, ...data }) => account(data)));
    const viewer = await account({ username: 'lectrice', isOnline: true, lastActiveAt: NOW });

    const expected = ACCOUNTS.filter(({ counts }) => counts).length;
    expect(await count(await community('grande', [viewer, ...quiet, ...people]), viewer)).toBe(expected);
    // Six comptes vivants de la liste et trois calmes : neuf, un de moins que le plancher.
    expect(await count(await community('petite', [viewer, ...quiet.slice(0, 3), ...people]), viewer)).toBeNull();
  });
});
