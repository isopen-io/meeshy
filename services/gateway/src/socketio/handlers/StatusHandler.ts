/**
 * Status Handler
 * Gère les événements de statut utilisateur (typing indicators)
 *
 * Unified Participant model: display names are resolved from Participant
 * for anonymous users, from User for registered users.
 */

import type { MeeshySocket as Socket } from '../typed-socket';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { StatusService } from '../../services/StatusService';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { getConnectedUser, normalizeConversationId, type SocketUser } from '../utils/socket-helpers';
import {
  resolveParticipant,
  resolveMembershipDenialReason,
  type MembershipDenialReason,
} from '../utils/participant-resolver';
import type { TypingEvent } from '@meeshy/shared/types/socketio-events';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { validateSocketEvent } from '../../middleware/validation.js';
import { SocketTypingSchema } from '../../validation/socket-event-schemas.js';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { scanActiveParticipants } from '../conversationAudienceRooms';
import {
  conversationRoomOccupantKeys,
  OCCUPANT_READ_DEADLINE_MS,
  type ConversationRoomOccupants,
} from '../conversationRoomOccupants';
import {
  anotherDeviceIsTyping,
  noteTypingCleared,
  noteTypingIn,
  noteTypingStopped,
  TYPING_PEER_READ_DEADLINE_MS,
  type TypingCarrier,
  type TypingDeviceIO,
  type TypingPeerDevices,
} from '../typingDeviceRegistry';

import { guardedInterval } from '../../utils/guarded-timer.js';
import { createEndToEndRegimeReader } from '../../services/e2ee/e2ee-signal-channel';
import { TypingAnnounceThrottle } from './typingAnnounceThrottle';
import { TypingVerbQueue } from './typingVerbQueue';
import { TypingIdentityCache } from './typingIdentityCache';
import { TypingDeniedCache } from './typingDeniedCache';
import { burstOfAnotherDevice, rememberShown, roomsLeftOutOfRetraction, shownBy, shownToBlood, type ActiveTyper, type ShownAudience } from './typingRetraction';
import { expireConversationRooms } from '../conversationRooms';
import { socketStillAlive } from '../utils/socketStillAlive';
import { bloodTypingRooms, reachOfTyping, widerTypingReach, type TypingReach, type TypingTargets } from '../typingBloodAudience';

/**
 * #20990 — ce que la lecture de l'audience de frappe REND, y compris quand elle
 * n'a rien prouvé.
 *
 * Un `string[]` ne savait dire que « voici les sockets à taire », et une
 * lecture tombée s'y écrasait en `[]` — indiscernable de « personne n'est
 * refusé », donc une DIFFUSION à des lecteurs que la loi refuse. Un type SOMME
 * sépare les deux phrases, et le compilateur oblige chaque appelant à répondre
 * à la seconde.
 *
 * L'arbitrage est fail-CLOSED aux DEUX polarités — `typing:start` comme
 * `typing:stop` — et il est mesuré, pas supposé : retenir un `stop` laisserait
 * une pastille « écrit… » fantôme, mais les TROIS clients la périment seuls au
 * bout de 15 secondes (web `TYPING_SAFETY_TIMEOUT_MS`, iOS
 * `typingSafetyTimeout`, Android `ChatViewModel.TYPING_TIMEOUT_MS` = 5 s pour
 * l'écran de conversation, `TYPING_SAFETY_TIMEOUT_MS` pour la liste). Le pire cas d'un
 * refus est donc BORNÉ à 15 s ; celui d'une fuite de frappe vers un lecteur que
 * le cercle refuse ne l'est pas.
 *
 * **#21081 — ce que l'exclusion NOMME a changé, et c'est la moitié du
 * correctif.** Elle portait des `socket.id`, lus dans `userSockets` : une carte
 * de PROCESSUS, donc muette sur les sockets des autres nœuds. Elle porte
 * désormais des ROOMS PERSONNELLES (`ROOMS.user(clé)`), que le redis-adapter
 * publie avec la diffusion et que chaque nœud résout CHEZ LUI — l'idiome
 * node-indépendant mesuré en multi-nœuds par `readershipAudienceRooms.ts`.
 * Exclure par room ne demande de connaître AUCUN connecté, et une room sans
 * socket n'a aucun effet : l'exclusion peut donc nommer un refusé hors ligne
 * sans conséquence, là où un `socket.id` devait être connu pour être cité.
 */
type TypingAudienceVerdict =
  | { readonly kind: 'broadcast'; readonly exceptRooms: readonly string[]; readonly admittedUserIds: readonly string[]; readonly shown?: ShownAudience }
  | { readonly kind: 'withhold'; readonly cause: 'scan-incomplete' | 'occupants-unproven' };

/**
 * #21083 — ce que la ligne de participation du FRAPPEUR PROUVE, et qui décide
 * LAQUELLE des deux lois gouverne sa frappe.
 *
 * Trois états, parce que trois phrases :
 *
 * | ligne | ce que ça veut dire | la loi |
 * |---|---|---|
 * | présente, `userId` posé | frappeur inscrit et vivant | cercles (`dm.typing`, #14107 MSG-05) |
 * | présente, `userId` nul | invité de lien — il n'a PAS de cercle | blocage seul |
 * | ABSENTE | **on ne sait pas** | cercles, fail-CLOSED |
 *
 * Les deux derniers s'écrasaient sur un seul booléen
 * (`participants.some((p) => p.userId === userId)`), et c'est l'ABSENCE qui
 * héritait du régime le plus PERMISSIF : un frappeur inscrit dont la ligne
 * cesse d'être active en cours de rafale — retiré, parti — voyait son
 * `typing:stop` calculé sous le blocage seul, et son identité partait vers des
 * lecteurs que `dm.typing` refuse.
 *
 * **La forme à trois états ne suffisait pas : la troisième réponse était
 * INATTEIGNABLE.** La borne nommait les lignes par
 * `{ userId: { in: boundedKeys } }` et `Participant.userId` est NUL pour tout
 * invité de lien, donc sa ligne ne pouvait pas revenir ; la projection ne
 * ramenait pas `id` non plus. Poser ce verdict sur la lecture inchangée aurait
 * classé TOUT invité en `'unproven'`, donc sous une loi qui ne nomme personne
 * pour un `Participant.id` — une fuite bornée échangée contre une panne
 * générale. Un verdict plus riche posé sur une lecture qui n'a que deux
 * réponses ne fait que RENOMMER l'ambiguïté.
 *
 * La polarité se lit au site d'appel, et elle est STRUCTURELLE : seul
 * `'link-guest'`, c'est-à-dire un invité PROUVÉ, obtient la loi faible. Toute
 * autre réponse — y compris une réponse qu'on n'a pas — passe par les cercles.
 */
type TyperParticipation = 'registered' | 'link-guest' | 'unproven';

