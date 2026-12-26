import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { conversationMessageStatsService } from '../ConversationMessageStatsService';
import {
  repairOrphanedSenders,
  type RepairOrphanedMessageSendersOptions,
  type RepairOrphanedMessageSendersResult,
} from './orphanedSenderRepair';

export {
  nullSenderTombstoneId,
  TOMBSTONE_SESSION_MARKER_PREFIX,
  tombstoneSessionMarker,
  type RepairOrphanedMessageSendersOptions,
  type RepairOrphanedMessageSendersResult,
} from './orphanedSenderRepair';

/** La réparation des expéditeurs disparus, compteurs de la conversation compris. */
export const repairOrphanedMessageSenders = (
  prisma: PrismaClient,
  options: RepairOrphanedMessageSendersOptions = {}
): Promise<RepairOrphanedMessageSendersResult> =>
  repairOrphanedSenders(prisma, options, (client, conversationId) =>
    conversationMessageStatsService.recomputeIfTracked(client, conversationId)
  );
