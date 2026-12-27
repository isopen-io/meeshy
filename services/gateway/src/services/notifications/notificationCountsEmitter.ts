import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS, type NotificationCountsEventData } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitIOWithRooms } from '../../socketio/serverEmit';
import { guardedTimeout } from '../../utils/guarded-timer';
import { notificationLogger } from '../../utils/logger-enhanced';
import { withTimeout } from '../../utils/with-timeout';
import { visibleNotificationsWhere } from './visibleNotificationsWhere';

/** Le délai minimal entre deux comptages d'une même personne. */
export const COUNTS_WINDOW_MS = 250;

/** Un comptage qui ne revient plus rend la fenêtre : sans cela, cette personne n'aurait plus aucun compteur. */
const COUNT_TIMEOUT_MS = 15_000;

/** Une socket, ou la room d'une personne : ce qui reçoit le compteur. */
type CountsTarget = {
  emit(event: typeof SERVER_EVENTS.NOTIFICATION_COUNTS, data: NotificationCountsEventData): unknown;
};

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

  /**
   * Le compteur d'une socket qui vient de s'authentifier (#26645) : elle seule le reçoit, les autres appareils l'ont
   * déjà. Une fenêtre ouverte la sert par la room, qu'elle a jointe avant d'être authentifiée.
   */
  async greet(userId: string, socket: CountsTarget): Promise<void> {
    if (this.askedAgain.has(userId)) {
      this.askedAgain.set(userId, true);
      return;
    }
    await this.emitThenWait(userId, socket);
  }

  private async emitThenWait(userId: string, target?: CountsTarget): Promise<void> {
    this.askedAgain.set(userId, false);
    await this.countAndSend(userId, target);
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

  private async countAndSend(userId: string, target?: CountsTarget): Promise<void> {
    const { prisma, io } = this.deps();
    try {
      // `isRead: false` — même prédicat (indexé [userId, isRead, expiresAt])
      // que la liste et le badge REST. `readAt: null` divergeait sur les
      // données legacy et tournait en collscan (aucun index sur readAt).
      const [unread, total] = await withTimeout(Promise.all([
        prisma.notification.count({ where: visibleNotificationsWhere({ userId, unreadOnly: true }) }),
        prisma.notification.count({ where: visibleNotificationsWhere({ userId }) }),
      ]), COUNT_TIMEOUT_MS, 'notification counts');
      const audience = target ?? io?.to(ROOMS.user(userId));
      audience?.emit(SERVER_EVENTS.NOTIFICATION_COUNTS, { unread, total });
    } catch (error) {
      notificationLogger.error('Failed to emit notification counts', { error, userId });
    }
  }
}
