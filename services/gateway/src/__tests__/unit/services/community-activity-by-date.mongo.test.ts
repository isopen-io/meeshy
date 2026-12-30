/**
 * #21110 — « membre actif » et « communauté ouverte » se lisent sur la DATE, sur un MongoDB RÉEL : une ligne écrite sans
 * la colonne, une date nulle et une date posée ne se distinguent sur aucun double.
 *
 * Les lignes où la colonne et la date se contredisent n'existent pas en base ; elles sont ici pour dire LAQUELLE des
 * deux décide. Une communauté datée est fermée partout, même si sa colonne dit le contraire (#21107).
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import {
  activeMembers, activeMembersMatch, closedCommunities, communitiesByActivity, departedMembers, membersByActivity, openCommunities,
} from '../../../services/community-activity-reads';
import { createMemberRows, readMemberRow, writeMemberEntry } from '../../../services/community-member-entry';
import { activeCommunityIdsOf } from '../../../services/community-memberships';
import { isActiveCommunityMember } from '../../../services/posts/communityVisibility';
import { loadSalonCommunity, planCommunityAdmission } from '../../../services/conversations/communityMembershipSync';
import { planResumedAdmission } from '../../../services/conversations/resumedCommunityAdmission';
import { conversationMentionScope, SALON_COMMUNITY_SELECT } from '../../../services/mentions/mentionableScope';

const LEFT = new Date('2026-12-01T10:00:00Z');
const LATER = new Date('2026-12-02T10:00:00Z');
const ENTRY = { role: 'member', joinedVia: 'self', joinCountry: null } as const;

describeWithMongod('l’activité d’une communauté et de ses membres se lit sur la date (#21110)', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let serial = 0;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('community_activity'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const account = async (): Promise<string> => {
    const username = `compte-${(serial += 1)}`;
    return (await prisma.user.create({
      data: { username, firstName: 'A', lastName: 'B', email: `${username}@example.test`, password: 'x', referralCode: username },
    })).id;
  };
  const community = async (createdBy: string, data: { readonly isPrivate?: boolean; readonly isActive?: boolean; readonly deletedAt?: Date | null } = {}) =>
    (await prisma.community.create({ data: { identifier: `communaute-${(serial += 1)}`, name: 'C', isPrivate: false, createdBy, ...data } })).id;
  const member = async (communityId: string, userId: string, data: { readonly isActive?: boolean; readonly leftAt?: Date | null; readonly role?: string } = {}) =>
    (await prisma.communityMember.create({ data: { communityId, userId, ...data } })).id;

  it('un membre est actif sans date, colonne absente comprise ; daté, il est parti', async () => {
    const people = await Promise.all(Array.from({ length: 5 }, account));
    const [entered, never, returned, left, contradicted] = people as [string, string, string, string, string];
    const id = await community(entered);
    await createMemberRows(prisma, id, [{ userId: entered, role: 'member' }]);
    await member(id, never, { leftAt: null });
    await member(id, returned, { isActive: true, leftAt: null });
    await member(id, left, { isActive: false, leftAt: LEFT });
    await member(id, contradicted, { isActive: true, leftAt: LEFT });

    const whoIs = async (filter: object) =>
      (await prisma.communityMember.findMany({ where: { communityId: id, ...filter }, select: { userId: true } })).map(({ userId }) => userId).sort();
    const active = [entered, never, returned].sort();
    const departed = [left, contradicted].sort();
    expect(await whoIs(activeMembers)).toEqual(active);
    expect(await whoIs(departedMembers)).toEqual(departed);
    expect(await whoIs(membersByActivity(true))).toEqual(active);
    expect(await whoIs(membersByActivity(false))).toEqual(departed);

    const raw = await prisma.communityMember.aggregateRaw({
      pipeline: [{ $match: { communityId: { $oid: id }, ...activeMembersMatch } }, { $project: { _id: 0, userId: { $toString: '$userId' } } }],
    }) as unknown as readonly { readonly userId: string }[];
    expect(raw.map(({ userId }) => userId).sort()).toEqual(active);

    const counted = await prisma.community.findUniqueOrThrow({ where: { id }, select: { _count: { select: { members: { where: activeMembers } } } } });
    expect(counted._count.members).toBe(active.length);
  });

  it('une communauté datée est fermée, même quand sa colonne la dit active (#21107)', async () => {
    const owner = await account();
    const open = await community(owner);
    const reopened = await community(owner, { isActive: true, deletedAt: null });
    const closed = await community(owner, { isActive: false, deletedAt: LEFT });
    const contradicted = await community(owner, { isActive: true, deletedAt: LEFT });
    const mine = { in: [open, reopened, closed, contradicted] };

    const which = async (filter: object) => (await prisma.community.findMany({ where: { id: mine, ...filter }, select: { id: true } })).map(({ id }) => id).sort();
    expect(await which(openCommunities)).toEqual([open, reopened].sort());
    expect(await which(closedCommunities)).toEqual([closed, contradicted].sort());
    expect(await which(communitiesByActivity(true))).toEqual([open, reopened].sort());
    expect(await which(communitiesByActivity(false))).toEqual([closed, contradicted].sort());

    await Promise.all([open, reopened, closed, contradicted].map((id) => member(id, owner)));
    const through = await prisma.communityMember.findMany({ where: { userId: owner, ...activeMembers, community: openCommunities }, select: { communityId: true } });
    expect(through.map(({ communityId }) => communityId).sort()).toEqual([open, reopened].sort());
  });

  it('un départ daté ferme les portes, quelle que soit la colonne', async () => {
    const [owner, left] = [await account(), await account()];
    const id = await community(owner, { isPrivate: true });
    await member(id, left, { isActive: true, leftAt: LEFT });

    expect(await activeCommunityIdsOf(prisma, left)).toEqual([]);
    expect(await isActiveCommunityMember(prisma, left, id)).toBe(false);
  });

  it('entre deux lignes d’une même personne, celle sans date fait foi, et un retour ne s’écrit qu’une fois', async () => {
    const [owner, twice, back] = [await account(), await account(), await account()];
    const id = await community(owner);
    const oldest = await member(id, twice, { isActive: false, leftAt: LEFT });
    const alive = await member(id, twice);
    expect(oldest < alive).toBe(true);
    expect((await readMemberRow(prisma, { communityId: id, userId: twice }))?.id).toBe(alive);

    const pair = { communityId: id, userId: back };
    const gone = await member(id, back, { isActive: true, leftAt: LEFT });
    const first = await writeMemberEntry(prisma, pair, { id: gone }, ENTRY);
    expect(first).toMatchObject({ entered: true, member: { id: gone, isActive: true, leftAt: null } });
    expect(await writeMemberEntry(prisma, pair, { id: gone }, ENTRY)).toMatchObject({ entered: false, member: { id: gone } });
  });

  it('une écriture gardée par la loi atteint la ligne sans colonne, et refuse la ligne datée', async () => {
    const [owner, present, left] = [await account(), await account(), await account()];
    const id = await community(owner);
    await createMemberRows(prisma, id, [{ userId: present, role: 'member' }]);
    const here = await prisma.communityMember.findFirstOrThrow({ where: { communityId: id, userId: present }, select: { id: true } });
    const gone = await member(id, left, { isActive: true, leftAt: LEFT });

    const promote = (rowId: string) => prisma.communityMember.update({
      where: { id: rowId, communityId: id, ...activeMembers, userId: { not: owner } }, data: { role: 'moderator' }, select: { role: true },
    });
    expect(await promote(here.id)).toEqual({ role: 'moderator' });
    await expect(promote(gone)).rejects.toMatchObject({ code: 'P2025' });
  });

  it('ouvrir un salon fait revenir qui est daté parti, et n’écrit rien pour qui est là', async () => {
    const [owner, present, left] = [await account(), await account(), await account()];
    const id = await community(owner);
    await createMemberRows(prisma, id, [{ userId: owner, role: 'admin' }, { userId: present, role: 'member' }]);
    const row = await member(id, left, { isActive: true, leftAt: LEFT });

    const request = { communityId: id, actorId: owner, createdBy: owner, isPrivate: false, actorRole: 'admin', participantIds: [present, left] };
    expect(await planCommunityAdmission(prisma, request)).toEqual({
      kind: 'admitted', creations: [], reactivations: [{ id: row, userId: left, role: 'member', via: 'invited' }],
    });

    const resumed = (openedAt: Date) => planResumedAdmission(prisma, { communityId: id, actorId: owner, participantIds: [present, left], openedAt });
    expect(await resumed(LATER)).toMatchObject({ reactivations: [{ id: row, userId: left }], creations: [] });
    expect(await resumed(new Date(LEFT.getTime() - 1))).toBeNull();
  });

  it('une communauté publique datée garde ses salons et ses mentions à ses membres', async () => {
    const owner = await account();
    const [open, dated] = [await community(owner), await community(owner, { isActive: true, deletedAt: LEFT })];

    expect(await loadSalonCommunity(prisma, { communityId: open, actorId: owner })).toBeNull();
    expect(await loadSalonCommunity(prisma, { communityId: dated, actorId: owner })).toMatchObject({ communityId: dated, createdBy: owner });

    const scopeOf = async (communityId: string) => conversationMentionScope({
      type: 'group', community: await prisma.community.findUnique({ where: { id: communityId }, ...SALON_COMMUNITY_SELECT.community }),
    });
    expect(await scopeOf(dated)).not.toBe(await scopeOf(open));
  });
});
