import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS, CALL_HEARTBEAT_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { getCacheStore, type CacheStore } from '../services/CacheStore';
import { buildCallSilentPush, type CallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';
import type { CallAlreadyAnsweredEvent } from '@meeshy/shared/types/video-call';
import { deviceSignatureOf, type DeviceHandshake } from './call-device-signature';
import { clusterRoomSockets, type ClusterRoomRead } from './call-room-sockets';
import type { MeeshyIOServer, MeeshySocket } from './typed-socket';

const MAX_REMEMBERED = 2000;
const MAX_WRITE_ATTEMPTS = 3;
/** Au-delà, un join du compte est un geste délibéré, plus une jointure partie avant le décroché. */
export const LOSING_DEVICE_WINDOW_MS = 30_000;
/** La tenue vit tant que bat le cœur de l'appel, arrière-plan compris. */
export const CALL_DEVICE_HOLD_TTL_SECONDS = Math.ceil(CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS / 1000);
const BEAT_EVERY_MS = CALL_HEARTBEAT_TIMEOUT_MS / 4;
/**
 * #26191 — durée pendant laquelle un « personne ne tient l'appel » lu dispense les
 * candidats ICE du compte de relire. La réponse traitée par CE nœud l'invalide
 * aussitôt ; prise sur un autre nœud, elle se voit au plus tard à cette échéance.
 */
export const ABSENT_HOLD_KEPT_MS = 2_000;
/** Appareils dépossédés retenus par tenue (#26247). */
const MAX_DISPOSSESSED = 16;

type CallHold = {
  readonly holder: string;
  /** `null` tant que les sockets du compte n'ont pas été listées (ou que le listage a échoué). */
  readonly losers: ReadonlyArray<string> | null;
  readonly claimedAt: number;
  /** #26247 — les sockets à qui l'appel a été repris : elles ne le raccrochent ni ne le signalent plus. */
  readonly dispossessed?: ReadonlyArray<string>;
  /**
   * #26712 — l'appareil qui a pris l'appel par un geste (`takeOver`), quand, et celui à qui il l'a pris pendant sa
   * coupure (`over`) : seul ce dernier est tenu pour un revenant quand il rejoint sans rien déclarer.
   */
  readonly chosen?: { readonly device: string; readonly at: number; readonly over?: string };
  /** #26712 — la socket qui tenait l'appel a coupé : sa signature d'appareil, jusqu'au geste qui la consomme (`chosen.over`). */
  readonly cut?: { readonly socket: string; readonly device: string };
};

type Stored = { readonly raw: string; readonly hold: CallHold };
/** `raw` : la dernière valeur vue dans le magasin, `null` s'il n'en a jamais été vu. */
type Known = { readonly raw: string | null; readonly hold: CallHold };
type ListedSocket = { readonly id: string; readonly handshake?: DeviceHandshake };

export type CallDeviceStore = Pick<CacheStore, 'getStrict' | 'setnxStrict' | 'advanceStrict' | 'expire' | 'del'>;

export type CallDeviceClaim = {
  readonly io: MeeshyIOServer;
  readonly callId: string;
  readonly userId: string;
  readonly initiatorId: string;
  readonly socketId: string;
  /** Jointure de SONNERIE (#24453) : cet appareil n'a pas décroché, quel que soit l'âge de sa socket. */
  readonly onRing?: boolean;
  /** Candidat ICE : seul signal qui se contente d'une absence de tenue lue à l'instant (#26191). */
  readonly candidate?: boolean;
  /**
   * Jointure PROUVÉE (#24484) : née d'un geste (`takeOver`), ou d'un appareil qui
   * tient encore son média. Seule elle reprend l'appel à un détenteur présent ;
   * sans elle, un appareil qui ne fait que sonner entre sans rien prendre.
   */
  readonly takesOver?: boolean;
};

export type CallDeviceSeat = Pick<CallDeviceClaim, 'io' | 'callId' | 'userId' | 'socketId' | 'onRing'>;

/** La socket qui rejoint, et ce que sa poignée de main dit de l'appareil. */
export type CallDeviceReturn = CallDeviceSeat & { readonly handshake?: DeviceHandshake };

export type CallDeviceHolders = {
  /** #26712 — un geste (`takeOver`) a pris l'appel : cet appareil est celui que l'utilisateur a choisi. */
  readonly choose: (seat: CallDeviceReturn) => Promise<void>;
  /** #26712 — la socket qui tenait l'appel a coupé : le geste qui le prendra ailleurs saura à quel appareil. */
  readonly noteCut: (seat: CallDeviceReturn) => Promise<void>;
  /**
   * #26712 — vrai quand cette jointure sans geste est le RETOUR d'un autre appareil du compte (socket née après
   * la reprise) alors que l'appareil choisi est dans la salle : il ne reprend rien et ne signale plus rien. Le retour
   * se DÉCLARE (`mediaConnectionKept`) ou se reconnaît (l'appareil à qui le geste a pris l'appel pendant sa coupure) ;
   * toute autre jointure sans marque peut être le geste d'un client qui ne marque pas les siens (#9223).
   */
  readonly refusesReturn: (seat: CallDeviceReturn & { readonly mediaConnectionKept?: boolean }) => Promise<boolean>;
  /** Vrai quand cette réponse SDP vient d'un appareil perdant : elle ne se relaie pas. */
  readonly refusesAnswer: (claim: CallDeviceClaim & { readonly alreadyAnswered: boolean }) => Promise<boolean>;
  /** Vrai quand un autre signal (ICE, offre) vient d'un appareil perdant : il n'atteint pas le pair. Ne déplace jamais la désignation. */
  readonly refusesSignal: (claim: CallDeviceClaim) => Promise<boolean>;
  /**
   * Vrai quand ce `call:join` vient d'un appareil perdant : il n'entre pas dans la salle.
   * Admis sans preuve (`takesOver`) alors qu'un autre appareil du compte tient l'appel,
   * il entre sans le lui prendre (#24484).
   */
  readonly refusesJoin: (claim: CallDeviceClaim) => Promise<boolean>;
  /**
   * #26717 — une jointure admise sans preuve ne s'annonce pas au pair quand un autre
   * appareil du compte tient l'appel, prouvé présent dans la salle : l'annonce ferait
   * renégocier un média qui marche. Passé `LOSING_DEVICE_WINDOW_MS`, la jointure est
   * tenue pour un geste et s'annonce, aucun client ne posant encore `takeOver` (#26715).
   */
  readonly joinsBesideHolder: (seat: CallDeviceSeat) => Promise<boolean>;
  /** Vrai quand ce `call:end` / `call:leave` vient d'un appareil perdant (#26202) : il ne coupe rien. */
  readonly refusesHangup: (seat: CallDeviceSeat) => Promise<boolean>;
  /**
   * #26247 — `seat` reprend l'appel aux sockets `from` du même compte : la tenue
   * lui passe (l'initiateur compris), quel que soit le temps écoulé.
   */
  readonly takeOver: (seat: Pick<CallDeviceClaim, 'io' | 'callId' | 'userId' | 'socketId'>, from: ReadonlyArray<string>) => Promise<void>;
  /** Vrai quand l'appel a été repris à cette socket, au su de ce nœud : sa sortie se dit comme une reprise. */
  readonly wasTakenFrom: (seat: Pick<CallDeviceClaim, 'callId' | 'userId' | 'socketId'>) => boolean;
  /** Le battement de cœur du détenteur repousse l'expiration de sa tenue. */
  readonly beat: (beat: Pick<CallDeviceClaim, 'callId' | 'userId' | 'socketId'>) => Promise<void>;
  /**
   * L'appel s'est terminé pour tous : ses tenues sont effacées, quel que soit le
   * nœud qui les a posées. Participants illisibles ou magasin muet : ce qui
   * reste expire seul en `CALL_DEVICE_HOLD_TTL_SECONDS`.
   */
  readonly forgetCall: (callId: string) => void;
};

/** Les comptes d'un appel, tels que les clés de tenue les nomment (le participant pour un anonyme). */
export async function participantUserIds(
  prisma: Pick<PrismaClient, 'callParticipant'>,
  callId: string
): Promise<ReadonlyArray<string>> {
  const rows = await prisma.callParticipant.findMany({
    where: { callSessionId: callId },
    select: { participantId: true, participant: { select: { userId: true } } },
  });
  return rows.map((row) => row.participant?.userId || row.participantId);
}

const parseHold = (raw: string): CallHold | null => {
  try {
    const value = JSON.parse(raw) as Partial<CallHold>;
    return typeof value.holder === 'string' && typeof value.claimedAt === 'number'
      ? {
          holder: value.holder,
          claimedAt: value.claimedAt,
          losers: Array.isArray(value.losers) ? value.losers : null,
          ...(Array.isArray(value.dispossessed) ? { dispossessed: value.dispossessed } : {}),
          ...(typeof value.chosen?.device === 'string' && typeof value.chosen.at === 'number' ? { chosen: value.chosen } : {}),
          ...(typeof value.cut?.socket === 'string' && typeof value.cut.device === 'string' ? { cut: value.cut } : {}),
        }
      : null;
  } catch {
    return null;
  }
};

const toStored = (raw: string | null): Stored | null => {
  const hold = raw === null ? null : parseHold(raw);
  return raw !== null && hold ? { raw, hold } : null;
};

const remember = <T>(map: Map<string, T>, key: string, value: T): void => {
  map.set(key, value);
  if (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value as string);
};

/** #26714 — qui devient détenteur sort des dépossédés, quel que soit le chemin. */
const heldBy = (hold: CallHold, socketId: string): CallHold => ({
  ...hold,
  holder: socketId,
  ...(hold.dispossessed ? { dispossessed: hold.dispossessed.filter((id) => id !== socketId) } : {}),
});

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
  options: {
    readonly store?: CallDeviceStore;
    readonly now?: () => number;
    readonly participantsOf?: (callId: string) => Promise<ReadonlyArray<string>>;
  } = {}
): CallDeviceHolders {
  const { store = getCacheStore(), now = Date.now, participantsOf } = options;
  /** Ce que ce nœud a lu ou décidé en dernier : fait foi quand le magasin ne répond pas. */
  const known = new Map<string, Known>();
  /** Désignations que le magasin n'a pas prises : il les reçoit à son retour, il ne les efface pas. */
  const unsynced = new Set<string>();
  /** Échéance des absences de tenue lues, et lectures de candidats en vol : une rafale ICE ne lit qu'une fois. */
  const absent = new Map<string, number>();
  const lookups = new Map<string, Promise<Stored | null | undefined>>();
  const beats = new Map<string, number>();
  const keyOf = (claim: Pick<CallDeviceClaim, 'callId' | 'userId'>) => `call:device-holder:${claim.callId}:${claim.userId}`;

  const warn = (message: string, claim: Pick<CallDeviceClaim, 'callId' | 'userId'>, error: unknown) =>
    logger.warn(message, { callId: claim.callId, userId: claim.userId, error });

  const keep = (key: string, hold: CallHold, raw: string | null): void => {
    remember(known, key, { raw, hold });
    absent.delete(key);
  };

  /** Décidé sans le magasin : retenu ici, à recopier. */
  const keepUnwritten = (key: string, hold: CallHold, raw: string | null = known.get(key)?.raw ?? null): void => {
    keep(key, hold, raw);
    mark(unsynced, key);
  };

  /** Bornée : Redis muet, ce nœud répond de ses propres sockets (#26465). */
  const listing = async (claim: CallDeviceSeat, room: string): Promise<ClusterRoomRead<ListedSocket> | null> => {
    try {
      return await clusterRoomSockets(claim.io, room);
    } catch (error) {
      warn('📞 #25742 — socket listing failed', claim, error);
      return null;
    }
  };

  const socketsIn = async (claim: CallDeviceSeat, room: string): Promise<ReadonlyArray<ListedSocket> | null> =>
    (await listing(claim, room))?.sockets ?? null;

  /** Une liste non prouvée ne désigne personne : `losesTo` juge alors sur la date de connexion. */
  const losersOf = async (claim: CallDeviceClaim): Promise<ReadonlyArray<string> | null> => {
    const read = await listing(claim, ROOMS.user(claim.userId));
    return read?.proven ? read.sockets.map((s) => s.id).filter((id) => id !== claim.socketId) : null;
  };

  /**
   * Le magasin revenu reçoit ce qu'il n'a pas pris : la clé vide, ou restée à la
   * valeur que la mémoire avait remplacée. Toute autre valeur vient d'un autre
   * nœud et fait foi.
   */
  const resync = async (key: string, hold: CallHold, current: string | null): Promise<Stored | null> => {
    const raw = JSON.stringify(hold);
    const written = current === null
      ? await store.setnxStrict(key, raw, CALL_DEVICE_HOLD_TTL_SECONDS)
      : await store.advanceStrict(key, current, raw, CALL_DEVICE_HOLD_TTL_SECONDS);
    return written ? { raw, hold } : toStored(await store.getStrict(key));
  };

  /** `undefined` : le magasin ne répond pas. */
  const read = async (claim: Pick<CallDeviceClaim, 'callId' | 'userId'>): Promise<Stored | null | undefined> => {
    const key = keyOf(claim);
    const before = known.get(key);
    try {
      const raw = await store.getStrict(key);
      const unwritten = unsynced.has(key) ? known.get(key) : undefined;
      const stored = unwritten && (raw === null || raw === unwritten.raw)
        ? await resync(key, unwritten.hold, raw)
        : toStored(raw);
      unsynced.delete(key);
      if (!stored) {
        // Ce nœud a désigné pendant la lecture : l'absence lue est plus ancienne que sa décision.
        if (known.get(key) === before) known.delete(key);
        return null;
      }
      keep(key, stored.hold, stored.raw);
      return stored;
    } catch (error) {
      warn('📞 #26106 — call device hold unreadable', claim, error);
      return undefined;
    }
  };

  const readOnce = (claim: CallDeviceClaim): Promise<Stored | null | undefined> => {
    const key = keyOf(claim);
    const pending = lookups.get(key);
    if (pending) return pending;
    const lookup = read(claim).finally(() => {
      if (lookups.get(key) === lookup) lookups.delete(key);
    });
    lookups.set(key, lookup);
    return lookup;
  };

  const replace = async (claim: Pick<CallDeviceClaim, 'callId' | 'userId'>, from: string, hold: CallHold): Promise<boolean> => {
    const raw = JSON.stringify(hold);
    const moved = await store.advanceStrict(keyOf(claim), from, raw, CALL_DEVICE_HOLD_TTL_SECONDS);
    if (moved) keep(keyOf(claim), hold, raw);
    return moved;
  };

  /** Échec de lecture de la salle ⇒ faux : un appel n'est jamais refusé sur un doute. */
  const losesTo = async (claim: CallDeviceSeat, hold: CallHold, room: string): Promise<boolean> => {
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

  const wasTakenFrom = (seat: Pick<CallDeviceClaim, 'callId' | 'userId' | 'socketId'>): boolean => {
    const hold = known.get(keyOf(seat))?.hold;
    return hold?.holder !== seat.socketId && hold?.dispossessed?.includes(seat.socketId) === true;
  };

  const handedTo = (hold: CallHold | undefined, socketId: string, from: ReadonlyArray<string>): CallHold =>
    heldBy({
      holder: socketId,
      claimedAt: hold?.claimedAt ?? now(),
      losers: hold ? hold.losers : [],
      dispossessed: [...new Set([...(hold?.dispossessed ?? []), ...from])].slice(-MAX_DISPOSSESSED),
      ...(hold?.chosen ? { chosen: hold.chosen } : {}),
      ...(hold?.cut ? { cut: hold.cut } : {}),
    }, socketId);

  /** Un autre appareil tient l'appel dans `room`. Salle illisible : on le croit présent, rien ne se reprend sur un doute. */
  const heldElsewhere = async (claim: CallDeviceSeat, hold: CallHold, room: string): Promise<boolean> => {
    if (hold.holder === claim.socketId) return false;
    const present = await socketsIn(claim, room);
    return present === null || present.some((s) => s.id === hold.holder);
  };

  /** Un appareil dépossédé ne coupe ni ne signale rien tant que celui qui a repris l'appel est là. */
  const dispossessedBy = async (claim: CallDeviceSeat, hold: CallHold): Promise<boolean> => {
    if (hold.holder === claim.socketId || !hold.dispossessed?.includes(claim.socketId)) return false;
    const present = await socketsIn(claim, ROOMS.user(claim.userId));
    return present?.some((s) => s.id === hold.holder) === true;
  };

  /** `fresh` relit le magasin : la reprise a pu se faire sur un autre nœud. Sinon, ce que ce nœud sait. */
  const refusesDispossessed = async (claim: CallDeviceSeat, fresh: boolean): Promise<boolean> => {
    const stored = fresh ? await read(claim) : undefined;
    const hold = stored === undefined ? known.get(keyOf(claim))?.hold : stored?.hold;
    return !!hold && (await dispossessedBy(claim, hold));
  };

  /**
   * Récrit la tenue depuis sa dernière valeur (`null` : rien à écrire) ; une écriture concurrente fait relire, le
   * magasin muet se replie sur ce nœud.
   */
  const rewrite = async (
    seat: Pick<CallDeviceClaim, 'callId' | 'userId' | 'socketId'>,
    change: (current: CallHold | undefined) => CallHold | null,
    attempt = 1
  ): Promise<void> => {
    const key = keyOf(seat);
    const stored = await read(seat);
    const hold = change(stored === undefined ? known.get(key)?.hold : stored?.hold);
    if (!hold) return;
    if (stored === undefined) return keepUnwritten(key, hold);
    try {
      if (stored) {
        if (await replace(seat, stored.raw, hold)) return;
      } else {
        const raw = JSON.stringify(hold);
        if (await store.setnxStrict(key, raw, CALL_DEVICE_HOLD_TTL_SECONDS)) return keep(key, hold, raw);
      }
    } catch (error) {
      warn('📞 #26247 — call device hold not taken over', seat, error);
      return keepUnwritten(key, hold, stored?.raw ?? null);
    }
    if (attempt >= MAX_WRITE_ATTEMPTS) return keepUnwritten(key, hold);
    return rewrite(seat, change, attempt + 1);
  };

  const takeOver = async (
    seat: Pick<CallDeviceClaim, 'io' | 'callId' | 'userId' | 'socketId'>,
    from: ReadonlyArray<string>
  ): Promise<void> => {
    if (from.length > 0) return rewrite(seat, (current) => handedTo(current, seat.socketId, from));
    // Personne à écarter : seul un dépossédé dont le repreneur est PROUVÉ parti reprend la tenue (#26714).
    // L'éviction est locale : un repreneur sur un autre nœud n'est pas écarté, et compte illisible ⇒ rien ne bouge.
    const account = await socketsIn(seat, ROOMS.user(seat.userId));
    if (!account) return;
    await rewrite(seat, (current) => current?.dispossessed?.includes(seat.socketId)
      && (current.holder === seat.socketId || !account.some((s) => s.id === current.holder))
      ? handedTo(current, seat.socketId, from)
      : null);
  };

  const noteCut = (seat: CallDeviceReturn): Promise<void> =>
    rewrite(seat, (current) =>
      current?.holder === seat.socketId ? { ...current, cut: { socket: seat.socketId, device: deviceSignatureOf(seat.handshake) } } : null);

  /**
   * Le geste retient l'appareil qui a coupé en tenant l'appel (ou que le choix d'avant écartait) s'il est ENCORE
   * absent : revenu avant le geste, il en a été écarté connecté, et sa prochaine jointure sans marque peut être un
   * geste (#9223). Compte illisible : personne n'est retenu.
   */
  const choose = async (seat: CallDeviceReturn): Promise<void> => {
    const device = deviceSignatureOf(seat.handshake);
    const account = await socketsIn(seat, ROOMS.user(seat.userId));
    const away = (candidate: string | undefined): candidate is string =>
      candidate !== undefined && candidate !== device && account !== null
      && !account.some((s) => s.id !== seat.socketId && deviceSignatureOf(s.handshake) === candidate);
    await rewrite(seat, (current) => {
      const revenant = current?.cut?.device ?? current?.chosen?.over;
      const { cut: _consumed, ...hold } = handedTo(current, seat.socketId, []);
      return { ...hold, chosen: { device, at: now(), ...(away(revenant) ? { over: revenant } : {}) } };
    });
  };

  const refusesReturn = async (seat: CallDeviceReturn & { readonly mediaConnectionKept?: boolean }): Promise<boolean> => {
    const stored = await read(seat);
    const held = stored === undefined ? known.get(keyOf(seat))?.hold : stored?.hold;
    const chosen = held?.chosen;
    const born = seat.handshake?.issued;
    const device = deviceSignatureOf(seat.handshake);
    if (!chosen || born === undefined || born <= chosen.at || device === chosen.device) return false;
    if (seat.mediaConnectionKept !== true && device !== chosen.over) return false;
    // Reconnu, et non déclaré : seule la PREMIÈRE jointure d'une socket est sa rejointe de reconnexion ; la suivante
    // peut être le geste d'un client qui ne marque pas les siens (iOS « Rejoindre », #9223) : elle signale de nouveau.
    if (seat.mediaConnectionKept !== true && held?.dispossessed?.includes(seat.socketId)) {
      await rewrite(seat, (current) => current
        ? { ...current, dispossessed: (current.dispossessed ?? []).filter((id) => id !== seat.socketId) }
        : null);
      return false;
    }
    // Présence PROUVÉE de l'appareil choisi, parmi les sockets de CE compte : salle illisible, rien n'est refusé.
    const account = await socketsIn(seat, ROOMS.user(seat.userId));
    const inCall = await socketsIn(seat, ROOMS.call(seat.callId));
    const here = new Set(account?.map((s) => s.id));
    if (!inCall?.some((s) => s.id !== seat.socketId && here.has(s.id) && deviceSignatureOf(s.handshake) === chosen.device)) return false;
    await rewrite(seat, (current) => {
      const hold = current ?? { holder: seat.socketId, claimedAt: now(), losers: [] };
      return { ...hold, dispossessed: [...(hold.dispossessed ?? []), seat.socketId].slice(-MAX_DISPOSSESSED) };
    });
    logger.info('📞 #26712 — returning device kept out of a call taken over elsewhere', {
      callId: seat.callId, userId: seat.userId, socketId: seat.socketId
    });
    return true;
  };

  /** Ce que ce nœud sait déjà admet sans aller au magasin : les candidats ICE du détenteur n'attendent jamais Redis. */
  const surelyAdmitted = (claim: CallDeviceSeat): boolean => {
    const hold = known.get(keyOf(claim))?.hold;
    if (!hold || claim.onRing || wasTakenFrom(claim)) return false;
    return now() - hold.claimedAt > LOSING_DEVICE_WINDOW_MS || (hold.losers !== null && !hold.losers.includes(claim.socketId));
  };

  const refuses = async (claim: CallDeviceSeat, hold: CallHold, room: string): Promise<boolean> => {
    if (!(await losesTo(claim, hold, room))) return false;
    logger.info('📞 #25742 — losing device kept out of an answered call', {
      callId: claim.callId, userId: claim.userId, socketId: claim.socketId, holderSocketId: hold.holder
    });
    return true;
  };

  /** Le magasin ne répond pas : ce nœud désigne seul, sur ce qu'il sait, comme avant #26106. */
  const refusesInMemory = async (claim: CallDeviceClaim, room: string, claimIfFree: boolean): Promise<boolean> => {
    const key = keyOf(claim);
    const hold = known.get(key)?.hold;
    if (hold) {
      if (await refuses(claim, hold, room)) return true;
      const latest = known.get(key)?.hold ?? hold;
      if (latest.holder !== claim.socketId) keepUnwritten(key, heldBy(latest, claim.socketId));
      return false;
    }
    if (!claimIfFree) return false;
    const claimed: CallHold = { holder: claim.socketId, losers: null, claimedAt: now() };
    keepUnwritten(key, claimed);
    const losers = await losersOf(claim);
    if (losers && known.get(key)?.hold.holder === claim.socketId) keepUnwritten(key, { ...claimed, losers });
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
    keep(key, hold, raw);
    const losers = await losersOf(claim);
    if (losers) {
      await replace(claim, raw, { ...hold, losers }).catch((error) => {
        warn('📞 #26106 — losing devices not listed', claim, error);
        keepUnwritten(key, { ...hold, losers }, raw);
      });
    }
    return 'claimed';
  };

  /** Vrai quand l'appareil est admis : il devient le détenteur. */
  const admits = async (claim: CallDeviceClaim, stored: Stored, room: string, attempt = 1): Promise<boolean> => {
    if (await refuses(claim, stored.hold, room)) return false;
    if (stored.hold.holder === claim.socketId) return true;
    const moved = heldBy(stored.hold, claim.socketId);
    try {
      if (await replace(claim, stored.raw, moved)) return true;
    } catch (error) {
      warn('📞 #26106 — call device hold not moved', claim, error);
      keepUnwritten(keyOf(claim), moved, stored.raw);
      return true;
    }
    const current = await read(claim);
    if (current === undefined || attempt >= MAX_WRITE_ATTEMPTS) return !(await refusesInMemory(claim, room, false));
    return current === null || admits(claim, current, room, attempt + 1);
  };

  return {
    refusesAnswer: async (claim) => {
      // Une réponse d'un appareil dépossédé ne reprend rien : reprendre, c'est rejoindre (#26247).
      if (claim.userId === claim.initiatorId) return refusesDispossessed(claim, true);
      const room = ROOMS.user(claim.userId);
      absent.delete(keyOf(claim));
      lookups.delete(keyOf(claim));
      if (!claim.alreadyAnswered) {
        const claimed = await claimFirst(claim);
        if (claimed === 'claimed') return false;
        if (claimed === 'unavailable') return refusesInMemory(claim, room, true);
      }
      const stored = await read(claim);
      if (await refusesDispossessed(claim, false)) return true;
      if (stored === undefined) return refusesInMemory(claim, room, !claim.alreadyAnswered);
      return stored ? !(await admits(claim, stored, room)) : false;
    },
    refusesSignal: async (claim) => {
      // Un candidat ICE s'en tient à ce que ce nœud sait ; une offre relit, la reprise a pu se faire sur un autre nœud (#26247).
      if (claim.userId === claim.initiatorId) return refusesDispossessed(claim, !claim.candidate);
      if (claim.candidate && surelyAdmitted(claim)) return false;
      const key = keyOf(claim);
      if (claim.candidate && !known.has(key) && (absent.get(key) ?? 0) > now()) return false;
      const stored = await (claim.candidate ? readOnce(claim) : read(claim));
      if (stored === null && !known.has(key)) remember(absent, key, now() + ABSENT_HOLD_KEPT_MS);
      const hold = stored === undefined ? known.get(key)?.hold : stored?.hold;
      return !!hold && ((await dispossessedBy(claim, hold)) || (await losesTo(claim, hold, ROOMS.user(claim.userId))));
    },
    takeOver,
    choose,
    noteCut,
    refusesReturn,
    wasTakenFrom,
    refusesHangup: async (seat) => {
      // Toujours lu : une reprise a pu se faire sur un autre nœud (#26247), et un raccroché est rare.
      const stored = await read(seat);
      const hold = stored === undefined ? known.get(keyOf(seat))?.hold : stored?.hold;
      return !!hold && ((await dispossessedBy(seat, hold)) || (await refuses(seat, hold, ROOMS.user(seat.userId))));
    },
    refusesJoin: async (claim) => {
      if (claim.userId === claim.initiatorId) return false;
      const room = ROOMS.call(claim.callId);
      const stored = await read(claim);
      const hold = stored === undefined ? known.get(keyOf(claim))?.hold : stored?.hold;
      // #24484 — sonner en retard n'est pas reprendre : sans preuve, le détenteur présent garde l'appel.
      if (hold && !claim.takesOver && (await heldElsewhere(claim, hold, room))) return refuses(claim, hold, room);
      if (stored === undefined) return refusesInMemory(claim, room, false);
      return !!stored && !(await admits(claim, stored, room));
    },
    joinsBesideHolder: async (seat) => {
      const stored = await read(seat);
      const hold = stored === undefined ? known.get(keyOf(seat))?.hold : stored?.hold;
      if (!hold || hold.holder === seat.socketId || now() - hold.claimedAt > LOSING_DEVICE_WINDOW_MS) return false;
      // Présence PROUVÉE : salle illisible, l'arrivée s'annonce.
      const present = await socketsIn(seat, ROOMS.call(seat.callId));
      return present?.some((s) => s.id === hold.holder) === true;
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
      const failed = (error: unknown) => logger.warn('📞 #26106 — call device hold not deleted', { callId, error });
      const erase = (key: string) => {
        known.delete(key);
        unsynced.delete(key);
        absent.delete(key);
        store.del(key).catch(failed);
      };
      [...new Set([...known.keys(), ...unsynced])].filter((key) => key.startsWith(prefix)).forEach(erase);
      if (!participantsOf) return;
      Promise.resolve()
        .then(() => participantsOf(callId))
        .then((userIds) => userIds.forEach((userId) => erase(`${prefix}${userId}`)))
        .catch(failed);
    },
  };
}

/** L'appareil perdant sort de la salle et apprend, seul, que l'appel est pris — ou repris (`takenOver`, #26247). */
export function dismissLosingDevice(
  socket: { readonly leave: (room: string) => unknown; readonly emit: MeeshySocket['emit'] },
  callId: string,
  { takenOver }: { readonly takenOver?: boolean } = {}
): void {
  socket.leave(ROOMS.call(callId));
  const event: CallAlreadyAnsweredEvent = takenOver ? { callId, takenOver: true } : { callId };
  socket.emit(SERVER_EVENTS.CALL_ALREADY_ANSWERED, event);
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
