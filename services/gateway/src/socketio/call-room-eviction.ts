import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { logger } from '../utils/logger';
import type { MeeshyIOServer } from './typed-socket';

export type CallRoomSocket = Awaited<ReturnType<ReturnType<MeeshyIOServer['in']>['fetchSockets']>>[number];

export type StaleSameUserEviction = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly socketId: string;
  readonly getUserId: (socketId: string) => string | undefined;
};

/**
 * C8 — a user re-joining from a NEW socket (churn, second tab, post-restart
 * reconnect) leaves stale sockets of the SAME user in the call room: every
 * targeted signal would fan out to N sockets. Last join wins: our own older
 * sockets are evicted. Best-effort — an eviction failure never fails the join.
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
    const roomSockets = await input.io.in(room).fetchSockets();
    const stale = roomSockets.filter((s) => s.id !== input.socketId && input.getUserId(s.id) === input.userId);
    stale.forEach((s) => {
      s.leave(room);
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

const MAX_HOLDERS = 2000;

type CallHold = { readonly holder: string; readonly losers: ReadonlySet<string> };

/**
 * #25742 — qui TIENT l'appel pour un compte : la socket qui a répondu (première
 * réponse SDP), puis, après une vraie reconnexion, la socket neuve qui a repris ;
 * et les sockets PERDANTES, celles du compte connectées quand l'appel a été décroché.
 * Une socket neuve (reconnexion) n'est jamais perdante : seul un appareil déjà là au
 * décroché est celui qui cède, et son call:join tardif ne doit pas déloger le gagnant.
 */
export type CallHolderRegistry = {
  readonly hold: (callId: string, userId: string, socketId: string, losers?: ReadonlyArray<string>) => void;
  readonly holderOf: (callId: string, userId: string) => string | undefined;
  readonly isLoser: (callId: string, userId: string, socketId: string) => boolean;
};

export function createCallHolderRegistry(): CallHolderRegistry {
  const holds = new Map<string, CallHold>();
  const key = (callId: string, userId: string) => `${callId}:${userId}`;
  return {
    hold: (callId, userId, socketId, losers) => {
      const previous = holds.get(key(callId, userId));
      holds.delete(key(callId, userId));
      holds.set(key(callId, userId), { holder: socketId, losers: new Set(losers ?? previous?.losers ?? []) });
      if (holds.size > MAX_HOLDERS) holds.delete(holds.keys().next().value as string);
    },
    holderOf: (callId, userId) => holds.get(key(callId, userId))?.holder,
    isLoser: (callId, userId, socketId) => holds.get(key(callId, userId))?.losers.has(socketId) === true,
  };
}

/** Les autres sockets du compte au moment du décroché (best-effort : liste vide en cas d'échec). */
export async function otherSocketsOfUser(input: {
  readonly io: MeeshyIOServer; readonly userId: string; readonly socketId: string;
}): Promise<ReadonlyArray<string>> {
  try {
    const sockets = await input.io.in(ROOMS.user(input.userId)).fetchSockets();
    return sockets.map((s) => s.id).filter((id) => id !== input.socketId);
  } catch (error) {
    logger.warn('📞 #25742 — user room listing failed (answer unaffected)', { userId: input.userId, error });
    return [];
  }
}

export type LateJoinCheck = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly socketId: string;
  readonly registry: CallHolderRegistry;
  readonly getUserId: (socketId: string) => string | undefined;
};

/**
 * Vrai quand le joigneur est un appareil PERDANT (présent au décroché) et que la
 * socket qui tient l'appel est encore dans la salle. Une socket neuve (vraie
 * reconnexion, #9111, #11468) ou un détenteur disparu rendent faux. Échec de lecture
 * ⇒ faux (comportement historique, jamais un appel refusé à tort).
 */
export async function isLateJoinOfLosingDevice(input: LateJoinCheck): Promise<boolean> {
  const holder = input.registry.holderOf(input.callId, input.userId);
  if (!holder || holder === input.socketId) return false;
  if (!input.registry.isLoser(input.callId, input.userId, input.socketId)) return false;
  try {
    const sockets = await input.io.in(ROOMS.call(input.callId)).fetchSockets();
    return sockets.some((s) => s.id === holder && input.getUserId(s.id) === input.userId);
  } catch (error) {
    logger.warn('📞 #25742 — holder lookup failed (join unaffected)', { callId: input.callId, error });
    return false;
  }
}
