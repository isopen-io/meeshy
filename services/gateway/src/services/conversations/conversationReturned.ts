import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'ConversationReturned' });

/**
 * Une personne retrouve une conversation sans qu'aucun avis ne s'écrive dans le fil (restauration « pour moi », levée
 * de bannissement). Seule sa ligne `Participant` change, or les lectures différentielles (`?updatedSince=`,
 * `GET /sync`) ne voient que `Conversation.updatedAt` : ses appareils hors ligne ne la reverraient qu'à la relecture
 * complète (#26643). Les autres portes d'entrée écrivent un avis d'arrivée, qui avance déjà cette horloge.
 *
 * À appeler APRÈS l'écriture de l'appartenance. Ne lève jamais : le geste est déjà fait.
 */
export async function noteConversationReturned(prisma: Pick<PrismaClient, 'conversation'>, conversationId: string): Promise<void> {
  try {
    await prisma.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  } catch (error) {
    logger.warn('returned conversation not marked for delta reads', { conversationId, error });
  }
}
