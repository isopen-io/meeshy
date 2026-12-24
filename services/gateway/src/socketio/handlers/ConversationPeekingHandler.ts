/**
 * « Épie la conversation » (#26255, #26256) : quelqu'un en regarde le contenu
 * sans l'ouvrir (aperçu d'appui long, bannière tirée vers le bas). Les autres
 * membres voient 👀 tant que ça dure, puis plus rien : tout vit en mémoire,
 * aucune écriture en base, aucun historique.
 *
 * L'AUDIENCE est celle de `ConversationViewingHandler`, par les mêmes gardes
 * (`conversationViewingAudience`) : membres seulement, blocages exclus dans les
 * deux sens, réglages de présence respectés (illisibles, ils retiennent),
 * exemption des Sangs (`BloodViewings`). La portée est plus large : la room de la
 * conversation ET les membres qui en ont fermé l'écran (`everyMemberRooms`), car
 * 👀 se lit sur la liste ; ou la room personnelle de chaque Sang d'un fantôme.
 *
 * LA LOI, tenue par (compte, conversation) et non par socket :
 *
 * - Le client réémet `peeking:start` toutes les 10 s. Une socket muette depuis
 *   30 s n'épie plus.
 * - Un renouvellement est relayé au plus une fois par 15 s, et c'est À CE
 *   MOMENT que tout se rejuge : appartenance, blocages, réglages, ouverture. Un
 *   changement survenu pendant l'épiage prend donc effet au relais suivant, 20 s
 *   au plus, sans qu'aucun autre chemin ait à prévenir ce registre.
 * - « Est dans la conversation » l'emporte, sur tous les appareils du compte :
 *   ouvrir éteint l'épiage (`opened`), et un aperçu d'une conversation déjà
 *   ouverte ailleurs ne s'annonce pas.
 *   Refermée, l'aperçu resté ouvert est rejugé aussitôt (`closed`).
 * - L'arrêt ne part qu'à ceux à qui l'épiage a pu être montré : un compte bloqué
 *   n'apprend rien, pas même une fin. L'instantané qui nomme l'épieur à un
 *   lecteur le sort de l'exclusion.
 * - Les annonces neuves ont un budget par (compte, conversation) ; ni les relais
 *   ni les arrêts n'en dépendent.
 *
 * AU-DELÀ D'UN NŒUD : annonces et exclusions traversent la grappe (rooms) ; « un
 * autre de mes appareils épie-t-il encore ? » s'y lit (`SOCKET_PEEKING`).
 * L'instantané de connexion ne nomme que les épieurs de CE nœud ; ceux d'un
 * autre arrivent par leur relais suivant, 20 s au plus (même borne déclarée que
 * #23692).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CLIENT_EVENTS, PEEKING_TIMING, ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { PeekingEvent } from '@meeshy/shared/types/socketio-events';
import { everyMemberRooms } from '../conversationRooms';
import type { MeeshySocket as Socket } from '../typed-socket';
import { getConnectedUser, knownConversationId, type SocketUser } from '../utils/socket-helpers';
import { resolveParticipant } from '../utils/participant-resolver';
import { validateSocketEvent } from '../../middleware/validation.js';
import { SocketViewingSchema } from '../../validation/socket-event-schemas.js';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { guardedTimeout } from '../../utils/guarded-timer';
import { SerialQueue } from '../utils/serial-queue';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { noteViewing, noteViewingStopped, SOCKET_PEEKING, viewingPeerDevices } from '../viewingDeviceRegistry';
import { MAX_VIEWED_CONVERSATIONS, withPendingOpening, withoutPendingOpening } from './conversationViewingLimits';
import { BloodViewings } from './conversationViewingBlood';
import {
  blockRelatedOf,
  bloodAudience,
  normalizedConversationId,
  sharesConversationPresence,
  type ConversationPresencePrivacy,
} from './conversationViewingAudience';
import type { ConversationViewingHandler, ViewingIO } from './ConversationViewingHandler';

const logger = enhancedLogger.child({ module: 'ConversationPeekingHandler' });

export interface ConversationPeekingHandlerDependencies {
  readonly io: ViewingIO;
  readonly prisma: PrismaClient;
  readonly privacyPreferencesService: ConversationPresencePrivacy;
  readonly connectedUsers: Map<string, SocketUser>;
  readonly socketToUser: Map<string, string>;
  readonly viewing: Pick<ConversationViewingHandler, 'isOpen' | 'isOpenHere'>;
}

/** UNE socket épie UNE conversation. Son identité d'objet dit « c'est toujours le même épiage » après un `await`. */
type Peek = {
  readonly userId: string;
  readonly isAnonymous: boolean;
  readonly conversationId: string;
  readonly socket: Socket;
  expiry?: NodeJS.Timeout;
  /** Le dernier jugement ABOUTI ; nul tant qu'aucun ne l'est ou que la conversation est ouverte, donc rejugé au battement suivant. */
  judgedAt: number;
};

