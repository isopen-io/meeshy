/**
 * CE QUE L'ASSISTANT A RANGÉ D'UNE CONVERSATION (#26374) : qui peut encore le lire,
 * et quand cela s'efface.
 *
 * Un résumé raconte les messages. Gardé, il leur survivrait : un membre arrivé
 * après leur échéance y lirait ce que plus personne ne reçoit. Une conversation à
 * durée de vie n'en a donc pas, et l'assistant n'en range aucun
 * (`services/agent/src/scheduler/scan-analysis.ts`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CONVERSATION_LIFETIME_SELECT, conversationMayKeepAnalysis } from '@meeshy/shared/utils/conversation-analysis';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { getCacheStore } from '../CacheStore';

const logger = enhancedLogger.child({ module: 'ConversationAnalysis' });

/** Le verrou de lecture : il tient même quand un effacement a échoué, ou qu'un passage de l'assistant courait encore. */
export async function storedAnalysisIsReadable(prisma: Pick<PrismaClient, 'conversation'>, conversationId: string): Promise<boolean> {
  return conversationMayKeepAnalysis(
    await prisma.conversation.findUnique({ where: { id: conversationId }, select: CONVERSATION_LIFETIME_SELECT }),
  );
}

/**
 * Efface le résumé, ses instantanés et leur copie en cache. Chaque étape est
 * tentée ; aucune ne rejette, car l'effacement suit un réglage qu'il ne défait pas.
 */
export async function forgetConversationAnalysis(
  prisma: Pick<PrismaClient, 'agentConversationSummary' | 'agentAnalysisSnapshot'>,
  conversationId: string,
): Promise<void> {
  const erasures: Readonly<Record<string, () => Promise<unknown>>> = {
    summary: () => prisma.agentConversationSummary.deleteMany({ where: { conversationId } }),
    snapshots: () => prisma.agentAnalysisSnapshot.deleteMany({ where: { conversationId } }),
    cachedSummary: () => getCacheStore().del(`agent:summary:${conversationId}`),
    cachedProfiles: () => getCacheStore().del(`agent:profiles:${conversationId}`),
  };
  await Promise.all(Object.entries(erasures).map(async ([what, erase]) => {
    try {
      await erase();
    } catch (error) {
      logger.warn('stored analysis not erased', { conversationId, what, error: error instanceof Error ? error.message : String(error) });
    }
  }));
}