/** La projection que la lecture d'audience EXIGE pour pouvoir répondre. */
type TypingAudienceRow = { readonly id: string; readonly userId: string | null };

/**
 * Le verdict, lu sur les lignes rendues — jamais sur `SocketUser.isAnonymous`.
 *
 * #20990 avait instruit et REFUSÉ la source gratuite : les deux divergent dès
 * que le frappeur manque à `connectedUsers`, et le repli y suppose soit un
 * cercle là où il n'y en a pas, soit l'inverse. Ce qui était mal interprété
 * n'était pas la source du fait, c'était l'ABSENCE de la ligne.
 *
 * L'ordre des deux questions n'est pas indifférent : la colonne `userId` répond
 * la PREMIÈRE, pour qu'une collision d'identifiants entre un `User.id` et un
 * `Participant.id` ne puisse jamais rétrograder un inscrit en invité.
 */
function typerParticipationOf(
  participants: ReadonlyArray<TypingAudienceRow>,
  typerKey: string,
): TyperParticipation {
  // Le paramètre s'appelle `participants` à dessein : `caller-keyed-door-sweep`
  // relève les prédicats d'identité écrits sur ce nom, et extraire la loi dans
  // une unité nommée lui aurait fait PERDRE DE VUE un site qu'il publie
  // (`StatusHandler.ts#prédicat/source-introuvable`). Un balayage qui perd un
  // site de vue n'est pas la mesure de ce que ce site garde.
  if (participants.some((row) => row.userId === typerKey)) return 'registered';
  if (participants.some((row) => row.id === typerKey && !row.userId)) return 'link-guest';
  return 'unproven';
}

const logger = enhancedLogger.child({ module: 'StatusHandler' });

export interface StatusHandlerDependencies {
  /**
   * #21081 — la porte par laquelle l'audience se lit à l'échelle de la GRAPPE.
   *
   * REQUISE, à la différence de `userSockets` : son absence ne dégraderait pas
   * la loi des cercles, elle la rendrait inapplicable (aucun occupant énuméré
   * ⇒ `'unproven'` ⇒ toute frappe tue). Le compilateur oblige donc le site de
   * montage à la câbler.
   *
   * #23598 — le type est `TypingDeviceIO`, un SUR-ENSEMBLE de
   * `ConversationRoomIO` : la même porte sert les deux lectures de ce
   * gestionnaire (les occupants d'une conversation, et le `socket.data` des
   * autres appareils d'un compte). Un `&` des deux ports aurait fait de `in()`
   * une surcharge ; un sur-ensemble garde UNE porte.
   */
  io: TypingDeviceIO;
  prisma: PrismaClient;
  statusService: StatusService;
  privacyPreferencesService: PrivacyPreferencesService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  /** userId → connected socket ids (multi-device). Optional for back-compat; defaults to empty. */
  userSockets?: Map<string, Set<string>>;
  /**
   * Le cache d'identité (#24542). Facultatif — le handler en construit un sur
   * son `prisma` — et injectable pour UNE raison écrite : la minuterie de ménage
   * reste chez le handler parce qu'elle sert AUSSI l'étranglement (#23991), donc
   * c'est ici, et nulle part ailleurs, que se prouve qu'elle balaie bien les
   * deux. Sans cette couture, aucun témoin ne distingue une éviction PÉRIODIQUE
   * d'une expiration constatée à la lecture : le cache borné périme de lui-même
   * sur un `get`, si bien qu'une minuterie débranchée rendrait exactement les
   * mêmes réponses — et la rétention ne se verrait nulle part.
   */
  identityCache?: TypingIdentityCache;
  /** Le verdict par paire de la frappe (#14478). Facultatif — le handler en construit un sur son `prisma` — et injectable comme l'identité. */
  deniedCache?: TypingDeniedCache;
}

type BroadcastVerdict = Extract<TypingAudienceVerdict, { kind: 'broadcast' }>;
type TypingVerb = typeof SERVER_EVENTS.TYPING_START | typeof SERVER_EVENTS.TYPING_STOP;

// Mêmes trois libellés que `ConversationHandler.handleConversationJoin` pour
// ces trois motifs — le client affiche `message` tel quel (voir
// `ConversationSocketHandler.handleSocketAccessRevoked` côté iOS).
const MEMBERSHIP_DENIAL_MESSAGE: Record<MembershipDenialReason, string> = {
  not_a_member: 'Vous n\'êtes pas membre de cette conversation',
  banned: 'Vous êtes banni de cette conversation',
  no_longer_member: 'Vous n\'êtes plus membre de cette conversation',
};

export class StatusHandler {
  private io: TypingDeviceIO;
  private prisma: PrismaClient;
  private statusService: StatusService;
  private privacyPreferencesService: PrivacyPreferencesService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private userSockets: Map<string, Set<string>>;
  /** Le nom sous lequel s'affiche un frappeur (#24542) — doctrine : `typingIdentityCache.ts`. */
  private readonly identityCache: TypingIdentityCache;
  /** Le verdict par paire de la frappe (#14478) — doctrine : `typingDeniedCache.ts`. */
  private readonly deniedCache: TypingDeniedCache;
  /** L'ordre d'application des verbes de frappe (#23990) — doctrine : `typingVerbQueue.ts`. */
  private readonly verbQueue = new TypingVerbQueue();
  /** L'étranglement de l'annonce (#23991) — doctrine et clé : `typingAnnounceThrottle.ts`. */
  private readonly throttle = new TypingAnnounceThrottle();
  /**
   * **CETTE CARTE EST PAR PROCESSUS, ET LA QUESTION QU'ELLE SERVAIT NE L'EST
   * PLUS** (#23598, qui solde le constat C8 de l'audit de #21081).
   *
   * L'en-tête de `TypingAudienceVerdict` dit que l'exclusion porte des ROOMS
   * PERSONNELLES, donc qu'elle couvre **la grappe entière**. C'est juste du
   * FILTRE, et cette phrase se relisait trop facilement comme « ce handler est
   * correct en grappe ». Cette carte, et la `userSockets` qu'elle accompagne,
   * restent des `Map` d'INSTANCE.
   *
   * **La CONSÉQUENCE, elle, est fermée.** La
   * SUPPRESSION MULTI-APPAREIL — les deux `anotherIsTyping`, qui taisent un
   * `typing:stop` tant qu'un AUTRE socket du même compte écrit encore — ne
   * voyait que les sockets de CE processus : un second appareil connecté à un
   * autre nœud était invisible, donc un `typing:stop` rétractait une pastille
   * « écrit… » que cet appareil devait encore faire afficher. La question se
   * pose désormais à la GRAPPE (`_anotherDeviceIsTyping`), par le registre
   * jumeau que `_trackTyping` écrit dans `socket.data`
   * (`typingDeviceRegistry.ts`).
   *
   * **Et la carte n'est pas devenue inutile — elle est ce que la panne ne
   * retire pas.** Elle garde ses trois rôles d'origine (l'autorisation, la
   * charge et l'identité de la rétraction, cf. `retractTypingIn`), plus un
   * quatrième : elle répond « oui, un appareil local frappe » sans aucune E/S,
   * donc Redis indisponible ne dégrade jamais le cas mono-nœud — la seule
   * topologie que le dépôt déploie aujourd'hui.
   *
   * **UX, pas confidentialité** : la dégradation en dit moins, pas plus, et les
   * trois clients périment la pastille seuls (15 s). C'est ce qui autorise
   * `unproven` ⇒ rétracter, à l'inverse du fail-CLOSED de
   * `_typingAudienceVerdict`.
   *
   * > « Un invariant annoncé plus fort qu'il n'est vaut moins que pas
   * > d'invariant » (#16800).
   */
  private activeTypers = new Map<string, Array<ActiveTyper>>();
  private typingThrottleCleanupTimer: ReturnType<typeof setInterval> | null = null;
  private rateLimiter = getSocketRateLimiter();
  /** #13142 — le régime lu une fois par conversation : la frappe ne paie pas une lecture par événement. */
  private readonly isEndToEnd: (conversationId: string) => Promise<boolean>;

