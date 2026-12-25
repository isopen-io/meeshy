import { guardedTimeout } from '../../utils/guarded-timer';
import { logger } from '../../utils/logger';
import { getSharedNotificationService } from './notification-service-registry';

const FLUSH_DEADLINE_MS = 3_000;

/**
 * À l'arrêt, les pastilles et les retraits de bannière encore en file mémoire partent, trois secondes au plus. À appeler
 * une fois les sockets fermées (plus rien ne s'ajoute) et avant de fermer la base. Une panne ici n'empêche aucune autre
 * fermeture.
 */
export async function flushNotificationsAtShutdown(deadlineMs: number = FLUSH_DEADLINE_MS): Promise<void> {
  const service = getSharedNotificationService();
  if (!service) return;
  let deadline: NodeJS.Timeout | undefined;
  const expired = new Promise<'expired'>((resolve) => {
    deadline = guardedTimeout({ name: 'notification-flush-at-shutdown', run: () => resolve('expired'), afterMs: deadlineMs, logger });
  });
  try {
    const outcome = await Promise.race([service.flushPendingRevocations(), expired]);
    if (outcome === 'expired') logger.warn('Notification flush cut short at shutdown', { deadlineMs });
  } catch (error) {
    logger.warn('Notification flush failed at shutdown', { error });
  } finally {
    clearTimeout(deadline);
  }
}