/** Ce que les membres savent de l'épiage d'un compte. `excluded` : ceux à qui il n'a PAS été montré. */
type Announcement = { readonly excluded: ReadonlySet<string>; readonly at: number };
type PublicAnnouncement = Announcement & PeekingEvent;

const accountKey = (userId: string, conversationId: string): string => `${conversationId}:${userId}`;

export class ConversationPeekingHandler {
  private readonly bySocket = new Map<string, Map<string, Peek>>();
  /**
   * L'alias sous lequel CE socket a commencé chaque épiage tenu : forme reçue
   * → forme canonique (#26267, même règle que `viewing:stop`). Le cache global
   * est borné et évince en FIFO ; sans cet alias par socket, un arrêt par
   * l'identifiant lisible échouait dès que l'entrée avait été évincée.
   */
  private readonly aliasesBySocket = new Map<string, Map<string, string>>();
  /** Les épiages annoncés à toute la conversation ; ceux des fantômes sont dans `blood`. */
  private readonly announced = new Map<string, PublicAnnouncement>();
  private readonly pendingBySocket = new Map<string, ReadonlySet<string>>();
  /** Les gestes d'une socket s'appliquent dans l'ordre où elle les a envoyés, expiration comprise (#9052). */
  private readonly queueBySocket = new SerialQueue();
  private readonly rateLimiter = getSocketRateLimiter();
  private readonly blood: BloodViewings;

  constructor(private readonly deps: ConversationPeekingHandlerDependencies) {
    this.blood = new BloodViewings({
      io: deps.io,
      now: () => Date.now(),
      refreshMs: 0,
      relayMs: PEEKING_TIMING.relayMs,
      events: { start: SERVER_EVENTS.PEEKING_START, stop: SERVER_EVENTS.PEEKING_STOP, activity: SERVER_EVENTS.PEEKING_START },
      ...bloodAudience(deps.prisma, (conversationId, error) => logger.warn('peeking blood read failed', { conversationId, cause: String(error) })),
      onEmitError: (error, event, conversationId) => logger.error('peeking broadcast failed', { error, event, conversationId }),
    });
  }

  listen(socket: Socket): void {
    const logged = (event: string) => (error: unknown) => logger.error('peeking listener failed', { error, event, socketId: socket.id });
    socket.on(CLIENT_EVENTS.PEEKING_START, data => {
      this.handleStart(socket, data).catch(logged(CLIENT_EVENTS.PEEKING_START));
    });
    socket.on(CLIENT_EVENTS.PEEKING_STOP, data => {
      this.handleStop(socket, data).catch(logged(CLIENT_EVENTS.PEEKING_STOP));
    });
    socket.on(CLIENT_EVENTS.CONVERSATION_LEAVE, data => {
      this.handleStop(socket, data).catch(logged(CLIENT_EVENTS.CONVERSATION_LEAVE));
    });
    socket.on(CLIENT_EVENTS.PRESENCE_APP_STATE, data => {
      if (data?.foreground !== false) return;
      this.handleGone(socket.id).catch(logged(CLIENT_EVENTS.PRESENCE_APP_STATE));
    });
    // `disconnecting`, pas `disconnect` : la socket est encore dans ses rooms.
    socket.on('disconnecting', () => {
      this.handleGone(socket.id).catch(logged('disconnecting'));
    });
  }