  constructor(deps: StatusHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.statusService = deps.statusService;
    this.privacyPreferencesService = deps.privacyPreferencesService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.userSockets = deps.userSockets ?? new Map();
    this.isEndToEnd = createEndToEndRegimeReader(this.prisma);
    this.identityCache = deps.identityCache ?? new TypingIdentityCache(this.prisma);
    this.deniedCache = deps.deniedCache ?? new TypingDeniedCache(this.prisma);
    this.typingThrottleCleanupTimer = guardedInterval({ name: 'typing-throttle-eviction', everyMs: 30_000, logger, run: () => this._evictStale() });
    if (this.typingThrottleCleanupTimer.unref) this.typingThrottleCleanupTimer.unref();
  }

  destroy(): void {
    if (this.typingThrottleCleanupTimer !== null) {
      clearInterval(this.typingThrottleCleanupTimer);
      this.typingThrottleCleanupTimer = null;
    }
  }

  private _evictStale(): void {
    this.throttle.evictStale();
    this.identityCache.evictExpired();
    this.deniedCache.evictExpired();
  }

  invalidateIdentityCache(userId: string): void {
    this.identityCache.invalidate(userId);
  }

  clearTypingThrottle(userId: string): void {
    this.throttle.forgetUser(userId);
  }

  /**
   * Broadcast `typing:stop` for every conversation this socket was actively
   * typing in, then clean up tracking state.
   *
   * `otherSocketIds` — when the disconnecting user still has other connected
   * sockets, pass their IDs here. For each conversation this socket was typing
   * in, if at least one other socket for the same user is ALSO tracked as
   * typing in that conversation the stop broadcast is suppressed: the user is
   * still present and typing on another device, so clients must not clear the
   * indicator prematurely.
   */
  async handleSocketDisconnecting(
    socketId: string,
    broadcastFn: (
      room: string,
      event: typeof SERVER_EVENTS.TYPING_STOP,
      data: TypingEvent,
      /**
       * #21081 — des noms de ROOM (`ROOMS.user(clé)`), plus des `socket.id`.
       * Le paramètre a changé de SENS sans changer de type : `except` accepte
       * les deux, et c'est précisément ce qui rendait la substitution muette au
       * compilateur. Son nom est donc la seule chose qui le dise.
       */
      exceptRooms?: string[]
    ) => void,
    otherSocketIds?: ReadonlySet<string>,
    /**
     * #23598 — la socket qui PART, quand l'appelant la tient.
     *
     * Elle sert à vider son registre de frappe AVANT la boucle, et cela ferme
     * un cas que la lecture de grappe ouvrirait sinon : pendant
     * `disconnecting`, la socket est encore dans ses rooms et son sac porte
     * encore sa frappe. **Deux appareils du même compte qui partent en même
     * temps se verraient donc frapper l'un l'autre, et se tairaient tous les
     * deux** — une pastille fantôme bornée à 15 s, mais un symptôme NEUF que ce
     * lot aurait introduit. S'exclure soi-même de la lecture (`exceptSocketId`)
     * ne suffit pas : c'est le pair qui nous lit.
     *
     * Facultative parce qu'elle ne garde rien de plus que ce cas-là : sans
     * elle, le comportement est celui d'avant ce lot, jamais pire.
     */
    departing?: TypingCarrier
  ): Promise<void> {
    const typers = this.activeTypers.get(socketId);
    if (departing) noteTypingCleared(departing);
    // Partagée par toutes les conversations de ce départ : une seule lecture de
    // grappe, quel que soit le nombre de pastilles à rétracter (#23598).
    const peerCache = new Map<string, Promise<TypingPeerDevices>>();
    try {
      if (typers && typers.length > 0) {
        for (const typer of typers) {
          const { conversationId, userId, username, displayName, reach } = typer;
          // Per-conversation isolation: a transient DB failure in the
          // blocked-viewer lookup (or a throwing broadcast) for ONE conversation
          // must not abort the loop — the socket's other typing conversations
          // must still receive their typing:stop, and cleanup below must always
          // run. Mirrors the try/catch in handleTypingStart / handleTypingStop.
          try {
            // #23598 — la question porte sur la GRAPPE. `otherSocketIds` reste
            // le savoir LOCAL (il est passé par l'appelant, qui tient
            // `userSockets`), et il décide seul quand il répond « oui ».
            const anotherIsTyping = await this._anotherDeviceIsTyping({
              userId,
              conversationId,
              exceptSocketId: socketId,
              localSocketIds: otherSocketIds,
              peerCache,
            });
            if (anotherIsTyping) continue;
            const typingEvent: TypingEvent = { userId, username, displayName, conversationId, isTyping: false };
            const verdict = await this._retractionVerdict(typer);
            if (verdict.kind === 'withhold') {
              logger.warn('typing:stop withheld on disconnect — audience unproven', { userId, conversationId, cause: verdict.cause });
              continue;
            }
            const targets = await this._typingTargets(reach, userId, conversationId, verdict);
            if (targets.kind === 'blood') {
              targets.rooms.forEach((room) => broadcastFn(room, SERVER_EVENTS.TYPING_STOP, typingEvent));
              continue;
            }
            const exceptRooms = targets.exceptRooms;
            broadcastFn(targets.room, SERVER_EVENTS.TYPING_STOP, typingEvent, exceptRooms.length > 0 ? [...exceptRooms] : undefined);
          } catch (error) {
            logger.error('typing:stop broadcast on disconnect failed', { error, socketId, conversationId });
          }
        }
      }
    } finally {
      // Cleanup MUST run even if the loop threw: this handler is fired
      // fire-and-forget (`void ...`) with no .catch at the call site, so an
      // escaping rejection surfaces as a false "unhandled rejection" crash, and
      // a skipped delete leaks the socket's activeTypers entry (memory) while
      // peers keep a phantom "typing…" indicator for a user who has left.
      if (typers && typers.length > 0) {
        this.activeTypers.delete(socketId);
      }
      const userIdOrToken = this.socketToUser.get(socketId);
      if (userIdOrToken) {
        this.clearTypingThrottle(userIdOrToken);
      }
    }
  }

