import { CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS, CALL_HEARTBEAT_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { getCacheStore, type CacheStore } from '../services/CacheStore';
import { buildCallSilentPush, type CallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';
import type { MeeshyIOServer, MeeshySocket } from './typed-socket';

const MAX_REMEMBERED = 2000;
const MAX_WRITE_ATTEMPTS = 3;
/** Au-delà, un join du compte est un geste délibéré, plus une jointure partie avant le décroché. */
export const LOSING_DEVICE_WINDOW_MS = 30_000;
/** La tenue vit tant que bat le cœur de l'appel, arrière-plan compris. */
export const CALL_DEVICE_HOLD_TTL_SECONDS = Math.ceil(CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS / 1000);
const BEAT_EVERY_MS = CALL_HEARTBEAT_TIMEOUT_MS / 4;

type CallHold = {
  readonly holder: string;
  /** `null` tant que les sockets du compte n'ont pas été listées (ou que le listage a échoué). */
  readonly losers: ReadonlyArray<string> | null;
  readonly claimedAt: number;
};

type Stored = { readonly raw: string; readonly hold: CallHold };
type ListedSocket = { readonly id: string; readonly handshake?: { readonly issued?: number } };

export type CallDeviceStore = Pick<CacheStore, 'getStrict' | 'setnxStrict' | 'advanceStrict' | 'expire' | 'del'>;

export type CallDeviceClaim = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly initiatorId: string;
  readonly socketId: string;
  /** Jointure de SONNERIE (#24453) : cet appareil n'a pas décroché, quel que soit l'âge de sa socket. */
  readonly onRing?: boolean;
};

export type CallDeviceHolders = {
  /** Vrai quand cette réponse SDP vient d'un appareil perdant : elle ne se relaie pas. */
  readonly refusesAnswer: (claim: CallDeviceClaim & { readonly alreadyAnswered: boolean }) => Promise<boolean>;
  /** Vrai quand un autre signal (ICE, offre) vient d'un appareil perdant : il n'atteint pas le pair. Ne déplace jamais la désignation. */
  readonly refusesSignal: (claim: CallDeviceClaim) => Promise<boolean>;
  /** Vrai quand ce `call:join` vient d'un appareil perdant : il n'entre pas dans la salle. */
  readonly refusesJoin: (claim: CallDeviceClaim) => Promise<boolean>;
  /** Le battement de cœur du détenteur repousse l'expiration de sa tenue. */
  readonly beat: (beat: Pick<CallDeviceClaim, 'callId' | 'userId' | 'socketId'>) => Promise<void>;
  /** L'appel s'est terminé pour tous : sa désignation ne retient plus rien. */
  readonly forgetCall: (callId: string) => void;
};

const parseHold = (raw: string): CallHold | null => {
  try {
    const value = JSON.parse(raw) as Partial<CallHold>;
    return typeof value.holder === 'string' && typeof value.claimedAt === 'number'
      ? { holder: value.holder, claimedAt: value.claimedAt, losers: Array.isArray(value.losers) ? value.losers : null }
      : null;
  } catch {
    return null;
  }
};

const remember = <T>(map: Map<string, T>, key: string, value: T): void => {
  map.set(key, value);
  if (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value as string);
};

const mark = (set: Set<string>, key: string): void => {
  set.add(key);
  if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value as string);
};

/**
 * #25742 — QUEL appareil d'un compte TIENT l'appel. La première réponse SDP le
 * désigne d'un `SET NX`, si bien qu'une réponse concurrente du même compte, sur
 * ce nœud ou sur un autre, trouve la place prise. Les perdantes sont les autres
 * sockets du compte connectées à ce moment-là ; une socket neuve (vraie
 * reconnexion, #9111, #11468) ne l'est jamais et devient la détentrice. Un
 * détenteur disparu ne retient rien. L'initiateur n'est pas arbitré.
 *
 * #26106 — la tenue vit dans le magasin partagé (Redis quand il est configuré,
 * la mémoire du processus sinon), et expire avec le battement de cœur. Redis
 * configuré mais muet : la désignation se replie sur la mémoire de ce nœud,
 * comme avant #26106 — un appel se décroche toujours.
 */
