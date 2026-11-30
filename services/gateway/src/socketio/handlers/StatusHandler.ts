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
import { BoundedTtlCache } from '../../utils/bounded-cache.js';
import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { pairAccessAmong } from '../../services/relations/pairAccess';
import { scanActiveParticipants } from '../conversationAudienceRooms';

import { guardedInterval } from '../../utils/guarded-timer.js';
import { createEndToEndRegimeReader } from '../../services/e2ee/e2ee-signal-channel';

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
 */
type TypingAudienceVerdict =
  | { readonly kind: 'broadcast'; readonly excludedSocketIds: readonly string[] }
  | { readonly kind: 'withhold'; readonly cause: 'scan-incomplete' };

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
 * La polarité se lit dans `lawFor` ci-dessous, et elle est STRUCTURELLE : seul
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
  prisma: PrismaClient;
  statusService: StatusService;
  privacyPreferencesService: PrivacyPreferencesService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  /** userId → connected socket ids (multi-device). Optional for back-compat; defaults to empty. */
  userSockets?: Map<string, Set<string>>;
}

const IDENTITY_CACHE_TTL_MS = 60_000;
const IDENTITY_CACHE_MAX_SIZE = 5_000;

type CachedIdentity = { username: string; displayName: string };

type ActiveTyper = { conversationId: string; userId: string; username: string; displayName: string };

// Mêmes trois libellés que `ConversationHandler.handleConversationJoin` pour
// ces trois motifs — le client affiche `message` tel quel (voir
// `ConversationSocketHandler.handleSocketAccessRevoked` côté iOS).
const MEMBERSHIP_DENIAL_MESSAGE: Record<MembershipDenialReason, string> = {
  not_a_member: 'Vous n\'êtes pas membre de cette conversation',
  banned: 'Vous êtes banni de cette conversation',
  no_longer_member: 'Vous n\'êtes plus membre de cette conversation',
};

export class StatusHandler {
  private prisma: PrismaClient;
  private statusService: StatusService;
  private privacyPreferencesService: PrivacyPreferencesService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private userSockets: Map<string, Set<string>>;
  private identityCache = new BoundedTtlCache<string, CachedIdentity>({
    maxSize: IDENTITY_CACHE_MAX_SIZE,
    ttlMs: IDENTITY_CACHE_TTL_MS
  });
  private typingThrottleMap = new Map<string, number>();
  private activeTypers = new Map<string, Array<ActiveTyper>>();
  private static readonly TYPING_THROTTLE_MS = 2_000;
  private static readonly TYPING_THROTTLE_TTL_MS = 30_000;
  private static readonly TYPING_THROTTLE_CLEANUP_SIZE = 1_000;
  private typingThrottleCleanupTimer: ReturnType<typeof setInterval> | null = null;
  private rateLimiter = getSocketRateLimiter();
  /** #13142 — le régime lu une fois par conversation : la frappe ne paie pas une lecture par événement. */
  private readonly isEndToEnd: (conversationId: string) => Promise<boolean>;

  constructor(deps: StatusHandlerDependencies) {
    this.prisma = deps.prisma;
    this.statusService = deps.statusService;
    this.privacyPreferencesService = deps.privacyPreferencesService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.userSockets = deps.userSockets ?? new Map();
    this.isEndToEnd = createEndToEndRegimeReader(this.prisma);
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
    this._evictStaleThrottleEntries();
    this.identityCache.evictExpired();
  }

  private _evictStaleThrottleEntries(): void {
    const stale = Date.now() - StatusHandler.TYPING_THROTTLE_TTL_MS;
    for (const [k, ts] of this.typingThrottleMap) {
      if (ts < stale) this.typingThrottleMap.delete(k);
    }
  }

  invalidateIdentityCache(userId: string): void {
    this.identityCache.delete(`user:${userId}`);
    this.identityCache.delete(`anon:${userId}`);
  }