  private _trackTyping(socket: TypingCarrier, typer: ActiveTyper): void {
    const existing = this.activeTypers.get(socket.id) ?? [];
    const previous = existing.find(t => t.conversationId === typer.conversationId)
      ?? burstOfAnotherDevice(this.activeTypers, this.userSockets.get(typer.userId), typer.conversationId);
    const filtered = existing.filter(t => t.conversationId !== typer.conversationId);
    this.activeTypers.set(socket.id, [...filtered, { ...typer, reach: widerTypingReach(previous?.reach, typer.reach), shown: previous?.shown }]);
    // #23598 — le MÊME site écrit les deux exemplaires, et c'est ce qui rend
    // leur divergence structurellement impossible. La carte est l'index de CE
    // processus (elle porte aussi l'identité et la charge de la rétraction) ;
    // le sac de la socket est ce que les AUTRES nœuds peuvent lire.
    noteTypingIn(socket, typer.conversationId);
  }

  private async _retractionVerdict({ userId, conversationId, reach, shown }: ActiveTyper): Promise<TypingAudienceVerdict> {
    if (!shown || reach !== 'room') return this._typingAudienceVerdict(userId, conversationId);
    const occupants = await this._occupants(userId, conversationId);
    if (occupants.kind === 'unproven') return { kind: 'withhold', cause: 'occupants-unproven' };
    const exceptRooms = await roomsLeftOutOfRetraction({
      typerId: userId, occupantKeys: occupants.keys, shown, deniedAmong: (ids) => this._typingDeniedAmong(userId, ids),
    });
    return { kind: 'broadcast', exceptRooms, admittedUserIds: [] };
  }

  /** #25240 — où part un verbe de frappe : la room de conversation, ou les seuls Sangs. Doctrine : `typingBloodAudience.ts`. */
  private async _typingTargets(reach: TypingReach, userId: string, conversationId: string, verdict: BroadcastVerdict): Promise<TypingTargets> {
    if (reach === 'room') return { kind: 'conversation', room: ROOMS.conversation(conversationId), exceptRooms: verdict.exceptRooms };
    const rooms = await bloodTypingRooms(this.prisma, {
      typerUserId: userId, conversationId, admittedUserIds: verdict.admittedUserIds,
      onError: (error) => logger.error('typing blood audience — participation illisible, frappe tue', { error, userId, conversationId }),
    });
    return { kind: 'blood', rooms };
  }

  private async _emitTyping(socket: Socket, verb: TypingVerb, typingEvent: TypingEvent, reach: TypingReach, verdict: BroadcastVerdict): Promise<ShownAudience | undefined> {
    const targets = await this._typingTargets(reach, typingEvent.userId, typingEvent.conversationId, verdict);
    if (targets.kind === 'blood') {
      if (targets.rooms.length > 0) socket.to([...targets.rooms]).emit(verb, typingEvent);
      return shownToBlood(verdict.admittedUserIds, targets.rooms);
    }
    const { room, exceptRooms } = targets;
    const emitter = exceptRooms.length > 0 ? socket.to(room).except([...exceptRooms]) : socket.to(room);
    emitter.emit(verb, typingEvent);
    return verdict.shown;
  }

  /**
   * « Un AUTRE appareil de ce compte frappe-t-il encore dans cette
   * conversation ? » — posée à la GRAPPE depuis #23598.
   *
   * La COMPOSITION du verdict — quel savoir décide, dans quel ordre, et ce que
   * devient une lecture qui n'a rien prouvé — vit dans
   * `typingDeviceRegistry.ts`, auprès du mécanisme qu'elle compose. Ce qui
   * reste ici est ce qui ne peut pas en sortir : la carte d'instance, qui porte
   * aussi l'identité et la charge de la rétraction (cf. `retractTypingIn`), et
   * dont le module ne veut que le PRÉDICAT.
   */
  private async _anotherDeviceIsTyping(input: {
    readonly userId: string;
    readonly conversationId: string;
    readonly exceptSocketId: string;
    /** Les sockets de ce compte connues de CE processus. */
    readonly localSocketIds: ReadonlySet<string> | undefined;
    /** Partagée par les conversations d'un même départ : UNE lecture de grappe. */
    readonly peerCache?: Map<string, Promise<TypingPeerDevices>>;
  }): Promise<boolean> {
    const { userId, conversationId } = input;
    return anotherDeviceIsTyping({
      io: this.io,
      personalRoomKey: userId,
      conversationId,
      exceptSocketId: input.exceptSocketId,
      localSocketIds: input.localSocketIds,
      localIsTyping: (socketId, id) => (this.activeTypers.get(socketId) ?? []).some(t => t.conversationId === id),
      peerCache: input.peerCache,
      onError: (error) => logger.error('frappe multi-appareil — lecture des autres appareils TOMBÉE', { error, userId, conversationId }),
      // L'échéance est le SEUL signal d'une indisponibilité de Redis sur ce
      // chemin : la lecture ne rejette pas, elle PEND (constat C1 de #21081).
      onDeadline: () => logger.warn('frappe multi-appareil — lecture des autres appareils ÉCHUE sur échéance : la rétraction part comme avant #23598', {
        userId, conversationId, deadlineMs: TYPING_PEER_READ_DEADLINE_MS,
      }),
    });
  }

