import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { advanceOwnClock } from './ownClock';

const logger = enhancedLogger.child({ module: 'ConversationReturned' });

/**
 * Une personne retrouve une conversation sans qu'aucun avis ne s'écrive dans le fil : seule sa ligne `Participant`
 * change, or les lectures différentielles (`?updatedSince=`, `GET /sync`) ne voient que l'horloge de la conversation.
 * Ses appareils hors ligne ne la reverraient qu'à la relecture complète (#26643). Les autres portes d'entrée écrivent
 * un avis d'arrivée, qui avance déjà cette horloge.
 *
 * Deux portes, deux horloges : un retour que tout le fil apprend avance la ligne PARTAGÉE, un geste personnel n'avance
 * que l'horloge PROPRE de qui l'a fait. À appeler APRÈS l'écriture de l'appartenance ; ne lèvent jamais, le geste est fait.
 */

/** Levée de bannissement : déjà diffusée à tout le fil. */
export async function noteConversationReturned(prisma: Pick<PrismaClient, 'conversation'>, conversationId: string): Promise<void> {
  try {
    await prisma.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  } catch (error) {
    logger.warn('returned conversation not marked for delta reads', { conversationId, error });
  }
}

/**
 * Restauration « pour moi » : l'autre membre n'a rien à en savoir. Tenir une horloge propre rend une conversation
 * silencieuse visible (`emptyDirectVisibility`) : elle ne s'avance donc que si `visible` la montre déjà à la personne.
 */
export async function noteConversationRestored(
  prisma: Pick<PrismaClient, 'conversation' | 'ownConversationClock'>,
  { userId, conversationId, visible }: { readonly userId: string; readonly conversationId: string; readonly visible: Prisma.ConversationWhereInput },
): Promise<void> {
  try {
    const shown = await prisma.conversation.findFirst({ where: { AND: [{ id: conversationId }, visible] }, select: { id: true } });
    if (shown) await advanceOwnClock(prisma, { userId, conversationId, updatedAt: new Date() });
  } catch (error) {
    logger.warn('restored conversation not marked for delta reads', { conversationId, error });
  }
}