  handleStart(socket: Socket, data: unknown): Promise<void> {
    return this.queueBySocket.inOrder(socket.id, () => this.start(socket, data));
  }

  handleStop(socket: Socket, data: unknown): Promise<void> {
    return this.queueBySocket.inOrder(socket.id, async () => {
      const validation = validateSocketEvent(SocketViewingSchema, data);
      if (!validation.success) return;
      const requested = validation.data.conversationId;
      this.setPending(socket.id, withoutPendingOpening(this.pendingBySocket.get(socket.id), requested));
      if (!this.bySocket.has(socket.id)) return;
      // Sans lecture : un épiage tenu a été résolu, et ce verbe n'a pas de budget de débit.
      // La forme retenue elle-même d'abord — un épiage retenu sous sa forme
      // brute non résolue n'a ni alias (requested === conversationId) ni
      // entrée connue — puis l'alias par socket (le cache global peut l'avoir
      // évincé), puis le cache ; dans les deux cas, seulement si la forme
      // canonique est tenue.
      const heldIds = [...(this.bySocket.get(socket.id)?.keys() ?? [])];
      const aliased = this.aliasFor(socket.id, requested);
      const known = knownConversationId(requested);
      const conversationId = heldIds.includes(requested) ? requested
        : aliased !== undefined && heldIds.includes(aliased) ? aliased
        : known !== undefined && heldIds.includes(known) ? known
        : undefined;
      if (conversationId) await this.retract(socket.id, [conversationId]);
    });
  }

  /** Arrière-plan ou déconnexion : cette socket n'épie plus rien. */
  handleGone(socketId: string): Promise<void> {
    return this.queueBySocket.inOrder(socketId, async () => {
      this.pendingBySocket.delete(socketId);
      await this.retract(socketId, [...(this.bySocket.get(socketId)?.keys() ?? [])]);
    });
  }

  /** Les aperçus ouverts avant la fin de l'authentification, puis qui épie déjà dans ses conversations. */
  afterAuthentication(socket: Socket): Promise<void> {
    return this.queueBySocket.inOrder(socket.id, async () => {
      const pending = this.pendingBySocket.get(socket.id) ?? new Set<string>();
      this.pendingBySocket.delete(socket.id);
      for (const conversationId of pending) await this.start(socket, { conversationId });
      await this.emitSnapshots(socket);
    });
  }

  /**
   * Ce compte a vraiment OUVERT la conversation : son épiage s'éteint chez les
   * autres, quel que soit l'appareil qui épiait. Synchrone, donc avant l'annonce
   * `viewing:start` que le registre des regards émet juste après.
   */
  opened({ socketId, userId, conversationId }: { readonly socketId: string; readonly userId: string; readonly conversationId: string }): void {
    this.forget(socketId, conversationId);
    this.silence(userId, conversationId);
  }

  /** Un écran de ces conversations vient de se fermer : les aperçus qu'il faisait taire se rejugent sans attendre. */
  closed(conversationIds: readonly string[]): void {
    const muted = [...this.bySocket.values()]
      .flatMap(peeks => conversationIds.flatMap(id => peeks.get(id) ?? []))
      .filter(peek => peek.judgedAt === 0);
    for (const peek of muted) {
      this.queueBySocket
        .inOrder(peek.socket.id, async () => {
          if (this.stillHeld(peek) && peek.judgedAt === 0) await this.judge(peek);
        })
        .catch(error => logger.error('peeking rejudgement failed', { error, conversationId: peek.conversationId }));
    }
  }