  /**
   * PRIVACY: the identity rooms (`ROOMS.user(id)`) to exclude from a typing
   * broadcast — GLOBAL across gateway instances (#16800). A socket id names only
   * what THIS process knows; a user room resolves on every node the Redis
   * adapter delivers to, so a hidden member is excluded wherever their devices
   * are attached. For the same reason the candidates are every registered
   * participant, never this node's `connectedUsers`.
   *
   * - The bidirectional BLOCKING rule already enforced on the presence channel
   *   (`_broadcastUserStatus` in MeeshySocketIOManager): typing is a more
   *   sensitive, moment-to-moment signal than presence.
   * - The CIRCLE law (#14107, MSG-05): a registered typer's typing reaches only
   *   the registered members who are at least ACQUAINTANCE (`dm.typing`), in a
   *   direct conversation as in a group — a group unlocks nothing (RG-22).
   *
   * Anonymous participants (no `userId`) have no circle and can't block/be
   * blocked: an anonymous typer keeps the blocking rule alone. For a
   * registered typer, an anonymous viewer is always excluded (#14478): the
   * `dm.typing` threshold is ACQUAINTANCE and no level is reachable without
   * an account — like a PUBLIC registered viewer, by `ROOMS.user(Participant.id)`.
   *
   * **PORTÉE : la grappe ENTIÈRE depuis #21081, et les deux moitiés ont dû
   * bouger ensemble.** Elles lisaient des cartes de PROCESSUS — l'énumération
   * depuis `connectedUsers`, l'exclusion depuis `userSockets` — alors que
   * l'ÉMISSION traverse les nœuds par le redis-adapter : un lecteur refusé par
   * la loi mais connecté à un AUTRE nœud n'avait d'entrée dans aucune des deux,
   * donc n'était pas énuméré, donc pas exclu, et son nœud lui remettait la
   * frappe — la loi contournée par la seule TOPOLOGIE. Défaut PRÉEXISTANT (le
   * filtre `connectedUsers.has` d'avant #20990 avait le même trou) et LATENT :
   * la production ne fait tourner qu'une passerelle (`container_name:
   * meeshy-gateway`, instantané de l'hôte du 2026-01-25,
   * `docs/infrastructure/snapshots/20260125-223411/docker-containers.txt`, où
   * elle est l'unique conteneur de passerelle — un `container_name` interdit
   * d'ailleurs à Compose de répliquer le service).
   *
   * **Réparer une seule moitié n'aurait rien réparé**, et c'est ce qui fait de
   * ce lot une unité : passer l'exclusion aux rooms personnelles sans toucher
   * l'énumération laisse le refusé distant NON ÉNUMÉRÉ, donc absent de la liste
   * à exclure ; borner l'énumération à la grappe sans toucher l'exclusion rend
   * des clés dont `userSockets` ne connaît aucune socket, donc une exclusion
   * vide. L'énumération passe aux occupants de la ROOM
   * (`conversationRoomOccupantKeys`, qui porte la mesure de son coût),
   * l'exclusion à `except(ROOMS.user(clé))`.
   *
   * Un lot de contrôle d'accès qui ne dit pas la portée de sa garde se relit
   * comme une garde complète (constat C1 de l'audit adversarial de #20990).
   */
  private async _typingAudienceVerdict(userId: string, conversationId: string): Promise<TypingAudienceVerdict> {
    // L'ÉNUMÉRATION, node-indépendante : ceux qui peuvent RECEVOIR cette
    // diffusion, sur toute la grappe. Quiconque n'occupe pas la room ne reçoit
    // rien — l'exclure serait sans objet.
    const occupants = await this._occupants(userId, conversationId);
    // Une room non prouvée ne dit pas « personne n'est refusé » : elle ne dit
    // RIEN. Même arbitrage que la lecture tronquée ci-dessous, et pour la même
    // raison — cette liste est un REFUS.
    if (occupants.kind === 'unproven') return { kind: 'withhold', cause: 'occupants-unproven' };

    // #20990 posait cette borne sur les CONNEXIONS DU NŒUD, et sa propriété
    // était la bonne : « une quantité que la passerelle CONTRÔLE au lieu d'une
    // qu'elle ne contrôle pas (les membres) », pour que ce qui VOYAGE et se
    // désérialise cesse de croître avec l'appartenance. #21081 ne la retire
    // pas, il lui rend sa PORTÉE : les occupants de la room sont cette même
    // quantité, à l'échelle de la grappe — plus petits OU ÉGAUX aux connexions
    // du nœud, l'égalité étant atteinte sur le salon global, où l'appartenance
    // EST la population (constat C2 de l'audit, #21124).
    //
    // La piste que #21082 instruisait — « borner par les sockets réellement
    // dans la room » — est donc celle qui est prise, pour une raison de
    // CORRECTION et non de coût : c'est le seul ensemble dont on puisse dire
    // que quiconque en est absent ne reçoit rien.
    //
    // Le typeur entre dans la borne parce que `typerIsRegistered` se lit sur SA
    // ligne de participation (voir plus bas), et il n'occupe pas forcément la
    // room — `handleSocketDisconnecting` tire ce verdict pour une socket qui
    // part.
    //
    // #21083 — la borne nomme AUSSI la ligne du frappeur par son `id`, et la
    // projection ramène cet `id`. Sans la clause, la ligne d'un invité de lien
    // ne peut PAS revenir — `Participant.userId` est nul pour lui, donc aucune
    // valeur de la borne ne la nomme — et son absence était lue comme une
    // PREUVE qu'il n'a pas de cercle, verdict qu'héritait du même coup tout
    // inscrit dont la ligne venait de cesser d'être active. La clause coûte une
    // disjonction sur `_id`, c'est-à-dire la lecture la mieux indexée de Mongo.
    const boundedKeys = [...new Set([...occupants.keys, userId])];
    const scan = await scanActiveParticipants<TypingAudienceRow>(
      this.prisma,
      conversationId,
      { id: true, userId: true },
      {
        narrowing: [{ OR: [{ userId: { in: boundedKeys } }, { id: userId }, { id: { in: boundedKeys } }] }],
        // `boundedScan` n'a AUCUN journal propre : sans `onError`, l'objet
        // d'erreur disparaît du dépôt et il ne reste que « frappe tue, audience
        // non prouvée » — en astreinte, des frappes qui s'évanouissent sans
        // cause. L'ancienne levée portait la pile et le code Prisma ; c'est ce
        // qu'on lui reprend ici (constat C4 de l'audit adversarial).
        onError: (error) => logger.error('typing audience scan failed', { error, userId, conversationId }),
        // Sans étiquette, le journal de troncature dit `live-audience`,
        // indistinguable du défaut et de l'autre consommateur du site unique.
        scanLabel: 'typing-audience',
      },
    );

    // Une lecture INCOMPLÈTE ne dit pas « personne n'est refusé » : elle ne dit
    // RIEN. Et cette liste est un REFUS, donc l'ignorer DIFFUSE la frappe à des
    // lecteurs que la loi des cercles (#14107, MSG-05) et le blocage
    // bidirectionnel refusent. Le verdict remonte à l'appelant plutôt que de
    // s'écraser en tableau vide — un tableau court est indiscernable d'une
    // absence de refus, et c'est exactement l'ambiguïté qui fait fuir.
    if (!scan.complete) return { kind: 'withhold', cause: 'scan-incomplete' };

    const participants = scan.rows;
    // Plus aucun filtre sur `connectedUsers` : la borne ci-dessus a DÉJÀ
    // restreint la lecture aux occupants de la room, donc les lignes rendues
    // sont les leurs. Rejouer la carte de processus ici reviendrait à rétablir
    // la portée node-locale que ce lot retire — et c'est exactement la forme
    // qu'avait le défaut avant #20990.
    const viewerUserIds = participants
      .map(p => p.userId)
      .filter((id): id is string => !!id && id !== userId);
    // Lu sur la LIGNE de participation, et non depuis `SocketUser.isAnonymous`,
    // qui semblait répondre gratuitement : les deux divergent dès que le typeur
    // manque à `connectedUsers`, et le repli y suppose soit un cercle là où il
    // n'y en a pas, soit l'inverse. Une substitution « équivalente au cas
    // nominal » n'est pas une équivalence. Le coût de la garder exacte est UN
    // identifiant de plus dans la borne ci-dessus.
    //
    // #21083 — et la concession de la loi FAIBLE se lit sur une preuve, pas sur
    // une absence : seul un invité de lien PROUVÉ (ligne présente, sans compte)
    // tombe sous le blocage seul. `'unproven'` passe par les cercles, qui sont
    // le sur-ensemble des refus — on ne peut pas se tromper en refusant trop
    // ici, le pire cas d'une pastille retenue étant borné à quinze secondes par
    // le filet local des trois clients (voir `TypingAudienceVerdict`).
    const linkGuest = typerParticipationOf(participants, userId) === 'link-guest';
    // #14478 — les invités-lecteurs : ligne sans compte, clé d'occupant.
    // `userId` d'abord : une ligne inscrite dont `id` égale son `userId`
    // reste inscrite (son `userId` est posé), jamais rétrogradée en invité.
    const guestViewerKeys = new Set(
      participants.filter((p) => !p.userId && p.id !== userId && occupants.keys.includes(p.id)).map((p) => p.id),
    );
    if (linkGuest) {
      if (viewerUserIds.length === 0) return { kind: 'broadcast', exceptRooms: [], admittedUserIds: [], shown: undefined };
      const hiddenUserIds = await getBlockedUserIdsAmong(this.prisma, userId, viewerUserIds);
      const admittedUserIds = viewerUserIds.filter((id) => !hiddenUserIds.has(id));
      if (hiddenUserIds.size === 0) return { kind: 'broadcast', exceptRooms: [], admittedUserIds, shown: undefined };
      return { kind: 'broadcast', exceptRooms: [...hiddenUserIds].map((id) => ROOMS.user(id)), admittedUserIds, shown: undefined };
    }
    const hiddenUserIds = new Set([
      ...(viewerUserIds.length === 0 ? [] : [...(await this._typingDeniedAmong(userId, viewerUserIds))]),
      ...guestViewerKeys,
    ]);
    const admittedUserIds = viewerUserIds.filter((id) => !hiddenUserIds.has(id));
    const shown = shownBy(occupants.keys, admittedUserIds, hiddenUserIds);
    if (hiddenUserIds.size === 0) return { kind: 'broadcast', exceptRooms: [], admittedUserIds, shown };

    // L'EXCLUSION, node-indépendante : la ROOM PERSONNELLE du refusé, et non
    // ses `socket.id` lus dans `userSockets`. Le redis-adapter publie `rooms`
    // ET `except` ; chaque nœud rejoue le même `apply` local, donc il résout
    // CHEZ LUI les sockets de cette room et les retire de SA remise. Exclure
    // par room sort du même coup TOUS les appareils du refusé, sur tous les
    // nœuds — ce que l'énumération par `userSockets` ne pouvait promettre que
    // pour le nœud courant.
    return {
      kind: 'broadcast',
      exceptRooms: [...hiddenUserIds].map((id) => ROOMS.user(id)),
      admittedUserIds,
      shown,
    };
  }

