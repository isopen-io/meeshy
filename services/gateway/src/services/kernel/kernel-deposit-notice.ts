/**
 * Un client qui ne connaît pas les dépôts (#25158) n'en reçoit aucun : on le lui
 * dit, une fois par jour. Redis muet, la mémoire du processus prend le relais :
 * mieux vaut le dire deux fois que jamais. Ne retarde ni n'empêche l'ouverture.
 */
import type { FastifyInstance } from 'fastify';
import type { NotificationService } from '../notifications/NotificationService';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';

const logger = enhancedLogger.child({ module: 'KernelDepositNotice' });
const DAY_SECONDS = 86_400;

export const WAITING_DEPOSITS_TEXT: Readonly<Record<string, string>> = {
  fr: 'Des éléments ajoutés sans code t\'attendent. Mets Meeshy à jour sur cet appareil pour les voir.',
  en: 'Items added without the code are waiting. Update Meeshy on this device to see them.',
  es: 'Hay elementos añadidos sin código. Actualiza Meeshy en este dispositivo para verlos.',
  de: 'Ohne Code hinzugefügte Elemente warten. Aktualisiere Meeshy auf diesem Gerät, um sie zu sehen.',
  it: 'Ci sono elementi aggiunti senza codice. Aggiorna Meeshy su questo dispositivo per vederli.',
  pt: 'Há itens adicionados sem código. Atualize o Meeshy neste aparelho para vê-los.',
  ar: 'هناك عناصر أُضيفت بدون رمز. حدّث Meeshy على هذا الجهاز لرؤيتها.',
};

const toldUntil = new Map<string, number>();
const keyOf = (userId: string) => `kernel:deposits:told:${userId}`;

async function claimDay(fastify: FastifyInstance, userId: string): Promise<boolean> {
  try {
    if (fastify.redis) return (await fastify.redis.set(keyOf(userId), '1', 'EX', DAY_SECONDS, 'NX')) === 'OK';
  } catch (error) {
    logger.warn('kernel deposit notice: redis unavailable', { error: error instanceof Error ? error.message : String(error) });
  }
  const now = Date.now();
  for (const [key, until] of toldUntil) if (until <= now) toldUntil.delete(key);
  if (toldUntil.has(userId)) return false;
  toldUntil.set(userId, now + DAY_SECONDS * 1000);
  return true;
}

async function releaseDay(fastify: FastifyInstance, userId: string): Promise<void> {
  toldUntil.delete(userId);
  await fastify.redis?.del(keyOf(userId));
}

export async function announceWaitingDeposits(fastify: FastifyInstance, { userId, vaultId, epoch }: { readonly userId: string; readonly vaultId: string; readonly epoch: number }): Promise<void> {
  const { notificationService } = fastify as unknown as { notificationService?: Pick<NotificationService, 'createSystemNotification'> };
  if (!notificationService) return;
  try {
    const waiting = await fastify.prisma.kernelItem.findFirst({ where: { vaultId, epoch, state: 'DEPOSITED' }, select: { id: true } });
    if (!waiting || !(await claimDay(fastify, userId))) return;
    try {
      const user = await fastify.prisma.user.findUnique({ where: { id: userId }, select: RECIPIENT_LANG_SELECT });
      const lang = recipientLanguage(user, 'fr');
      const content = WAITING_DEPOSITS_TEXT[lang] ?? WAITING_DEPOSITS_TEXT.en!;
      if (!(await notificationService.createSystemNotification({ recipientUserId: userId, content, systemType: 'feature', lang }))) await releaseDay(fastify, userId);
    } catch (error) {
      await releaseDay(fastify, userId);
      throw error;
    }
  } catch (error) {
    logger.error('kernel deposit notice not sent', loggablePrismaError(error));
  }
}