  /** Fin d'appartenance (#16654) : éteint sans consulter les autres appareils. Ne rejette jamais. */
  retractPeekingForDepartedMember(conversationId: string, userId: string): void {
    try {
      this.localPeeks(userId, conversationId).forEach(peek => this.forget(peek.socket.id, conversationId));
      this.silence(userId, conversationId);
      this.blood.forgetReader(conversationId, userId);
    } catch (error) {
      logger.error('peeking retraction for departed member failed', { error, conversationId, userId });
    }
  }

  private async start(socket: Socket, data: unknown): Promise<void> {
    const validation = validateSocketEvent(SocketViewingSchema, data);
    if (!validation.success) return;
    const userIdOrToken = this.deps.socketToUser.get(socket.id);
    if (!userIdOrToken) {
      this.setPending(socket.id, withPendingOpening(this.pendingBySocket.get(socket.id), validation.data.conversationId));
      return;
    }
    if (!(await this.rateLimiter.checkLimit(userIdOrToken, SOCKET_RATE_LIMITS.CONVERSATION_PEEKING))) return;
    const connected = getConnectedUser(userIdOrToken, this.deps.connectedUsers);
    if (!connected) return;

    const conversationId = await normalizedConversationId(this.deps.prisma, validation.data.conversationId);
    const held = this.bySocket.get(socket.id)?.get(conversationId);
    if (held && Date.now() - held.judgedAt < PEEKING_TIMING.relayMs) {
      this.rememberAlias(socket.id, validation.data.conversationId, conversationId);
      return this.armExpiry(held);
    }

    const participant = await resolveParticipant({
      prisma: this.deps.prisma, userIdOrToken, conversationId, connectedUsers: this.deps.connectedUsers,
    });
    if (!participant) return this.dropNonMember(connected.realUserId, conversationId, held);

    const peek = held ?? (await this.hold(socket, connected.realUserId, connected.user.isAnonymous, conversationId));
    this.rememberAlias(socket.id, validation.data.conversationId, conversationId);
    this.armExpiry(peek);
    await this.judge(peek);
  }

  /** Un non-membre qui n'épiait rien n'a rien à éteindre ; un membre retiré pendant son épiage, si. */
  private dropNonMember(userId: string, conversationId: string, held: Peek | undefined): void {
    if (held) this.retractPeekingForDepartedMember(conversationId, userId);
  }

  private async hold(socket: Socket, userId: string, isAnonymous: boolean, conversationId: string): Promise<Peek> {
    const current = [...(this.bySocket.get(socket.id)?.keys() ?? [])];
    const overflow = current.slice(0, Math.max(0, current.length - MAX_VIEWED_CONVERSATIONS + 1));
    if (overflow.length > 0) await this.retract(socket.id, overflow);
    const peek: Peek = { userId, isAnonymous, conversationId, socket, judgedAt: 0 };
    this.bySocket.set(socket.id, new Map([...(this.bySocket.get(socket.id) ?? []), [conversationId, peek]]));
    return peek;
  }

  /** Qui a le droit de savoir que ce compte épie, MAINTENANT ? Sans blocages lus, personne de plus : on se tait. */
  private async judge(peek: Peek): Promise<void> {
    const { userId, conversationId } = peek;
    const { prisma, connectedUsers, privacyPreferencesService, viewing } = this.deps;
    const [blockRelated, shared, open] = await Promise.all([
      blockRelatedOf({ prisma, connectedUsers, userId, onError: error => logger.error('peeking block lookup failed', { error, userId }) }),
      sharesConversationPresence(privacyPreferencesService, userId, peek.isAnonymous),
      viewing.isOpen(userId, conversationId),
    ]);
    if (shared && !open && blockRelated !== null && !(await this.mayAnnounce(userId, conversationId))) return;
    // Après chaque lecture : l'épiage a pu finir, ou la conversation s'ouvrir, entre-temps.
    if (!this.stillHeld(peek)) return;
    peek.judgedAt = Date.now();
    if (open || viewing.isOpenHere(userId, conversationId)) {
      this.silence(userId, conversationId);
    } else if (!shared) {
      await this.announceToBlood(peek);
    } else if (blockRelated === null) {
      peek.judgedAt = 0;
    } else {
      await this.announceToMembers(peek, blockRelated);
    }
  }