  private _occupants(userId: string, conversationId: string): Promise<ConversationRoomOccupants> {
    return conversationRoomOccupantKeys({
      io: this.io,
      conversationId,
      onError: (error) => logger.error('typing audience — lecture des occupants de la room tombée', { error, userId, conversationId }),
      onSocketWithoutPersonalRoom: (socketId) => logger.error(
        'typing audience — socket SANS room personnelle : aucune exclusion ne pourrait l’atteindre (invariant #20817 rompu)',
        { socketId, userId, conversationId },
      ),
      // L'échéance est le SEUL signal d'une indisponibilité de Redis sur ce
      // chemin : la lecture ne rejette pas, elle PEND (constat C1). En
      // astreinte, c'est cette ligne qui distingue « Redis est tombé » de
      // « la frappe a disparu sans raison ».
      onDeadline: () => logger.error(
        'typing audience — lecture des occupants ÉCHUE sur échéance : Redis indisponible, frappe tue',
        { userId, conversationId, deadlineMs: OCCUPANT_READ_DEADLINE_MS },
      ),
    });
  }

  /** The members the law refuses `dm.typing` from `typerId` — blocking included (#14478 : verdict par paire mis en cache). */
  private async _typingDeniedAmong(typerId: string, viewerIds: readonly string[]): Promise<Set<string>> {
    return this.deniedCache.deniedAmong(typerId, viewerIds);
  }

  private _untrackTyping(socket: TypingCarrier, conversationId: string): void {
    // Le sac de la socket se vide INCONDITIONNELLEMENT, même sans entrée dans
    // la carte : les deux exemplaires s'écrivent ensemble (`_trackTyping`),
    // mais c'est celui que les autres nœuds LISENT, donc une entrée qui lui
    // survivrait ferait taire la rétraction d'un pair pour toujours.
    noteTypingStopped(socket, conversationId);
    const existing = this.activeTypers.get(socket.id);
    if (!existing) return;
    const filtered = existing.filter(t => t.conversationId !== conversationId);
    if (filtered.length === 0) this.activeTypers.delete(socket.id);
    else this.activeTypers.set(socket.id, filtered);
  }

  /**
   * Gère l'événement typing:start
   */
  handleTypingStart(socket: Socket, data: { conversationId: string }): Promise<void> {
    return this.verbQueue.inOrder(socket, () => this._startInOrder(socket, data));
  }

  private async _startInOrder(socket: Socket, data: { conversationId: string }): Promise<void> {
    const schemaValidation = validateSocketEvent(SocketTypingSchema, data);
    if (!schemaValidation.success) return;
    const validated = schemaValidation.data;

    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) {
      logger.warn('typing:start — unauthenticated socket', { socketId: socket.id });
      return;
    }

    const typingAllowed = await this.rateLimiter.checkLimit(userIdOrToken, SOCKET_RATE_LIMITS.TYPING_INDICATOR);
    if (!typingAllowed) return;

