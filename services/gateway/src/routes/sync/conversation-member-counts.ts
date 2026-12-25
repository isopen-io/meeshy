import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  MEMBER_COUNT_DISPLAY_CAP,
  canViewExactMemberCount,
  presentMemberCount,
  type PresentedMemberCount,
} from '@meeshy/shared/utils/member-visibility';
import { conversationActiveMemberCountSelect } from '../conversations/utils/active-member-count';
import { idParts } from '../../services/conversations/memberConversations';

/**
 * L'effectif de ces conversations tel que CE compte a le droit de le lire : la
 * réponse de `GET /conversations`, plafond compris. Jamais la colonne
 * `Conversation.memberCount`, que personne n'écrit (`active-member-count.ts`).
 *
 * Le rôle plateforme ne se lit que si un effectif dépasse le plafond et que le
 * rang tenu dans la conversation ne suffit pas à le lever.
 */
export async function memberCountsServedTo(
  prisma: Pick<PrismaClient, 'participant' | 'user'>,
  viewer: { readonly userId: string; readonly conversationRoles: ReadonlyMap<string, string | null> },
  conversationIds: readonly string[],
): Promise<(conversationId: string) => PresentedMemberCount> {
  const parts = await Promise.all(idParts(conversationIds).map((ids) => prisma.participant.groupBy({
    by: ['conversationId'],
    where: { conversationId: { in: ids }, ...conversationActiveMemberCountSelect.participants.where },
    _count: { _all: true },
  })));
  const counts = new Map(parts.flat().map((row) => [row.conversationId, row._count._all]));

  const seesExact = (conversationId: string, platformRole: string | null): boolean =>
    canViewExactMemberCount({ platformRole, conversationRole: viewer.conversationRoles.get(conversationId) ?? null });
  const capped = [...counts].some(([conversationId, count]) => count > MEMBER_COUNT_DISPLAY_CAP && !seesExact(conversationId, null));
  const account = capped ? await prisma.user.findUnique({ where: { id: viewer.userId }, select: { role: true } }) : null;

  return (conversationId) => presentMemberCount(counts.get(conversationId) ?? 0, {
    viewerSeesExactCount: seesExact(conversationId, account?.role ?? null),
  });
}