  /** Un relais est gratuit ; seule une annonce NEUVE se dépense. */
  private async mayAnnounce(userId: string, conversationId: string): Promise<boolean> {
    const key = accountKey(userId, conversationId);
    return this.announced.has(key) || this.rateLimiter.checkLimit(key, SOCKET_RATE_LIMITS.CONVERSATION_PEEKING_ANNOUNCED);
  }

  private async announceToMembers(peek: Peek, blockRelated: ReadonlySet<string>): Promise<void> {
    const { userId, conversationId } = peek;
    const payload = { userId, conversationId };
    const key = accountKey(userId, conversationId);
    const before = this.announced.get(key);
    this.blood.closeDeparted(conversationId, userId);
    noteViewing(peek.socket, conversationId, SOCKET_PEEKING);

    // Un autre appareil du compte vient de relayer : même épiage, rien à redire.
    const due = !before || Date.now() - before.at >= PEEKING_TIMING.relayMs;
    this.announced.set(key, {
      ...payload,
      excluded: due ? blockRelated : new Set([...before.excluded, ...blockRelated]),
      at: due ? Date.now() : before.at,
    });
    if (due) this.toMembers(SERVER_EVENTS.PEEKING_START, payload, blockRelated);
    if (before) await this.stopForNewlyBlocked(payload, [...blockRelated].filter(id => !before.excluded.has(id)));
  }

  /**
   * Un blocage posé PENDANT l'épiage : celui qui voyait 👀 ne doit pas le garder
   * jusqu'à son oubli. Seulement s'il est membre — l'identifiant d'une
   * conversation ne part pas chez quelqu'un qui n'y est pas.
   */
  private async stopForNewlyBlocked(payload: PeekingEvent, newlyBlocked: readonly string[]): Promise<void> {
    for (const blockedId of newlyBlocked) {
      const member = await resolveParticipant({
        prisma: this.deps.prisma,
        userIdOrToken: blockedId,
        conversationId: payload.conversationId,
        connectedUsers: this.deps.connectedUsers,
      });
      if (member) this.emit(SERVER_EVENTS.PEEKING_STOP, payload, { room: ROOMS.user(blockedId), except: [ROOMS.user(payload.userId)] });
    }
  }

  /** Un fantôme n'est vu que de ses Sangs (#25217) ; s'il vient de le devenir, les autres cessent de le voir. */
  private async announceToBlood(peek: Peek): Promise<void> {
    const { userId, conversationId, socket } = peek;
    this.retire(userId, conversationId);
    if (this.blood.holds(socket.id, conversationId)) await this.blood.activity(socket.id, conversationId, {});
    else await this.blood.open(socket.id, userId, conversationId);
    if (!this.stillHeld(peek)) this.blood.close(socket.id, [conversationId]);
    else if (this.deps.viewing.isOpenHere(userId, conversationId)) this.silence(userId, conversationId);
  }

  /** Cette socket cesse d'épier ; l'arrêt ne part que si plus aucun appareil du compte n'épie. */
  private async retract(socketId: string, conversationIds: readonly string[]): Promise<void> {
    const leaving = conversationIds.flatMap(id => this.bySocket.get(socketId)?.get(id) ?? []);
    leaving.forEach(({ conversationId }) => this.forget(socketId, conversationId));
    const orphaned = leaving.filter(
      ({ userId, conversationId }) =>
        this.announced.has(accountKey(userId, conversationId)) && this.localPeeks(userId, conversationId).length === 0,
    );
    if (orphaned.length === 0) return;
    const { userId } = orphaned[0];
    const peers = await viewingPeerDevices({
      io: this.deps.io,
      personalRoomKey: userId,
      exceptSocketIds: new Set([socketId]),
      bagKey: SOCKET_PEEKING,
      onError: error => logger.warn('peeking peer-device read failed', { userId, cause: String(error) }),
      onDeadline: () => logger.warn('peeking peer-device read timed out', { userId }),
    });
    for (const { conversationId } of orphaned) {
      if (this.localPeeks(userId, conversationId).length > 0) continue;
      if (peers.kind === 'read' && peers.conversationIds.has(conversationId)) this.announced.delete(accountKey(userId, conversationId));
      else this.retire(userId, conversationId);
    }
  }