    try {
      const normalizedId = await normalizeConversationId(
        validated.conversationId,
        (where) => this.prisma.conversation.findUnique({ where, select: { id: true, identifier: true } })
      );

      const result = getConnectedUser(userIdOrToken, this.connectedUsers);
      if (!result) {
        logger.warn('typing:start — user not connected', { userId: userIdOrToken });
        return;
      }
      const { user: connectedUser, realUserId: userId } = result;

      // Every sibling handler (message send, reaction add, location share) verifies
      // the caller is an active participant of the target conversation before
      // broadcasting into its room. typing:start skipped this check, letting any
      // authenticated user — including one removed/banned from the conversation —
      // broadcast their identity into a room they don't belong to.
      const participant = await resolveParticipant({
        prisma: this.prisma,
        userIdOrToken,
        conversationId: normalizedId,
        connectedUsers: this.connectedUsers,
      });
      if (!participant) {
        // `resolveParticipant` filters `isActive: true` in its query: a `null`
        // here does not distinguish "never a member" from "removed/banned/left".
        // `typing:start` was the ONE membership-gated handler with no callback
        // to report that back — message/reaction/location handlers all answer
        // an ack. The room the socket joined at auth time (`_joinUserConversations`)
        // is never re-verified either, so a removed member keeps receiving
        // `message:new` in a conversation it can no longer type into: the ONLY
        // client-visible tell was the missing typing indicator, silently.
        //
        // Reusing `conversation:join-error` — not inventing a new channel — is
        // deliberate: web (`use-socket-cache-sync.ts`) and iOS
        // (`ConversationSocketHandler`/`MessageSocketManager`) already purge
        // their cache / close the open thread on a membership-denying reason,
        // via the shared `isMembershipDeniedJoinError()` policy. No new client
        // code is needed for the refusal to become visible.
        // La room est une autorisation mise en cache (#5947) : une non-appartenance
        // PROUVÉE ici l'expire, sinon l'ancien membre reçoit encore le fil.
        //
        // **Dans son PROPRE try** (#6051). Cette expiration a été insérée en
        // AMONT du signal qu'elle accompagne, sous un `catch` englobant qui se
        // contente de journaliser : un adapter qui refuse, un socket déjà
        // parti, et le refus n'était plus signalé DU TOUT — le silence exact
        // que #5947 existait pour finir.
        //
        // Les deux gestes n'ont pas la même raison et ne doivent donc pas
        // partager un sort : le `leave` est une mesure de SÉCURITÉ (cesser de
        // livrer le fil à un ancien membre), l'`emit` est ce qui rend le refus
        // VISIBLE et déclenche la purge de cache côté web et iOS
        // (`isMembershipDeniedJoinError`). L'échec du premier ne peut pas
        // emporter le second.
        try {
          await expireConversationRooms(socket, normalizedId);
        } catch (error) {
          logger.error('typing:start — expiration de la room échouée, le refus est signalé quand même', {
            error, userId: userIdOrToken, conversationId: normalizedId
          });
        }
        const reason = await resolveMembershipDenialReason({
          prisma: this.prisma,
          conversationId: normalizedId,
          isAnonymous: connectedUser.isAnonymous,
          // Même repli que `resolveParticipant` ci-dessus, pour la même raison.
          anonymousParticipantId: connectedUser.participantId || connectedUser.id,
          userId,
        });
        logger.warn('typing:start — not a participant in conversation', { userId, conversationId: normalizedId, reason });
        socket.emit(SERVER_EVENTS.CONVERSATION_JOIN_ERROR, {
          conversationId: normalizedId,
          reason,
          message: MEMBERSHIP_DENIAL_MESSAGE[reason],
        });
        return;
      }

      // #13142 — dans une conversation chiffrée de bout en bout, la frappe voyage en
      // signal chiffré d'appareil à appareil : la passerelle n'en relaie ni n'en
      // retient aucune en clair. Rien n'est suivi, donc aucun `typing:stop` à rendre.
      if (await this.isEndToEnd(normalizedId)) return;

      // Mettre à jour l'activité
      this.statusService.updateLastSeen(userId, connectedUser.isAnonymous);

      // #25240 — une frappe retenue ne se tait plus : elle ne part qu'aux Sangs (`typingBloodAudience.ts`).
      const reach = reachOfTyping(await this.privacyPreferencesService.shouldShowTypingIndicator(userId, connectedUser.isAnonymous));

      const identity = await this.identityCache.resolve(userId, connectedUser.isAnonymous);
      if (!identity) return;

      // #24541 — LA SOCKET EST-ELLE ENCORE AU BOUT DU FIL ? Voir
      // {@link socketStillAlive}. Cinq lectures asynchrones se sont écoulées, et
      // `handleSocketDisconnecting` n'est PAS enfilé derrière elles (#23990,
      // décision juste : enfilé, il diffuserait après la sortie des rooms, donc
      // vers personne). Son balayeur est donc déjà passé, et ce que
      // `_trackTyping` écrirait maintenant n'a plus aucun effaceur : ni un
      // `typing:stop` — la socket est morte — ni une déconnexion suivante, le
      // `socket.id` étant unique à la connexion. `activeTypers` n'ayant ni borne
      // ni balayeur (`_evictStale` ne touche que l'étranglement et le cache
      // d'identité), l'entrée reste pour la VIE DU PROCESSUS.
      //
      // Sa PLACE est prouvée par mutation : AVANT l'écriture ET avant la
      // diffusion. Posée après `_trackTyping`, elle laisse la rétention qu'elle
      // existe pour fermer ; posée après l'émission, elle laisse une pastille
      // « écrit… » dans une room que la socket a quittée, que les pairs ne
      // périment qu'à leur filet de sécurité de 15 s.
      if (!socketStillAlive(socket)) return;

      // Track THIS socket as typing before the emit-throttle gate below. The
      // throttle is keyed per (user, conversation) — shared across all of the
      // user's devices — so a second device that starts typing within the
      // window is throttled out of BROADCASTING. But it is still genuinely
      // typing, and `handleSocketDisconnecting`'s multi-device suppression
      // relies on every typing socket being present in `activeTypers` to avoid
      // emitting a premature typing:stop when one device drops. Tracking after
      // the throttle return left that second device untracked, so an unrelated
      // device dropping cleared the indicator while the user was still typing.
      // `_trackTyping` is idempotent per (socket, conversation), so running it
      // on every start — throttled or not — is safe.
      this._trackTyping(socket, { conversationId: normalizedId, userId, ...identity, reach });

      const typingEvent: TypingEvent = {
        userId: userId,
        username: identity.username,
        displayName: identity.displayName,
        conversationId: normalizedId,
        isTyping: true
      };

      if (!this.throttle.admits(userId, normalizedId)) return;

      const verdict = await this._typingAudienceVerdict(userId, normalizedId);
      if (verdict.kind === 'withhold') {
        logger.warn('typing broadcast withheld — audience unproven', { userId, conversationId: normalizedId, cause: verdict.cause });
        return;
      }
      const shown = await this._emitTyping(socket, SERVER_EVENTS.TYPING_START, typingEvent, reach, verdict);
      rememberShown(this.activeTypers, [socket.id, ...(this.userSockets.get(userId) ?? [])], normalizedId, reach, shown);
    } catch (error) {
      logger.error('typing:start failed', { error });
    }
  }

  /**
   * Gère l'événement typing:stop
   */
  handleTypingStop(socket: Socket, data: { conversationId: string }): Promise<void> {
    return this.verbQueue.inOrder(socket, () => this._stopInOrder(socket, data));
  }

  private async _stopInOrder(socket: Socket, data: { conversationId: string }): Promise<void> {
    const schemaValidation = validateSocketEvent(SocketTypingSchema, data);
    if (!schemaValidation.success) return;
    const validated = schemaValidation.data;

    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) {
      logger.warn('typing:stop — unauthenticated socket', { socketId: socket.id });
      return;
    }

    // #20987 — LA GARDE VIT ICI, parce que c'est ici que l'E/S a lieu.
    //
    // `retractTypingIn` affirme dans son doc-comment rendre la main « BEFORE
    // any I/O », et c'est vrai d'ELLE : sans entrée de suivi, elle sort sur une
    // lecture de carte. C'était faux de son APPELANT — on normalisait d'abord,
    // donc `conversation.findUnique` avait déjà eu lieu. Forme du cycle 103 :
    // ce n'est pas le gestionnaire qui est faux, c'est la couche au-dessus qui
    // rend sa précondition inatteignable.
    //
    // Ce que ça ferme : `normalizeConversationId` ne met en cache que les
    // SUCCÈS, donc chaque identifiant inconnu coûtait un `findUnique` NON mis
    // en cache, par trame, sans plafond — `typing:start` compte son débit,
    // `typing:stop` ne compte rien. Toute socket authentifiée, invité de lien
    // compris, pouvait ainsi saturer la passerelle et MongoDB.
    //
    // Et c'est pourquoi aucun plafond de débit n'est AJOUTÉ à `typing:stop` :
    // avec cette garde, un `stop` qui ne retracte rien coûte une lecture de
    // carte, et un `stop` qui retracte quelque chose EXIGE un `typing:start`
    // antérieur — lequel est compté. L'asymétrie d'amplification se referme
    // d'elle-même ; un second seau serait une garde sans défaut à garder.
    if ((this.activeTypers.get(socket.id) ?? []).length === 0) return;

    try {
      const normalizedId = await normalizeConversationId(
        validated.conversationId,
        (where) => this.prisma.conversation.findUnique({ where, select: { id: true, identifier: true } })
      );
      await this.retractTypingIn(socket, normalizedId);
    } catch (error) {
      logger.error('typing:stop failed', { error });
    }
  }

  /**
   * Retracte la frappe que CE socket a diffusée dans UNE conversation, déjà
   * normalisée.
   *
   * Deux entrées, un seul énoncé : le `typing:stop` explicite du client
   * (ci-dessus) et le départ de la conversation
   * (`ConversationHandler.handleConversationLeave`). La seconde existe parce
   * que `disconnecting` était le seul autre chemin de retraction, et que
   * changer de conversation ne déconnecte pas le socket — les pairs gardaient
   * donc un « X est en train d'écrire… » fantôme jusqu'à leur propre filet de
   * sécurité local.
   *
   * Prend l'id DÉJÀ RÉSOLU : les deux appelants viennent de le normaliser, et
   * le refaire coûterait un `findUnique` par changement de conversation.
   */
  async retractTypingIn(socket: Socket, normalizedId: string): Promise<void> {
    // A typing:stop retracts a typing:start THIS socket broadcast, and
    // `activeTypers` is the record of exactly that — `_trackTyping` runs on
    // every start that cleared the participant gate, a withheld one included
    // (#25240: it carries the reach of its burst). So the
    // tracking entry is at once the authorisation, the audience and the
    // payload of the retraction, and nothing else may override it:
    //
    //  · No entry ⇒ nothing was ever shown to peers, so there is nothing to
    //    take back. Returning here BEFORE any I/O also closes an
    //    amplification asymmetry: typing:start is rate-limited, typing:stop
    //    is not, and the old path spent `resolveParticipant` + the privacy
    //    lookup + the blocked-viewer query and then fanned a spurious
    //    retraction across the whole room for every unmatched packet a client
    //    cared to send.
    //  · An entry ⇒ the start already passed the participant gate and was
    //    sent at the reach it records. Re-checking here can only refuse
    //    to take back something peers have already been shown, which is how a
    //    participant removed mid-burst — or one who turned the indicator off
    //    mid-burst — left a phantom "typing…" behind.
    //  · The entry carries the identity the start went out under, so the
    //    retraction matches it even across a rename, and owes no lookup.
    const tracked = (this.activeTypers.get(socket.id) ?? []).find(
      t => t.conversationId === normalizedId
    );
    if (!tracked) return;
    const userId = tracked.userId;

    // Cleanup is unconditional from here: a socket that reaches this point
    // MUST shed its tracking entry and throttle window even if the retraction
    // below is suppressed (another device still typing) — otherwise the leak
    // this guard fixes would reappear on that path.
    this._untrackTyping(socket, normalizedId);
    // A retraction ends the typing burst — whether the client asked for it or
    // left the conversation — so drop the throttle window for this
    // (user, conversation): the next typing:start is a NEW burst and must not
    // be swallowed by the 2s coalescing guard (start→stop→start is the common
    // "send a message then immediately type the next" flow, and
    // leave→re-enter→type is its equivalent across a conversation switch).
    this.throttle.forget(userId, normalizedId);

    const typingEvent: TypingEvent = {
      userId: userId,
      username: tracked.username,
      displayName: tracked.displayName,
      conversationId: normalizedId,
      isTyping: false
    };

    // Multi-device suppression: the typing indicator is a per-USER signal
    // (peers render one "Alice is typing…" per user, not per device). If the
    // same user is still tracked as typing on ANOTHER socket in this
    // conversation, an explicit stop from this device must NOT retract the
    // indicator peers still owe to the other device. Mirrors the disconnect
    // guard in `handleSocketDisconnecting`; without it, a second device that
    // started typing within the shared 2s throttle window (tracked but not
    // re-broadcast) has its "still typing" state wrongly cleared. Checked
    // AFTER this socket is untracked above — it inspects OTHER sockets only
    // (`sid !== socket.id`), so untracking self does not affect the result.
    //
    // #23598 — et « ANOTHER socket » veut dire « de toute la GRAPPE ». Ce qui
    // précède restait vrai et ne couvrait que `userSockets`, une carte de
    // PROCESSUS : un second appareil connecté à une autre passerelle n'y a
    // aucune entrée, donc ce `stop` rétractait la pastille qu'il doit encore
    // faire afficher. Pas de `peerCache` ici : une seule conversation, donc une
    // seule lecture par construction.
    const anotherIsTyping = await this._anotherDeviceIsTyping({
      userId,
      conversationId: normalizedId,
      exceptSocketId: socket.id,
      localSocketIds: this.userSockets.get(userId),
    });
    if (!anotherIsTyping) {
      const verdict = await this._retractionVerdict(tracked);
      if (verdict.kind === 'withhold') {
        logger.warn('typing broadcast withheld — audience unproven', { userId, conversationId: normalizedId, cause: verdict.cause });
        return;
      }
      // #25240 — la portée de la rafale (`tracked.reach`) : qui a reçu un `start` reçoit le `stop`.
      await this._emitTyping(socket, SERVER_EVENTS.TYPING_STOP, typingEvent, tracked.reach, verdict);
    }
  }
}
