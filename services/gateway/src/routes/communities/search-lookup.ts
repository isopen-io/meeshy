/**
 * Les lectures bornées de `GET /communities/search` : les communautés d'un membre qui porte ce nom, puis,
 * pour la seule page servie, les premiers membres et les effectifs actifs.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { activeMemberCountsOf } from './mine-faces';
import { activeMembers, servedMember } from '../../services/community-activity-reads';

type SearchDb = Pick<PrismaClient, 'user' | 'communityMember' | 'conversation'>;

/** Au-delà, une liste d'identifiants dans un filtre MongoDB coûte plus cher que la lecture qu'elle évite. */
export const MEMBER_MATCH_LIMIT = 500;
const PREVIEWED_MEMBERS = 5;

export const textContains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/**
 * Les communautés dont un membre ACTIF, au compte actif, porte `q` dans son nom. Au plus 500 comptes et 500
 * communautés sont retenus : une recherche d'une ou deux lettres garde ses résultats par nom de communauté,
 * et peut perdre ceux qu'elle ne devait qu'à un membre.
 */
export async function communityIdsByMemberName(prisma: SearchDb, q: string): Promise<string[]> {
  const contains = textContains(q);
  const accounts = await prisma.user.findMany({
    where: { isActive: true, OR: [{ username: contains }, { displayName: contains }, { firstName: contains }, { lastName: contains }] },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: MEMBER_MATCH_LIMIT,
  });
  if (accounts.length === 0) return [];
  const communities = await prisma.communityMember.groupBy({
    by: ['communityId'],
    where: { userId: { in: accounts.map((account) => account.id) }, ...activeMembers },
    orderBy: { communityId: 'desc' },
    take: MEMBER_MATCH_LIMIT,
  });
  return communities.map((row) => row.communityId);
}

/** Les cinq plus anciens membres actifs de chaque communauté de la page, avec leur profil public. */
async function firstMembersOf(prisma: SearchDb, communityIds: readonly string[]) {
  const previews = await Promise.all(
    communityIds.map((communityId) =>
      prisma.communityMember.findMany({
        where: { communityId, ...activeMembers },
        orderBy: { joinedAt: 'asc' },
        take: PREVIEWED_MEMBERS,
        // Un `select` EXPLICITE (#19429) : la porte d'entrée et le pays d'arrivée d'un membre ne partent
        // qu'à ceux qui animent la communauté, jamais à qui la cherche.
        select: { id: true, communityId: true, userId: true, role: true, joinedAt: true, leftAt: true },
      }),
    ),
  );
  const userIds = [...new Set(previews.flat().map((member) => member.userId))];
  const profiles = userIds.length === 0 ? [] : await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, username: true, displayName: true, avatar: true, isOnline: true },
    take: userIds.length,
  });
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  return new Map(
    communityIds.map((communityId, rank) => [communityId, previews[rank].map((member) => ({ ...servedMember(member), user: byId.get(member.userId) ?? null }))] as const),
  );
}

async function activeConversationCountsOf(prisma: SearchDb, communityIds: readonly string[]): Promise<ReadonlyMap<string | null, number>> {
  const groups = await prisma.conversation.groupBy({
    by: ['communityId'],
    where: { communityId: { in: [...communityIds] }, isActive: true },
    _count: { _all: true },
  });
  return new Map(groups.map((group) => [group.communityId, group._count._all] as const));
}

/** Ce que chaque communauté de la page montre d'elle, au plus cinq membres et deux effectifs. */
export async function withPageFacts<T extends { readonly id: string }>(prisma: SearchDb, page: readonly T[]) {
  if (page.length === 0) return [];
  const ids = page.map((community) => community.id);
  const [members, memberCounts, conversationCounts] = await Promise.all([
    firstMembersOf(prisma, ids),
    activeMemberCountsOf(prisma, ids),
    activeConversationCountsOf(prisma, ids),
  ]);
  return page.map((community) => ({
    ...community,
    members: members.get(community.id) ?? [],
    memberCount: memberCounts.get(community.id) ?? 0,
    conversationCount: conversationCounts.get(community.id) ?? 0,
  }));
}
