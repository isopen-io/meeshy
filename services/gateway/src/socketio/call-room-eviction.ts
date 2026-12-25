import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { logger } from '../utils/logger';
import { dismissLosingDevice, type CallDeviceHolders } from './call-device-holders';
import type { MeeshyIOServer } from './typed-socket';

export type CallRoomSocket = Awaited<ReturnType<ReturnType<MeeshyIOServer['in']>['fetchSockets']>>[number];

export type StaleSameUserEviction = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly socketId: string;
  readonly getUserId: (socketId: string) => string | undefined;
  /**
   * #26247 — posé quand le compte avait décroché : les sockets évincées ne sont
   * pas des restes muets mais un appareil à qui l'appel est repris. Il passe au
   * nouveau, et elles l'apprennent.
   */
  readonly takeOver?: CallDeviceHolders['takeOver'];
};

/**
 * C8 — a user re-joining from a NEW socket (churn, second tab, post-restart
 * reconnect) leaves stale sockets of the SAME user in the call room: every
 * targeted signal would fan out to N sockets. Last join wins: our own older
 * sockets are evicted. Best-effort — an eviction failure never fails the join.
 * Lecture LOCALE : `getUserId` ne connaît que les sockets de ce nœud (#26465).
 *
 * Returns the room as it stands after the eviction, so the caller announces
 * the join without listing the room a second time (#9087) — `null` when the
 * listing or an eviction failed, the caller then lists the room afresh.
 */
export async function evictStaleSameUserSockets(
  input: StaleSameUserEviction,
): Promise<ReadonlyArray<CallRoomSocket> | null> {
  const room = ROOMS.call(input.callId);
  try {
    const roomSockets = await input.io.local.in(room).fetchSockets();
    const stale = roomSockets.filter((s) => s.id !== input.socketId && input.getUserId(s.id) === input.userId);
    await input.takeOver?.(input, stale.map((s) => s.id));
    stale.forEach((s) => {
      if (input.takeOver) dismissLosingDevice(s, input.callId, { takenOver: true });
      else s.leave(room);
      logger.info('📞 C8 — evicted stale same-user socket from call room', {
        callId: input.callId, userId: input.userId, staleSocketId: s.id, newSocketId: input.socketId
      });
    });
    return roomSockets.filter((s) => !stale.includes(s));
  } catch (evictError) {
    logger.warn('📞 C8 — same-user socket eviction failed (join unaffected)', { callId: input.callId, evictError });
    return null;
  }
}
