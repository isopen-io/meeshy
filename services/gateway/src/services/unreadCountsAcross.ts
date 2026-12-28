import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { measureUnreadCounts, type UnreadFloor } from './unreadCountsCore';

/**
 * Le non-lu d'UN lecteur dans PLUSIEURS conversations, une par ligne (#26453).
 *
 * Le calcul unitaire (`measureUnreadCounts`) lisait une fenêtre de messages PAR conversation, toutes ensemble : cent
 * vingt lectures pour un badge. La base compte ici par lot. La loi n'est pas récrite : ce qu'une borne ne sait pas
 * dire repasse par le calcul unitaire.
 */
export type ConversationFloor = { readonly conversationId: string; readonly floor: UnreadFloor };
export type ConversationVerdict = { readonly conversationId: string; readonly count: number; readonly complete: boolean };

const CONVERSATIONS_PER_AGGREGATE = 200;

type UnreadRow = { readonly _id: { readonly $oid: string }; readonly unread: number; readonly notices: number };

/** Un plancher absent ou des messages masqués un à un ne s'écrivent pas en borne. */
const countsByBound = ({ floor }: ConversationFloor): boolean => floor.floorMs !== null && floor.hiddenMessageIds === null;

const aboveFloor = ({ conversationId, floor }: ConversationFloor) => ({
  conversationId: { $oid: conversationId },
  // Ce que Prisma traduit de `deletedAt: null` : un champ absent n'y répond pas.
  deletedAt: { $eq: null, $exists: true },
  createdAt: { $gt: { $date: new Date(floor.floorMs as number).toISOString() } },
  senderId: { $ne: { $oid: floor.id } },
});

/** `isCaptureNoticeCandidate`, côté base : un avis de capture ne compte pas pour tout le monde, il se classe. */
const IS_CAPTURE_NOTICE = {
  $and: [
    { $eq: ['$messageSource', 'system'] },
    { $eq: ['$messageType', 'system'] },
    { $gt: ['$expiresAt', null] },
  ],
};

async function measureAlone(prisma: PrismaClient, { conversationId, floor }: ConversationFloor): Promise<ConversationVerdict> {
  const measured = await measureUnreadCounts(prisma, conversationId, [floor]);
  return { conversationId, count: measured.counts.get(floor.id) ?? 0, complete: measured.complete };
}

async function measureBatch(prisma: PrismaClient, batch: readonly ConversationFloor[]): Promise<readonly ConversationVerdict[]> {
  try {
    const rows = (await prisma.message.aggregateRaw({
      pipeline: [
        { $match: { $or: batch.map(aboveFloor) } },
        { $group: { _id: '$conversationId', unread: { $sum: 1 }, notices: { $sum: { $cond: [IS_CAPTURE_NOTICE, 1, 0] } } } },
      ],
    })) as unknown as readonly UnreadRow[];
    const byConversation = new Map(rows.map((row) => [row._id.$oid, row]));
    return await Promise.all(
      batch.map((item) => {
        const row = byConversation.get(item.conversationId);
        if (row && row.notices > 0) return measureAlone(prisma, item);
        return { conversationId: item.conversationId, count: row?.unread ?? 0, complete: true };
      })
    );
  } catch (error) {
    logger.error('[unreadCountsAcross] Error computing unread counts', error);
    return batch.map(({ conversationId }) => ({ conversationId, count: 0, complete: false }));
  }
}

export async function measureUnreadCountsAcross(
  prisma: PrismaClient,
  items: readonly ConversationFloor[]
): Promise<readonly ConversationVerdict[]> {
  const bounded = items.filter(countsByBound);
  const batches = Array.from({ length: Math.ceil(bounded.length / CONVERSATIONS_PER_AGGREGATE) }, (_, rank) =>
    bounded.slice(rank * CONVERSATIONS_PER_AGGREGATE, (rank + 1) * CONVERSATIONS_PER_AGGREGATE));
  const verdicts = await Promise.all([
    ...batches.map((batch) => measureBatch(prisma, batch)),
    ...items.filter((item) => !countsByBound(item)).map(async (item) => [await measureAlone(prisma, item)]),
  ]);
  return verdicts.flat();
}
