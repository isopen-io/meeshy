import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { buildCallSilentPush, type CallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';
import type { MeeshyIOServer, MeeshySocket } from './typed-socket';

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
/** Au-delà, un join du compte est un geste délibéré, plus une jointure partie avant le décroché. */
export const LOSING_DEVICE_WINDOW_MS = 30_000;

type CallHold = {
  readonly holder: string;
  /** `null` tant que les sockets du compte n'ont pas été listées : toutes les autres sont alors perdantes. */
  readonly losers: ReadonlySet<string> | null;
  readonly claimedAt: number;
};

export type CallDeviceClaim = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly initiatorId: string;
  readonly socketId: string;
  readonly getUserId: (socketId: string) => string | undefined;
  /** Jointure de SONNERIE (#24453) : cet appareil n'a pas décroché, quel que soit l'âge de sa socket. */
  readonly onRing?: boolean;
};

export type CallDeviceHolders = {
  /** Vrai quand cette réponse SDP vient d'un appareil perdant : elle ne se relaie pas. */
  readonly refusesAnswer: (claim: CallDeviceClaim & { readonly alreadyAnswered: boolean }) => Promise<boolean>;
  /** Vrai quand ce `call:join` vient d'un appareil perdant : il n'entre pas dans la salle. */
  readonly refusesJoin: (claim: CallDeviceClaim) => Promise<boolean>;
};

/**
 * #25742 — QUEL appareil d'un compte TIENT l'appel. La première réponse SDP le
 * désigne, et la désignation est posée SANS attendre : une réponse concurrente
 * du même compte, lue avant que `answeredAt` soit écrit, trouve la place prise.
 * Les perdantes sont les autres sockets du compte connectées à ce moment-là ;
 * une socket neuve (vraie reconnexion, #9111, #11468) ne l'est jamais et devient
 * la détentrice. Un détenteur disparu ne retient rien. L'initiateur n'est pas
 * arbitré. Mémoire du processus : après un redémarrage, « last join wins ».
 */
export function createCallDeviceHolders(now: () => number = Date.now): CallDeviceHolders {
  const holds = new Map<string, CallHold>();
  const keyOf = (claim: CallDeviceClaim) => `${claim.callId}:${claim.userId}`;

  const socketIdsIn = async (claim: CallDeviceClaim, room: string): Promise<ReadonlyArray<string> | null> => {
    try {
      const sockets = await claim.io.in(room).fetchSockets();
      return sockets.map((s) => s.id);
    } catch (error) {
      logger.warn('📞 #25742 — socket listing failed', { callId: claim.callId, userId: claim.userId, error });
      return null;
    }
  };

  /** Échec de lecture ⇒ faux : un appel n'est jamais refusé sur un doute. */
  const losesTo = async (claim: CallDeviceClaim, hold: CallHold, room: string): Promise<boolean> => {
    if (hold.holder === claim.socketId) return false;
    if (!claim.onRing) {
      if (now() - hold.claimedAt > LOSING_DEVICE_WINDOW_MS) return false;
      if (hold.losers && !hold.losers.has(claim.socketId)) return false;
    }
    const present = await socketIdsIn(claim, room);
    return !!present?.includes(hold.holder) && claim.getUserId(hold.holder) === claim.userId;
  };

  const claimFirst = async (claim: CallDeviceClaim): Promise<void> => {
    const key = keyOf(claim);
    const claimedAt = now();
    holds.set(key, { holder: claim.socketId, losers: null, claimedAt });
    if (holds.size > MAX_HOLDERS) holds.delete(holds.keys().next().value as string);
    const sockets = await socketIdsIn(claim, ROOMS.user(claim.userId));
    const hold = holds.get(key);
    if (sockets && hold?.holder === claim.socketId) {
      holds.set(key, { ...hold, losers: new Set(sockets.filter((id) => id !== claim.socketId)) });
    }
  };

  const admits = async (claim: CallDeviceClaim, hold: CallHold, room: string): Promise<boolean> => {
    if (await losesTo(claim, hold, room)) {
      logger.info('📞 #25742 — losing device kept out of an answered call', {
        callId: claim.callId, userId: claim.userId, socketId: claim.socketId, holderSocketId: hold.holder
      });
      return false;
    }
    holds.set(keyOf(claim), { ...hold, holder: claim.socketId });
    return true;
  };

  return {
    refusesAnswer: async (claim) => {
      if (claim.userId === claim.initiatorId) return false;
      const hold = holds.get(keyOf(claim));
      if (hold) return !(await admits(claim, hold, ROOMS.user(claim.userId)));
      if (!claim.alreadyAnswered) await claimFirst(claim);
      return false;
    },
    refusesJoin: async (claim) => {
      const hold = holds.get(keyOf(claim));
      return hold ? !(await admits(claim, hold, ROOMS.call(claim.callId))) : false;
    },
  };
}

/**
 * « Décroché ailleurs », dit aux autres appareils du compte : ceux qui ont une
 * socket (`call:already-answered`) et les autres (push silencieuse). Best-effort :
 * un push en échec ne fait jamais échouer le relais.
 */
export function mirrorAnsweredElsewhere(params: {
  readonly socket: Pick<MeeshySocket, 'to'>;
  readonly pushService: { readonly sendToUser: (push: CallSilentPush) => Promise<unknown> } | null | undefined;
  readonly callId: string;
  readonly userId: string;
}): void {
  const { socket, pushService, callId, userId } = params;
  socket.to(ROOMS.user(userId)).emit(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId });
  pushService
    ?.sendToUser(buildCallSilentPush({ userId, type: 'call_answered_elsewhere', callId }))
    .catch((error) => {
      logger.error('call_answered_elsewhere push failed (signal unaffected)', { callId, userId, error });
    });
}
