import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { activeMembers, openCommunities } from '../community-activity-reads';
import { planCommunityAdmission, type CommunityAdmission } from './communityMembershipSync';

type Admitted = Extract<CommunityAdmission, { kind: 'admitted' }>;

export type SalonOpening = {
  readonly communityId: string;
  readonly actorId: string;
  /** Ceux que le geste d'origine nommait et qui sont encore dans le salon. */
  readonly participantIds: readonly string[];
  readonly openedAt: Date;
};

/**
 * CE QUI RESTE À FAIRE ENTRER quand on rejoue la création d'un salon (#8682).
 *
 * La conversation s'écrit avant l'entrée de ses participants dans la communauté : si l'entrée échoue, le rejeu rendrait
 * 201 à des gens qui n'y sont pas. On replanifie donc sous la loi d'aujourd'hui (`planCommunityAdmission`), et sans
 * ramener personne : un départ ou un retrait POSTÉRIEUR au salon, ou sans date, dit que l'entrée a eu lieu et qu'on en
 * est sorti. `null` : rien à écrire, ou plus le droit de le faire.
 */
export async function planResumedAdmission(prisma: PrismaClient, opening: SalonOpening): Promise<Admitted | null> {
  const { communityId, actorId, openedAt } = opening;
  const userIds = [actorId, ...opening.participantIds];
  const [community, rows] = await Promise.all([
    prisma.community.findFirst({
      where: { id: communityId, ...openCommunities },
      select: { createdBy: true, isPrivate: true, members: { where: { userId: actorId, ...activeMembers }, select: { role: true }, take: 1 } },
    }),
    prisma.communityMember.findMany({ where: { communityId, userId: { in: userIds } }, select: { userId: true, isActive: true, leftAt: true } }),
  ]);
  if (!community) return null;
  const actorRole = community.members[0]?.role ?? null;
  if (actorRole === null && community.createdBy !== actorId) return null;

  const settled = new Set(rows.filter((row) => row.isActive || !row.leftAt || row.leftAt >= openedAt).map((row) => row.userId));
  const participantIds = opening.participantIds.filter((userId) => !settled.has(userId));
  const plan = await planCommunityAdmission(prisma, {
    communityId,
    actorId,
    createdBy: community.createdBy,
    isPrivate: community.isPrivate,
    actorRole,
    participantIds,
    ...(settled.has(actorId) ? { admitActor: false } : {}),
  });
  if (plan.kind === 'refused') return null;
  return plan.creations.length + plan.reactivations.length > 0 ? plan : null;
}
