/**
 * Ce que le billet d'un lien de communauté montre dans « Mes communautés »
 * (#19497) : l'effectif ACTIF de chaque communauté de la page, et, pour celles
 * que le lecteur ANIME (admin, modérateur), au plus trois visages — les membres
 * actifs les plus récents.
 *
 * Un visage est `{ id, name, avatar }` : ni présence, ni pseudo distinct, ni
 * rôle, ni coordonnée. La co-appartenance ne révèle jamais la présence
 * (`resolvePresenceVisibility`) ; un visage n'en porte donc aucune, et le
 * `select` ne la charge même pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CommunityRole } from './types';
import { activeMembers } from '../../services/community-activity-reads';

export const MEMBER_PREVIEW_LIMIT = 3;

export type CommunityMemberPreview = {
  readonly id: string;
  readonly name: string;
  readonly avatar: string | null;
};

type FacesDb = Pick<PrismaClient, 'communityMember'>;

const STEWARD_ROLES: ReadonlySet<string> = new Set([CommunityRole.ADMIN, CommunityRole.MODERATOR]);

export const isCommunitySteward = (role: string): boolean => STEWARD_ROLES.has(role);

/** L'effectif actif de chaque communauté nommée, en UNE lecture ; une communauté sans ligne comptée vaut 0. */
export async function activeMemberCountsOf(
  prisma: FacesDb,
  communityIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (communityIds.length === 0) return new Map();
  const groups = await prisma.communityMember.groupBy({
    by: ['communityId'],
    where: { communityId: { in: [...communityIds] }, ...activeMembers },
    _count: { _all: true },
  });
  return new Map(groups.map((group) => [group.communityId, group._count._all] as const));
}

/** Les trois membres actifs les plus récents de chaque communauté nommée, lus sur l'index `[communityId, isActive, joinedAt]`. */
export async function memberPreviewsOf(
  prisma: FacesDb,
  communityIds: readonly string[],
): Promise<ReadonlyMap<string, readonly CommunityMemberPreview[]>> {
  const entries = await Promise.all(
    communityIds.map(async (communityId) => {
      const rows = await prisma.communityMember.findMany({
        where: { communityId, ...activeMembers },
        orderBy: { joinedAt: 'desc' },
        take: MEMBER_PREVIEW_LIMIT,
        select: { user: { select: { id: true, username: true, displayName: true, avatar: true } } },
      });
      const faces = rows.flatMap(({ user }) =>
        user ? [{ id: user.id, name: user.displayName || user.username, avatar: user.avatar ?? null }] : [],
      );
      return [communityId, faces] as const;
    }),
  );
  return new Map(entries);
}