  clearTypingThrottle(userId: string): void {
    for (const key of this.typingThrottleMap.keys()) {
      if (key.startsWith(`${userId}:`)) this.typingThrottleMap.delete(key);
    }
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
      exceptSocketIds?: string[]
    ) => void,
    otherSocketIds?: ReadonlySet<string>
  ): Promise<void> {
    const typers = this.activeTypers.get(socketId);
    try {
      if (typers && typers.length > 0) {
        for (const { conversationId, userId, username, displayName } of typers) {
          // Per-conversation isolation: a transient DB failure in the
          // blocked-viewer lookup (or a throwing broadcast) for ONE conversation
          // must not abort the loop — the socket's other typing conversations
          // must still receive their typing:stop, and cleanup below must always
          // run. Mirrors the try/catch in handleTypingStart / handleTypingStop.
          try {
            if (otherSocketIds && otherSocketIds.size > 0) {
              const anotherIsTyping = [...otherSocketIds].some(sid =>
                (this.activeTypers.get(sid) ?? []).some(t => t.conversationId === conversationId)
              );
              if (anotherIsTyping) continue;
            }
            const room = ROOMS.conversation(conversationId);
            const typingEvent: TypingEvent = { userId, username, displayName, conversationId, isTyping: false };
            const verdict = await this._getBlockedSocketIdsInRoom(userId, conversationId);
            if (verdict.kind === 'withhold') {
              logger.warn('typing:stop withheld on disconnect — audience unproven', { userId, conversationId, cause: verdict.cause });
              continue;
            }
            const blockedSocketIds = verdict.excludedSocketIds;
            broadcastFn(room, SERVER_EVENTS.TYPING_STOP, typingEvent, blockedSocketIds.length > 0 ? [...blockedSocketIds] : undefined);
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

  private _trackTyping(socketId: string, conversationId: string, userId: string, username: string, displayName: string): void {
    const existing = this.activeTypers.get(socketId) ?? [];
    const filtered = existing.filter(t => t.conversationId !== conversationId);
    this.activeTypers.set(socketId, [...filtered, { conversationId, userId, username, displayName }]);
  }

  /**
   * PRIVACY: socket ids to exclude from a typing broadcast.
   *
   * - The bidirectional BLOCKING rule already enforced on the presence channel
   *   (`_broadcastUserStatus` in MeeshySocketIOManager): typing is a more
   *   sensitive, moment-to-moment signal than presence.
   * - The CIRCLE law (#14107, MSG-05): a registered typer's typing reaches only
   *   the registered members who are at least ACQUAINTANCE (`dm.typing`), in a
   *   direct conversation as in a group — a group unlocks nothing (RG-22).
   *
   * Anonymous participants (no `userId`) have no circle and can't block/be
   * blocked: an anonymous typer keeps the blocking rule alone, an anonymous
   * viewer is never in this list.
   *
   * **PORTÉE : cette garde est NODE-LOCALE, et le dire fait partie de la
   * garde.** Ses deux moitiés lisent des cartes de PROCESSUS — l'énumération
   * des lecteurs part de `connectedUsers`, l'exclusion de `userSockets` —
   * alors que l'ÉMISSION traverse les nœuds par le redis-adapter. Un lecteur
   * refusé par la loi mais connecté à un AUTRE nœud n'a d'entrée dans aucune
   * des deux cartes : il n'est donc pas exclu, et son nœud lui remet la frappe.
   * Défaut PRÉEXISTANT (le filtre `connectedUsers.has` d'avant #20990 avait le
   * même trou) et LATENT tant qu'une seule instance de passerelle tourne ; la
   * réparation node-indépendante est `except(ROOMS.user(clé))`
   * (`readershipAudienceRooms.ts`, mesurée en multi-nœuds), qui est
   * incompatible avec une borne par `connectedUsers` — la borne devra donc
   * bouger avec elle. Suivi : #21081.
   *
   * Un lot de contrôle d'accès qui ne dit pas la portée de sa garde se relit
   * comme une garde complète (constat C1 de l'audit adversarial).
   */
  private async _getBlockedSocketIdsInRoom(userId: string, conversationId: string): Promise<TypingAudienceVerdict> {
    // #20990 — la lecture est bornée par les CONNEXIONS, pas par
    // l'APPARTENANCE, et ce n'est pas une approximation : la ligne qui suivait
    // l'ancienne lecture intersectait DÉJÀ avec `connectedUsers`
    // (`.filter(id => this.connectedUsers.has(id))`). Demander directement cet
    // ensemble rend le MÊME résultat — c'est la question posée à la base qui
    // change, pas la réponse. Le typeur entre dans la borne parce que
    // `typerIsRegistered` se lit sur SA ligne de participation (voir plus bas).
    //
    // La borne porte donc sur une quantité que la passerelle CONTRÔLE (ses
    // connexions) au lieu d'une qu'elle ne contrôle pas (les membres) : ce qui
    // VOYAGE et se désérialise cesse de croître avec l'appartenance.
    //
    // Ce qu'on ne sait PAS, et qu'il serait malhonnête d'affirmer ici (constat
    // C3 de l'audit adversarial, qui a renversé la première version de ce
    // commentaire) : le PLAN retenu. `Participant` indexe `[conversationId,
    // isActive]` et `[userId, isActive]`, mais PAS `[conversationId, userId]` —
    // le multiplanificateur a donc deux candidats, et selon celui qu'il prend
    // le nombre de documents EXAMINÉS peut rester celui d'avant (filtre `$in`
    // résiduel) ou devenir une borne d'index PAR élément du `$in`. Sur un
    // tête-à-tête avec une passerelle très peuplée, le second régime est pire
    // que la lecture d'avant. Aucun `explain()` n'a été exécuté : la mesure et
    // la piste d'une borne par les sockets de la ROOM sont #21082.
    //
    // #21083 — la borne nomme AUSSI la ligne du frappeur par son `id`, et la
    // projection ramène cet `id`. Sans la clause, la ligne d'un invité de lien
    // ne peut PAS revenir — `Participant.userId` est nul pour lui, donc aucune
    // valeur de la borne ne la nomme — et son absence était lue comme une
    // PREUVE qu'il n'a pas de cercle, verdict qu'héritait du même coup tout
    // inscrit dont la ligne venait de cesser d'être active. La clause coûte une
    // disjonction sur `_id`, c'est-à-dire la lecture la mieux indexée de Mongo.
    const boundedKeys = [...new Set([...this.connectedUsers.keys(), userId])];
    const scan = await scanActiveParticipants<TypingAudienceRow>(
      this.prisma,
      conversationId,
      { id: true, userId: true },
      {
        narrowing: [{ OR: [{ userId: { in: boundedKeys } }, { id: userId }] }],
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
    const onlineParticipantUserIds = participants
      .map(p => p.userId)
      .filter((id): id is string => !!id && id !== userId && this.connectedUsers.has(id));
    if (onlineParticipantUserIds.length === 0) return { kind: 'broadcast', excludedSocketIds: [] };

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
    const hiddenUserIds = typerParticipationOf(participants, userId) === 'link-guest'
      ? await getBlockedUserIdsAmong(this.prisma, userId, onlineParticipantUserIds)
      : await this._typingDeniedAmong(userId, onlineParticipantUserIds);
    if (hiddenUserIds.size === 0) return { kind: 'broadcast', excludedSocketIds: [] };

    return {
      kind: 'broadcast',
      excludedSocketIds: [...hiddenUserIds].flatMap(id => [...(this.userSockets.get(id) ?? [])]),
    };
  }

  /** The members the law refuses `dm.typing` from `typerId` — blocking included. */
  private async _typingDeniedAmong(typerId: string, viewerIds: readonly string[]): Promise<Set<string>> {
    const verdicts = await pairAccessAmong(this.prisma, {
      feature: 'dm.typing',
      subjectId: typerId,
      otherIds: viewerIds,
      subjectIs: 'target',
    });
    return new Set(viewerIds.filter((id) => verdicts.get(id)?.allowed !== true));
  }

  private _untrackTyping(socketId: string, conversationId: string): void {
    const existing = this.activeTypers.get(socketId);
    if (!existing) return;
    const filtered = existing.filter(t => t.conversationId !== conversationId);
    if (filtered.length === 0) this.activeTypers.delete(socketId);
    else this.activeTypers.set(socketId, filtered);
  }

  /**
   * Gère l'événement typing:start
   */
  async handleTypingStart(socket: Socket, data: { conversationId: string }): Promise<void> {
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
          await socket.leave(ROOMS.conversation(normalizedId));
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

      // Vérifier les préférences de confidentialité
      const shouldShowTyping = await this.privacyPreferencesService.shouldShowTypingIndicator(
        userId,
        connectedUser.isAnonymous
      );
      if (!shouldShowTyping) {
        return;
      }

      const identity = await this._resolveTypingIdentity(userId, connectedUser.isAnonymous);
      if (!identity) return;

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
      this._trackTyping(socket.id, normalizedId, userId, identity.username, identity.displayName);

      const typingEvent: TypingEvent = {
        userId: userId,
        username: identity.username,
        displayName: identity.displayName,
        conversationId: normalizedId,
        isTyping: true
      };

      const throttleKey = `${userId}:${normalizedId}`;
      const now = Date.now();
      const lastEmitAt = this.typingThrottleMap.get(throttleKey) ?? 0;
      if (now - lastEmitAt < StatusHandler.TYPING_THROTTLE_MS) return;
      this.typingThrottleMap.set(throttleKey, now);
      if (this.typingThrottleMap.size > StatusHandler.TYPING_THROTTLE_CLEANUP_SIZE) {
        this._evictStaleThrottleEntries();
      }

      const room = ROOMS.conversation(normalizedId);
      const verdict = await this._getBlockedSocketIdsInRoom(userId, normalizedId);
      if (verdict.kind === 'withhold') {
        logger.warn('typing broadcast withheld — audience unproven', { userId, conversationId: normalizedId, cause: verdict.cause });
        return;
      }
      const blockedSocketIds = verdict.excludedSocketIds;
      const emitter = blockedSocketIds.length > 0 ? socket.to(room).except([...blockedSocketIds]) : socket.to(room);
      emitter.emit(SERVER_EVENTS.TYPING_START, typingEvent);
    } catch (error) {
      logger.error('typing:start failed', { error });
    }
  }

  /**
   * Gère l'événement typing:stop
   */
  async handleTypingStop(socket: Socket, data: { conversationId: string }): Promise<void> {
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
    // every start that cleared the participant and privacy gates. So the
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
    //  · An entry ⇒ the start already passed the participant and privacy
    //    gates when it was broadcast. Re-checking them here can only refuse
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
    this._untrackTyping(socket.id, normalizedId);
    // A retraction ends the typing burst — whether the client asked for it or
    // left the conversation — so drop the throttle window for this
    // (user, conversation): the next typing:start is a NEW burst and must not
    // be swallowed by the 2s coalescing guard (start→stop→start is the common
    // "send a message then immediately type the next" flow, and
    // leave→re-enter→type is its equivalent across a conversation switch).
    this.typingThrottleMap.delete(`${userId}:${normalizedId}`);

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
    const anotherIsTyping = [...(this.userSockets.get(userId) ?? [])].some(
      sid => sid !== socket.id &&
        (this.activeTypers.get(sid) ?? []).some(t => t.conversationId === normalizedId)
    );
    if (!anotherIsTyping) {
      const room = ROOMS.conversation(normalizedId);
      const verdict = await this._getBlockedSocketIdsInRoom(userId, normalizedId);
      if (verdict.kind === 'withhold') {
        logger.warn('typing broadcast withheld — audience unproven', { userId, conversationId: normalizedId, cause: verdict.cause });
        return;
      }
      const blockedSocketIds = verdict.excludedSocketIds;
      const emitter = blockedSocketIds.length > 0 ? socket.to(room).except([...blockedSocketIds]) : socket.to(room);
      emitter.emit(SERVER_EVENTS.TYPING_STOP, typingEvent);
    }
  }

  /**
   * Résout l'identité de frappe d'un utilisateur : son `username` (handle) et son
   * `displayName` (nom à afficher).
   *
   * `displayName` suit l'ordre : displayName explicite > « Prénom Nom » > username.
   *
   * For anonymous users, resolve from Participant table — un participant anonyme n'a
   * pas de handle, donc `username` retombe sur le nom d'affichage.
   * For registered users, resolve from User table.
   */
  private async _resolveTypingIdentity(
    userId: string,
    isAnonymous: boolean
  ): Promise<{ username: string; displayName: string } | null> {
    const cacheKey = `${isAnonymous ? 'anon' : 'user'}:${userId}`;
    const cached = this.identityCache.get(cacheKey);
    if (cached) {
      return { username: cached.username, displayName: cached.displayName };
    }

    if (isAnonymous) {
      // userId is actually a participantId for anonymous users
      const participant = await this.prisma.participant.findUnique({
        where: { id: userId },
        select: {
          id: true,
          displayName: true,
          nickname: true
        }
      });

      if (!participant) {
        logger.warn('typing — anonymous participant not found', { participantId: userId });
        return null;
      }

      const displayName = participant.nickname || participant.displayName;
      const identity = { username: displayName, displayName };
      this.identityCache.set(cacheKey, identity);
      return identity;
    } else {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          firstName: true,
          lastName: true,
          displayName: true
        }
      });

      if (!dbUser) {
        logger.warn('typing — registered user not found', { userId });
        return null;
      }

      const displayName =
        dbUser.displayName ||
        `${dbUser.firstName || ''} ${dbUser.lastName || ''}`.trim() ||
        dbUser.username;
      const identity = { username: dbUser.username, displayName };
      this.identityCache.set(cacheKey, identity);
      return identity;
    }
  }
}
