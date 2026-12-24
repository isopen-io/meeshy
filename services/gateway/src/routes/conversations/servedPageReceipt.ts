/**
 * Ce qu'une page SERVIE vaut d'accusé, en différé : la réponse n'en dépend pas,
 * et l'attendre ajoutait 50 à 130 ms à la route la plus appelée.
 *
 * Deux portées, à ne pas confondre (#26334) :
 *
 * - l'accusé de LIVRAISON se pose par PLAGE, jusqu'au dernier message du fil ;
 * - la DURÉE DE VIE d'une directe ne s'arme que sur les lignes de la page. Bob
 *   revient après 80 messages et ouvre le fil : 30 sont servis, les 50 autres ne
 *   doivent pas mourir sans avoir atteint son appareil. Ils s'arment quand une
 *   page les rend, accusés par la plage depuis longtemps ou non.
 *
 * `participantId` est un `Participant.id` pour un membre comme pour un invité de
 * lien (#17077) : aucun des deux ne s'exclut ici.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { startMessageLifetimes, type AwaitingLifetimeRow } from '../../services/messaging/messageLifetime';
import { logger } from './messages-shared';

type ServedPage = {
  readonly conversationId: string;
  readonly participantId: string | null | undefined;
  /** Les lignes que la réponse porte, sans la sonde de pagination. */
  readonly rows: readonly AwaitingLifetimeRow[];
};

async function markReceived(prisma: PrismaClient, participantId: string, conversationId: string): Promise<void> {
  const { MessageReadStatusService } = await import('../../services/MessageReadStatusService');
  await new MessageReadStatusService(prisma).markMessagesAsReceived(participantId, conversationId);
}

export function acknowledgeServedPage(prisma: PrismaClient, { conversationId, participantId, rows }: ServedPage): void {
  if (!participantId || rows.length === 0) return;
  void markReceived(prisma, participantId, conversationId)
    .catch((error) => logger.warn('Error marking messages as received:', error));
  void startMessageLifetimes(prisma, { conversationId, participantId, messages: rows, at: new Date() })
    .catch((error) => logger.warn('Error starting message lifetimes:', error));
}
