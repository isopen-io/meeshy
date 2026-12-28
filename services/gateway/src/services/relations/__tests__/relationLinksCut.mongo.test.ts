/**
 * #26659 — « Mes cercles » au-delà de sa coupe, sur un MongoDB RÉEL : l'ordre de lecture, la borne de chaque cran et le
 * filtre des deux accords appartiennent à la base, et aucun double ne prouve ce qu'elle garde quand elle coupe.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { listRelationLinks, MAX_RELATION_LINKS } from '../relationLinks';

const DAY = 86_400_000;
const NOW = new Date('2026-12-28T12:00:00.000Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);

describeWithMongod('listRelationLinks au-delà de la coupe', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let accounts = 0;

  const people = async (count: number, state: { readonly isActive?: boolean } = {}): Promise<readonly string[]> => {
    const ids = Array.from({ length: count }, () => String((accounts += 1)).padStart(24, '0'));
    await prisma.user.createMany({
      data: ids.map((id) => ({ id, username: `u${id}`, firstName: 'A', lastName: 'B', email: `${id}@example.test`, password: 'x', referralCode: id, ...state })),
    });
    return ids;
  };

  type Grants = { readonly mine: RelationLevel; readonly theirs: RelationLevel };
  const both = (level: RelationLevel): Grants => ({ mine: level, theirs: level });

  const link = async (viewer: string, others: readonly string[], grants: Grants, touched: Date): Promise<void> => {
    await prisma.userRelation.createMany({
      data: others.map((other) => ({
        userLowId: viewer < other ? viewer : other,
        userHighId: viewer < other ? other : viewer,
        grantedByLow: viewer < other ? grants.mine : grants.theirs,
        grantedByHigh: viewer < other ? grants.theirs : grants.mine,
        origin: 'request',
        levelSince: touched,
        transitions: [viewer, other].map((actorId) => ({ actorId, from: 'PUBLIC', to: actorId === viewer ? grants.mine : grants.theirs, at: touched, cause: 'explicit' })),
        updatedAt: touched,
      })),
    });
  };

  const befriend = async (viewer: string, others: readonly string[], at: Date): Promise<void> => {
    await prisma.friendRequest.createMany({
      data: others.map((other) => ({ senderId: other, receiverId: viewer, status: 'accepted', respondedAt: at, createdAt: at, updatedAt: at })),
    });
  };

  const levels = (links: Awaited<ReturnType<typeof listRelationLinks>>) =>
    links.reduce<Record<string, number>>((count, { effectiveLevel }) => ({ ...count, [effectiveLevel]: (count[effectiveLevel] ?? 0) + 1 }), {});

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('relation_links_cut'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  it('un Sang et un Proche anciens passent devant six cents Connaissances et six cents liens quittés, des deux côtés de la paire', async () => {
    const [quitBefore, before] = [await people(300), await people(300)];
    const [low] = await people(1);
    const [viewer] = await people(1);
    const [high] = await people(1);
    const [after, quitAfter] = [await people(300), await people(300)];
    await link(viewer, [...before, ...after], both('ACQUAINTANCE'), daysAgo(1));
    await link(viewer, [...quitBefore, ...quitAfter], both('PUBLIC'), daysAgo(0));
    await link(viewer, [low], both('BLOOD'), daysAgo(200));
    await link(viewer, [high], both('CLOSE'), daysAgo(200));

    const links = await listRelationLinks(prisma, { viewerId: viewer, now: NOW });

    expect(links.slice(0, 2).map(({ userId, effectiveLevel, since }) => [userId, effectiveLevel, since])).toEqual([
      [low, 'BLOOD', daysAgo(200).toISOString()],
      [high, 'CLOSE', daysAgo(200).toISOString()],
    ]);
    expect(levels(links)).toEqual({ BLOOD: 1, CLOSE: 1, ACQUAINTANCE: MAX_RELATION_LINKS - 2 });
  }, 60_000);

  it('six cents Amis aux demandes acceptées : la coupe retient les plus proches des DEUX accords, chacun avec la date de son lien', async () => {
    const [viewer] = await people(1);
    const friends = await people(600);
    const [close, halfway, noLinkYet] = await people(3);
    await befriend(viewer, [...friends, close, halfway], daysAgo(30));
    await link(viewer, friends, both('FRIEND'), daysAgo(1));
    await link(viewer, [halfway], { mine: 'BLOOD', theirs: 'FRIEND' }, daysAgo(200));
    await link(viewer, [close], { mine: 'BLOOD', theirs: 'CLOSE' }, daysAgo(200));
    await befriend(viewer, [noLinkYet], daysAgo(0));

    const links = await listRelationLinks(prisma, { viewerId: viewer, now: NOW });

    expect(links[0]).toMatchObject({ userId: close, effectiveLevel: 'CLOSE', grantedByMe: 'BLOOD', since: daysAgo(200).toISOString() });
    expect(links.map(({ userId }) => userId)).not.toContain(halfway);
    expect(links.filter(({ since }) => since === null).map(({ userId }) => userId)).toEqual([noLinkYet]);
    expect(new Set(links.map(({ userId }) => userId)).size).toBe(MAX_RELATION_LINKS + 1);
  }, 60_000);
});
