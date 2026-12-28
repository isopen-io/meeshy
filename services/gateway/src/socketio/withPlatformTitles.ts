import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MEMBER_COUNT_DISPLAY_CAP } from '@meeshy/shared/utils/member-visibility';
import { PRIVILEGED_PLATFORM_ROLES } from '@meeshy/shared/utils/platform-privilege';
import type { MemberCountAudienceTarget } from './emitConversationMemberCount';

type Member = Omit<MemberCountAudienceTarget, 'user'>;
type PlatformTeam = ReadonlyMap<string, { readonly role: string }>;

/** Les comptes que la plateforme privilégie : une liste courte, lue par l'index du rôle. */
export async function readPlatformTeam(prisma: Pick<PrismaClient, 'user'>): Promise<PlatformTeam> {
  const team = await prisma.user.findMany({
    where: { role: { in: [...PRIVILEGED_PLATFORM_ROLES] } },
    select: { id: true, role: true },
  });
  return new Map(team.map(({ id, role }) => [id, { role }]));
}

export const withTitlesOf = (team: PlatformTeam, members: readonly Member[]): readonly MemberCountAudienceTarget[] =>
  members.map((member) => ({ ...member, user: team.get(member.userId ?? '') ?? null }));

/**
 * TOUS les membres d'un éventail d'effectif, avec le rôle de PLATEFORME de ceux qu'il privilégie.
 *
 * Demandé par la relation `user`, ce rôle fait chercher chaque compte par une suite d'égalités,
 * et le coût croît comme le carré de la liste (#26473). Or il ne décide que d'une chose, qui lit
 * l'effectif ENTIER (`canViewExactMemberCount`) : la liste de l'équipe y suffit. Sous le plafond
 * d'affichage, l'arrivant compté, tout le monde lit le même nombre : il n'y a rien à demander.
 */
export async function withPlatformTitles(
  prisma: Pick<PrismaClient, 'user'>,
  members: readonly Member[],
): Promise<readonly MemberCountAudienceTarget[]> {
  return members.length < MEMBER_COUNT_DISPLAY_CAP ? members : withTitlesOf(await readPlatformTeam(prisma), members);
}