export function createCallDeviceHolders(
  options: { readonly store?: CallDeviceStore; readonly now?: () => number } = {}
): CallDeviceHolders {
  const { store = getCacheStore(), now = Date.now } = options;
  /** Ce que ce nœud a lu ou décidé en dernier : fait foi quand le magasin ne répond pas. */
  const known = new Map<string, CallHold>();
  /** Désignations décidées en mémoire pendant une coupure : le magasin revenu les reçoit, il ne les efface pas. */
  const unsynced = new Set<string>();
  const beats = new Map<string, number>();
  const keyOf = (claim: Pick<CallDeviceClaim, 'callId' | 'userId'>) => `call:device-holder:${claim.callId}:${claim.userId}`;

  const warn = (message: string, claim: Pick<CallDeviceClaim, 'callId' | 'userId'>, error: unknown) =>
    logger.warn(message, { callId: claim.callId, userId: claim.userId, error });

  const socketsIn = async (claim: CallDeviceClaim, room: string): Promise<ReadonlyArray<ListedSocket> | null> => {
    try {
      return await claim.io.in(room).fetchSockets();
    } catch (error) {
      warn('📞 #25742 — socket listing failed', claim, error);
      return null;
    }
  };

  const losersOf = async (claim: CallDeviceClaim): Promise<ReadonlyArray<string> | null> => {
    const sockets = await socketsIn(claim, ROOMS.user(claim.userId));
    return sockets && sockets.map((s) => s.id).filter((id) => id !== claim.socketId);
  };

  /** Le magasin revenu ne connaît pas la désignation prise pendant sa coupure : elle lui est recopiée, sauf si un autre nœud l'a devancée. */
  const resync = async (key: string): Promise<Stored | null> => {
    const hold = known.get(key);
    unsynced.delete(key);
    if (!hold) return null;
    const raw = JSON.stringify(hold);
    if (await store.setnxStrict(key, raw, CALL_DEVICE_HOLD_TTL_SECONDS)) return { raw, hold };
    const current = await store.getStrict(key);
    const parsed = current === null ? null : parseHold(current);
    return current !== null && parsed ? { raw: current, hold: parsed } : null;
  };

  /** `undefined` : le magasin ne répond pas. */
  const read = async (claim: Pick<CallDeviceClaim, 'callId' | 'userId'>): Promise<Stored | null | undefined> => {
    const key = keyOf(claim);
    try {
      const raw = await store.getStrict(key);
      const parsed = raw === null ? null : parseHold(raw);
      const stored = raw !== null && parsed ? { raw, hold: parsed } : raw === null && unsynced.has(key) ? await resync(key) : null;
      if (!stored) {
        known.delete(key);
        return null;
      }
      unsynced.delete(key);
      remember(known, key, stored.hold);
      return stored;
    } catch (error) {
      warn('📞 #26106 — call device hold unreadable', claim, error);
      return undefined;
    }
  };

  const replace = async (claim: CallDeviceClaim, from: string, hold: CallHold): Promise<boolean> => {
    const moved = await store.advanceStrict(keyOf(claim), from, JSON.stringify(hold), CALL_DEVICE_HOLD_TTL_SECONDS);
    if (moved) remember(known, keyOf(claim), hold);
    return moved;
  };

  /** Échec de lecture de la salle ⇒ faux : un appel n'est jamais refusé sur un doute. */
  const losesTo = async (claim: CallDeviceClaim, hold: CallHold, room: string): Promise<boolean> => {
    if (hold.holder === claim.socketId) return false;
    if (!claim.onRing) {
      if (now() - hold.claimedAt > LOSING_DEVICE_WINDOW_MS) return false;
      if (hold.losers && !hold.losers.includes(claim.socketId)) return false;
    }
    const present = await socketsIn(claim, room);
    if (!present?.some((s) => s.id === hold.holder)) return false;
    if (claim.onRing || hold.losers) return true;
    // Sans la liste des perdantes : une socket connectée APRÈS la désignation est neuve.
    const account = room === ROOMS.user(claim.userId) ? present : await socketsIn(claim, ROOMS.user(claim.userId));
    const issued = account?.find((s) => s.id === claim.socketId)?.handshake?.issued;
    return account !== null && !(issued !== undefined && issued > hold.claimedAt);
  };

  /** Ce que ce nœud sait déjà admet sans aller au magasin : les candidats ICE du détenteur n'attendent jamais Redis. */
  const surelyAdmitted = (claim: CallDeviceClaim): boolean => {
    const hold = known.get(keyOf(claim));
    if (!hold || claim.onRing) return false;
    return now() - hold.claimedAt > LOSING_DEVICE_WINDOW_MS || (hold.losers !== null && !hold.losers.includes(claim.socketId));
  };

  const refuses = async (claim: CallDeviceClaim, hold: CallHold, room: string): Promise<boolean> => {
    if (!(await losesTo(claim, hold, room))) return false;
    logger.info('📞 #25742 — losing device kept out of an answered call', {
      callId: claim.callId, userId: claim.userId, socketId: claim.socketId, holderSocketId: hold.holder
    });
    return true;
  };

  /** Le magasin ne répond pas : ce nœud désigne seul, sur ce qu'il sait, comme avant #26106. */
  const refusesInMemory = async (claim: CallDeviceClaim, room: string, claimIfFree: boolean): Promise<boolean> => {
    const key = keyOf(claim);
    const hold = known.get(key);
    if (hold) {
      if (await refuses(claim, hold, room)) return true;
      remember(known, key, { ...hold, holder: claim.socketId });
      mark(unsynced, key);
      return false;
    }
    if (!claimIfFree) return false;
    const claimed: CallHold = { holder: claim.socketId, losers: null, claimedAt: now() };
    remember(known, key, claimed);
    mark(unsynced, key);
    const losers = await losersOf(claim);
    if (losers && known.get(key)?.holder === claim.socketId) remember(known, key, { ...claimed, losers });
    return false;
  };

  const claimFirst = async (claim: CallDeviceClaim): Promise<'claimed' | 'taken' | 'unavailable'> => {
    const key = keyOf(claim);
    const hold: CallHold = { holder: claim.socketId, losers: null, claimedAt: now() };
    const raw = JSON.stringify(hold);
    try {
      if (!(await store.setnxStrict(key, raw, CALL_DEVICE_HOLD_TTL_SECONDS))) return 'taken';
    } catch (error) {
      warn('📞 #26106 — call device hold not claimed', claim, error);
      return 'unavailable';
    }
    remember(known, key, hold);
    const losers = await losersOf(claim);
    if (losers) {
      await replace(claim, raw, { ...hold, losers }).catch((error) => warn('📞 #26106 — losing devices not listed', claim, error));
    }
    return 'claimed';
  };

  /** Vrai quand l'appareil est admis : il devient le détenteur. */
  const admits = async (claim: CallDeviceClaim, stored: Stored, room: string, attempt = 1): Promise<boolean> => {
    if (await refuses(claim, stored.hold, room)) return false;
    if (stored.hold.holder === claim.socketId) return true;
    const moved: CallHold = { ...stored.hold, holder: claim.socketId };
    try {
      if (await replace(claim, stored.raw, moved)) return true;
    } catch (error) {
      warn('📞 #26106 — call device hold not moved', claim, error);
      remember(known, keyOf(claim), moved);
      return true;
    }
    const current = await read(claim);
    if (current === undefined || attempt >= MAX_WRITE_ATTEMPTS) return !(await refusesInMemory(claim, room, false));
    return current === null || admits(claim, current, room, attempt + 1);
  };

  return {
    refusesAnswer: async (claim) => {
      if (claim.userId === claim.initiatorId) return false;
      const room = ROOMS.user(claim.userId);
      if (!claim.alreadyAnswered) {
        const claimed = await claimFirst(claim);
        if (claimed === 'claimed') return false;
        if (claimed === 'unavailable') return refusesInMemory(claim, room, true);
      }
      const stored = await read(claim);
      if (stored === undefined) return refusesInMemory(claim, room, !claim.alreadyAnswered);
      return stored ? !(await admits(claim, stored, room)) : false;
    },
    refusesSignal: async (claim) => {
      if (claim.userId === claim.initiatorId || surelyAdmitted(claim)) return false;
      const stored = await read(claim);
      const hold = stored === undefined ? known.get(keyOf(claim)) : stored?.hold;
      return !!hold && (await losesTo(claim, hold, ROOMS.user(claim.userId)));
    },
    refusesJoin: async (claim) => {
      if (claim.userId === claim.initiatorId) return false;
      const room = ROOMS.call(claim.callId);
      const stored = await read(claim);
      if (stored === undefined) return refusesInMemory(claim, room, false);
      return !!stored && !(await admits(claim, stored, room));
    },
    beat: async (beat) => {
      if (!beat.callId) return;
      const throttleKey = `${keyOf(beat)}:${beat.socketId}`;
      if (now() - (beats.get(throttleKey) ?? -Infinity) < BEAT_EVERY_MS) return;
      const stored = await read(beat);
      if (stored === undefined) return;
      remember(beats, throttleKey, now());
      if (stored?.hold.holder !== beat.socketId) return;
      await store.expire(keyOf(beat), CALL_DEVICE_HOLD_TTL_SECONDS).catch((error) => warn('📞 #26106 — call device hold not extended', beat, error));
    },
    forgetCall: (callId) => {
      const prefix = `call:device-holder:${callId}:`;
      [...known.keys()].filter((key) => key.startsWith(prefix)).forEach((key) => {
        known.delete(key);
        unsynced.delete(key);
        store.del(key).catch((error) => logger.warn('📞 #26106 — call device hold not deleted', { callId, error }));
      });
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
