import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { activeMembers } from './community-activity-reads';

/**
 * Les communautés où ce compte est membre actif, lues par un index commençant par `userId`. Une liste « où je suis » part
 * d'ici : filtrer `Community` par `members: { some }` joint les adhésions de toute la plateforme (#26473).
 */
export async function activeCommunityIdsOf(
  prisma: { readonly communityMember: Pick<PrismaClient['communityMember'], 'findMany'> },
  userId: string,
): Promise<string[]> {
  const rows = await prisma.communityMember.findMany({ where: { userId, ...activeMembers }, select: { communityId: true } });
  return [...new Set(rows.map((row) => row.communityId))];
}
