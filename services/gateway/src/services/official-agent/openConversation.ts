import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { createDirectConversation, type CreateDirectConversationDeps } from '../conversations/createDirectConversation';
import type { DirectPair } from '../conversations/directPair';
import { announceConversationNew } from '../conversations/obsoleteCapability';

export type OpenAgentConversationDeps = CreateDirectConversationDeps & {
  readonly prisma: PrismaClient;
  readonly io: ServerEmitIO | null | undefined;
};

/**
 * Le tête-à-tête avec l'agent naît à l'activation (#24284) et paraît tout de suite dans la liste de
 * TOUS les appareils de la personne. Une annonce perdue ne coûte rien : la synchronisation la rattrape.
 */
export async function openAgentConversation(deps: OpenAgentConversationDeps, pair: DirectPair): Promise<{ readonly id: string }> {
  const conversation = await createDirectConversation(deps, pair);
  if (deps.io) {
    const onError = (error: unknown): void => deps.report('agent conversation not announced', error);
    announceConversationNew(deps.prisma, {
      io: deps.io,
      recipientIds: [pair.userId],
      payload: {
        conversationId: conversation.id, conversationType: conversation.type, title: null, creatorId: pair.userId,
        participantIds: [pair.userId, pair.peerId], createdAt: new Date().toISOString(),
      },
      onError,
    }).catch(onError);
  }
  return conversation;
}