  /** Plus personne ne voit ce compte épier ; ses appareils restent tenus, et se rejugent dès que la conversation se ferme. */
  private silence(userId: string, conversationId: string): void {
    this.localPeeks(userId, conversationId).forEach(peek => {
      peek.judgedAt = 0;
      noteViewingStopped(peek.socket, [conversationId], SOCKET_PEEKING);
    });
    this.retire(userId, conversationId);
    this.blood.closeDeparted(conversationId, userId);
  }

  private retire(userId: string, conversationId: string): void {
    const key = accountKey(userId, conversationId);
    const announcement = this.announced.get(key);
    if (!announcement) return;
    this.announced.delete(key);
    this.toMembers(SERVER_EVENTS.PEEKING_STOP, { userId, conversationId }, announcement.excluded);
  }

  private forget(socketId: string, conversationId: string): void {
    const peek = this.bySocket.get(socketId)?.get(conversationId);
    if (!peek) return;
    clearTimeout(peek.expiry);
    noteViewingStopped(peek.socket, [conversationId], SOCKET_PEEKING);
    const remaining = [...(this.bySocket.get(socketId) ?? [])].filter(([id]) => id !== conversationId);
    if (remaining.length > 0) this.bySocket.set(socketId, new Map(remaining));
    else this.bySocket.delete(socketId);
    this.forgetAliases(socketId, conversationId);
    this.blood.close(socketId, [conversationId]);
  }

  private rememberAlias(socketId: string, requested: string, conversationId: string): void {
    if (requested === conversationId) return;
    const aliases = this.aliasesBySocket.get(socketId) ?? new Map<string, string>();
    aliases.set(requested, conversationId);
    this.aliasesBySocket.set(socketId, aliases);
  }

  private aliasFor(socketId: string, requested: string): string | undefined {
    return this.aliasesBySocket.get(socketId)?.get(requested);
  }

  private forgetAliases(socketId: string, conversationId: string): void {
    const aliases = this.aliasesBySocket.get(socketId);
    if (!aliases) return;
    for (const [alias, target] of aliases) if (target === conversationId) aliases.delete(alias);
    if (aliases.size === 0) this.aliasesBySocket.delete(socketId);
  }

  /** Une socket muette n'épie plus : le client a pu mourir sans rien dire. */
  private armExpiry(peek: Peek): void {
    clearTimeout(peek.expiry);
    const socketId = peek.socket.id;
    const expiry = guardedTimeout({
      name: 'peeking-expiry',
      afterMs: PEEKING_TIMING.serverExpiryMs,
      logger,
      run: () =>
        this.queueBySocket.inOrder(socketId, async () => {
          // Un battement arrivé avant ce tour a réarmé : cette échéance n'est plus la sienne.
          if (peek.expiry === expiry && this.stillHeld(peek)) await this.retract(socketId, [peek.conversationId]);
        }),
    });
    expiry.unref();
    peek.expiry = expiry;
  }

