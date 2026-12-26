import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitIOWithRooms } from '../../socketio/serverEmit';
import { guardedTimeout } from '../../utils/guarded-timer';
import { notificationLogger } from '../../utils/logger-enhanced';
import { withTimeout } from '../../utils/with-timeout';
import { visibleNotificationsWhere } from './visibleNotificationsWhere';

/** Le délai minimal entre deux comptages d'une même personne. */
export const COUNTS_WINDOW_MS = 250;

/** Un comptage qui ne revient plus rend la fenêtre : sans cela, cette personne n'aurait plus aucun compteur. */
const COUNT_TIMEOUT_MS = 15_000;

type CountsDeps = {
  readonly prisma: Pick<PrismaClient, 'notification'>;
  readonly io: Pick<ServerEmitIOWithRooms, 'to'> | undefined;
};

/**
 * `notification:counts` d'une personne : la première demande part tout de suite, celles qui la suivent dans le quart
 * de seconde n'en font qu'une, comptée après la dernière (#26466). Dix messages d'affilée comptaient vingt fois la
 * boîte pour dix valeurs dont neuf étaient déjà périmées.
 *
 * Un seul comptage à la fois par personne : une réponse lente de la base ne repasse jamais derrière une plus récente.
 */
export class NotificationCountsEmitter {
  /** Les personnes dont la fenêtre est ouverte ; `true` dès qu'une demande est arrivée depuis le dernier comptage. */
  private readonly askedAgain = new Map<string, boolean>();

  constructor(private readonly deps: () => CountsDeps) {}

  async request(userId: string): Promise<void> {
    if (!this.deps().io) return;
    if (this.askedAgain.has(userId)) {
      this.askedAgain.set(userId, true);
      return;
    }
    await this.emitThenWait(userId);
  }

  private async emitThenWait(userId: string): Promise<void> {
    this.askedAgain.set(userId, false);
    await this.countAndSend(userId);
    guardedTimeout({
      name: 'notification-counts-window',
      run: () => this.closeWindow(userId),
      afterMs: COUNTS_WINDOW_MS,
      logger: notificationLogger,
    }).unref?.();
  }

  private async closeWindow(userId: string): Promise<void> {
    if (this.askedAgain.get(userId)) return this.emitThenWait(userId);
    this.askedAgain.delete(userId);
  }

  private async countAndSend(userId: string): Promise<void> {
    const { prisma, io } = this.deps();
    try {
      // `isRead: false` — même prédicat (indexé [userId, isRead, expiresAt])
      // que la liste et le badge REST. `readAt: null` divergeait sur les
      // données legacy et tournait en collscan (aucun index sur readAt).
      const [unread, total] = await withTimeout(Promise.all([
        prisma.notification.count({ where: visibleNotificationsWhere({ userId, unreadOnly: true }) }),
        prisma.notification.count({ where: visibleNotificationsWhere({ userId }) }),
      ]), COUNT_TIMEOUT_MS, 'notification counts');
      io?.to(ROOMS.user(userId)).emit(SERVER_EVENTS.NOTIFICATION_COUNTS, { unread, total });
    } catch (error) {
      notificationLogger.error('Failed to emit notification counts', { error, userId });
    }
  }
}
