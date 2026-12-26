import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { logger } from '../utils/logger';
import type { NotificationService } from '../services/notifications/NotificationService';
import { agentMaySignAs } from './agent-author-guard';
import { broadcastReactionMutation, type ReactionMutationManager } from './broadcastReactionMutation';
import { reactionUpdateEventBestEffort } from './reactionUpdateEventBestEffort.js';

/**
 * Pont entre une réaction de l'agent (ZMQ `agent:reaction`) et le pipeline des réactions.
 * Extrait de `MeeshySocketIOManager` (#24282), jumeau d'`agent-response-bridge.ts` : même
 * garde d'auteur, et le manager ne porte plus que le câblage.
 */
export type AgentReactionPayload = {
  type: 'agent:reaction';
  conversationId: string;
  asUserId: string;
  targetMessageId: string;
  emoji: string;
};

export type AgentReactionBridgeDeps = {
  readonly prisma: PrismaClient;
  readonly manager: ReactionMutationManager;
  readonly notificationService: Pick<NotificationService, 'createReactionNotification'>;
  officialAgentId(): Promise<string | null>;
};

async function notifyMessageAuthor(
  deps: AgentReactionBridgeDeps,
  reaction: AgentReactionPayload,
  message: { readonly conversationId: string; readonly senderId: string | null },
): Promise<void> {
  if (!message.senderId) return;
  const author = await deps.prisma.participant.findUnique({ where: { id: message.senderId }, select: { userId: true } });
  if (!author?.userId || author.userId === reaction.asUserId) return;
  deps.notificationService
    .createReactionNotification({
      messageAuthorId: author.userId,
      reactorUserId: reaction.asUserId,
      messageId: reaction.targetMessageId,
      conversationId: message.conversationId,
      reactionEmoji: reaction.emoji,
    })
    .catch((error) => {
      logger.error('[Agent] Reaction notification error:', error);
    });
}

export async function handleAgentReaction(deps: AgentReactionBridgeDeps, reaction: AgentReactionPayload): Promise<void> {
  const { conversationId, asUserId, targetMessageId, emoji } = reaction;
  try {
    if (!(await agentMaySignAs({ officialAgentId: () => deps.officialAgentId(), asUserId, kind: 'reaction', conversationId }))) return;

    const participant = await deps.prisma.participant.findFirst({
      where: { userId: asUserId, conversationId, ...PARTICIPATION_VIVANTE },
      select: { id: true },
    });
    if (!participant) {
      logger.warn(`[Agent] No active participant for userId=${asUserId} in conv=${conversationId}`);
      return;
    }

    const { ReactionService } = await import('../services/ReactionService.js');
    const reactionService = new ReactionService(deps.prisma);
    const result = await reactionService.addReaction({ messageId: targetMessageId, emoji, participantId: participant.id });
    if (!result) {
      logger.warn(`[Agent] Reaction failed — conv=${conversationId} msg=${targetMessageId}`);
      return;
    }
    // Rejeu idempotent : l'agent portait déjà cet emoji, rien à diffuser ni à annoncer.
    if (result.unchanged) {
      logger.info(`[Agent] Reaction unchanged (already present) — conv=${conversationId} msg=${targetMessageId}`);
      return;
    }

    // #21086 — une agrégation illisible OMET son champ au lieu d'emporter les trois audiences.
    const updateEvent = await reactionUpdateEventBestEffort({
      reactions: reactionService,
      messageId: targetMessageId,
      emoji,
      action: 'add',
      participantId: participant.id,
      conversationId,
      userId: asUserId,
      onError: (error) => logger.warn('[AGENT] reaction aggregation read failed', { conversationId, error }),
    });

    const message = await deps.prisma.message.findUnique({
      where: { id: targetMessageId },
      select: { conversationId: true, senderId: true },
    });
    if (message) {
      // Une réaction d'agent est une réaction comme une autre : ses TROIS audiences (room,
      // file hors ligne, liste — #7545) passent par la source unique des transports REST.
      await broadcastReactionMutation({
        manager: deps.manager,
        conversationId: message.conversationId,
        actorParticipantId: participant.id,
        eventType: 'reaction-added',
        messageId: targetMessageId,
        emoji,
        payload: updateEvent,
        prisma: deps.prisma,
        updatedByUserId: asUserId,
        onError: (error) => logger.warn('[AGENT] reaction broadcast failed', { conversationId: message.conversationId, error }),
      });
      await notifyMessageAuthor(deps, reaction, message);
    }

    logger.info(`[Agent] Reaction sent — conv=${conversationId} emoji=${emoji} msg=${targetMessageId}`);
  } catch (error) {
    logger.error('[Agent] handleAgentReaction error:', error);
  }
}
