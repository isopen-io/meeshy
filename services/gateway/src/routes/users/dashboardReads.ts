/**
 * Ce que le tableau de bord d'une personne lit de ses conversations et de ses communautés, depuis SES participations et
 * SES adhésions. Un filtre de relation (`some`) ou un `take` imbriqué ferait parcourir celles de tout le monde.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { openCommunities } from '../../services/community-activity-reads';
import { activeCommunityIdsOf } from '../../services/community-memberships';
import { conversationIdsWith, idAmong } from '../../services/conversations/memberConversations';
import { idParts } from '../../utils/read-by-ids';
import { COMMUNITY_ACTIVE_COUNTS } from '../communities/serialization';
import { CONVERSATION_LAST_MESSAGE_PREVIEW_QUERY as PREVIEW } from '../conversations/core-selects';
import { loadRowRelations } from '../conversations/utils/list-rows';

const SHOWN = 5;
const MEMBER_SELECT = { id: true, user: { select: { id: true, username: true, displayName: true, avatar: true } } } as const;

/** Combien de ces conversations ont reçu un message depuis cette date. */
async function countActiveSince(prisma: PrismaClient, conversationIds: readonly string[], since: Date): Promise<number> {
  const parts = await Promise.all(idParts(conversationIds).map((ids) => prisma.message.groupBy({
    by: ['conversationId'],
    where: { conversationId: { in: ids }, createdAt: { gte: since }, deletedAt: null },
  })));
  return parts.flat().length;
}

async function recentConversationsAmong(prisma: PrismaClient, conversationIds: readonly string[]) {
  const rows = await prisma.conversation.findMany({
    where: { id: idAmong(conversationIds) },
    select: { id: true, identifier: true, title: true, type: true, avatar: true, updatedAt: true },
    orderBy: { updatedAt: 'desc' },
    take: SHOWN,
  });
  const relationsOf = await loadRowRelations({
    prisma,
    conversationIds: rows.map((row) => row.id),
    seesExactCount: () => false,
    preview: {
      where: PREVIEW.where,
      orderBy: PREVIEW.orderBy,
      read: (ids) => prisma.message.findMany({ where: { id: { in: ids }, AND: [PREVIEW.where] }, take: ids.length, select: PREVIEW.select }),
    },
    members: {
      where: PARTICIPATION_VIVANTE,
      take: SHOWN,
      read: (ids) => prisma.participant.findMany({ where: { id: { in: ids }, ...PARTICIPATION_VIVANTE }, take: ids.length, select: MEMBER_SELECT }),
    },
  });
  return rows.map((row) => {
    const { messages, participants } = relationsOf(row.id);
    return { ...row, messages, participants };
  });
}

export async function readDashboardConversations(prisma: PrismaClient, userId: string, activeSince: Date) {
  const own = await conversationIdsWith(prisma, { userId, isActive: true });
  const [activeConversations, recentConversations] = await Promise.all([
    countActiveSince(prisma, own, activeSince),
    recentConversationsAmong(prisma, own),
  ]);
  return { totalConversations: own.length, activeConversations, recentConversations };
}

export async function readDashboardCommunities(prisma: PrismaClient, userId: string) {
  const own = await activeCommunityIdsOf(prisma, userId);
  const where = { id: idAmong(own), ...openCommunities };
  const [totalCommunities, recentCommunities] = await Promise.all([
    prisma.community.count({ where }),
    prisma.community.findMany({
      where,
      select: { id: true, name: true, description: true, isPrivate: true, _count: { select: { members: COMMUNITY_ACTIVE_COUNTS.members } } },
      orderBy: { updatedAt: 'desc' },
      take: SHOWN,
    }),
  ]);
  return { totalCommunities, recentCommunities };
}