  /** Qui épie déjà, à la connexion : même fail-closed que `viewing:snapshot` — sans blocages lus, rien. */
  private async emitSnapshots(socket: Socket): Promise<void> {
    const userIdOrToken = this.deps.socketToUser.get(socket.id);
    const connected = userIdOrToken ? getConnectedUser(userIdOrToken, this.deps.connectedUsers) : null;
    if (!connected) return;
    const readerId = connected.realUserId;
    const inRooms = (conversationId: string) => socket.rooms.has(ROOMS.conversation(conversationId));
    const ghostly = this.blood.conversations().filter(inRooms);
    if (ghostly.length === 0 && ![...this.announced.values()].some(({ conversationId }) => inRooms(conversationId))) return;

    const { prisma, connectedUsers, viewing } = this.deps;
    const blockRelated = await blockRelatedOf({
      prisma, connectedUsers, userId: readerId, onError: error => logger.error('peeking block lookup failed', { error, userId: readerId }),
    });
    if (blockRelated === null) return;
    const ghosts = await this.blood.visibleTo(readerId, ghostly);
    // `opened` n'agit que sur le nœud où la conversation s'ouvre : ailleurs, on le demande avant de nommer.
    const candidates = [...this.announced.values()].filter(a => inRooms(a.conversationId) && a.userId !== readerId && !blockRelated.has(a.userId));
    const open = new Set<string>();
    await Promise.all(candidates.map(async ({ userId, conversationId }) => {
      if (await viewing.isOpen(userId, conversationId)) open.add(accountKey(userId, conversationId));
    }));
    // Les annonces se relisent APRÈS les lectures : un épiage fini entre-temps n'est plus nommé.
    const publicly = candidates
      .flatMap(a => this.announced.get(accountKey(a.userId, a.conversationId)) ?? [])
      .filter(a => !open.has(accountKey(a.userId, a.conversationId)) && !viewing.isOpenHere(a.userId, a.conversationId));
    publicly.forEach(announcement => this.shownTo(readerId, announcement));
    const conversationIds = new Set([...publicly.map(({ conversationId }) => conversationId), ...ghosts.keys()]);
    for (const conversationId of conversationIds) {
      const stillGhostly = (ghosts.get(conversationId) ?? []).filter(id => this.blood.isHere(id, conversationId));
      const userIds = [
        ...new Set([...publicly.filter(a => a.conversationId === conversationId).map(({ userId }) => userId), ...stillGhostly]),
      ].filter(id => id !== readerId && !blockRelated.has(id));
      if (userIds.length > 0) socket.emit(SERVER_EVENTS.PEEKING_SNAPSHOT, { conversationId, userIds });
    }
  }

  /** Ce lecteur voit 👀 : il en recevra la fin, même si l'annonce l'excluait (blocage levé depuis). */
  private shownTo(readerId: string, announcement: PublicAnnouncement): void {
    if (!announcement.excluded.has(readerId)) return;
    const excluded = new Set([...announcement.excluded].filter(id => id !== readerId));
    this.announced.set(accountKey(announcement.userId, announcement.conversationId), { ...announcement, excluded });
  }

  private localPeeks(userId: string, conversationId: string): Peek[] {
    return [...this.bySocket.values()].flatMap(peeks => peeks.get(conversationId) ?? []).filter(peek => peek.userId === userId);
  }

  private stillHeld(peek: Peek): boolean {
    return this.bySocket.get(peek.socket.id)?.get(peek.conversationId) === peek;
  }

  private setPending(socketId: string, pending: ReadonlySet<string> | undefined): void {
    if (pending) this.pendingBySocket.set(socketId, pending);
    else this.pendingBySocket.delete(socketId);
  }

  private toMembers(event: PeekingEventName, payload: PeekingEvent, excluded: ReadonlySet<string>): void {
    this.emit(event, payload, {
      room: everyMemberRooms(payload.conversationId),
      except: [payload.userId, ...excluded].map(id => ROOMS.user(id)),
    });
  }

  /** L'exclusion se compose de rooms PERSONNELLES, que chaque nœud résout chez lui (#21081). */
  private emit(event: PeekingEventName, payload: PeekingEvent, { room, except }: { readonly room: string | string[]; readonly except: string[] }): void {
    try {
      this.deps.io.to(room).except(except).emit(event, payload);
    } catch (error) {
      logger.error('peeking broadcast failed', { error, event, conversationId: payload.conversationId });
    }
  }
}

type PeekingEventName = typeof SERVER_EVENTS.PEEKING_START | typeof SERVER_EVENTS.PEEKING_STOP;
