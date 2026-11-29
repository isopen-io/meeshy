/**
 * Reaction Handler
 * Gère les réactions aux messages (ajout, suppression, synchronisation)
 */

import type { MeeshySocket as Socket, MeeshyIOServer as SocketIOServer } from '../typed-socket';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../services/notifications/NotificationService';
import { notifyReactionAdded, notifyReactionRemoved } from '../../services/notifications/reactionNotify';
import { ReactionService } from '../../services/ReactionService.js';
import { getConnectedUser, normalizeConversationId, type SocketUser } from '../utils/socket-helpers';
import type { AckOf, AckResponseOf, ReactionUpdateEventData } from '@meeshy/shared/types/socketio-events';
import { SERVER_EVENTS, RATE_LIMIT_REFUSAL_MESSAGE } from '@meeshy/shared/types/socketio-events';
import { validateSocketEvent } from '../../middleware/validation.js';
import { SocketReactionAddSchema, SocketReactionRemoveSchema } from '../../validation/socket-event-schemas.js';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import type { RedisDeliveryQueue } from '../../services/RedisDeliveryQueue';
import { enqueueOfflineReactionEvent, type ReactionEventType } from '../reactionOfflineQueue';
import { reactionAudienceTarget } from '../reactionAudience';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control.js';
import { emitServerEvent } from '../serverEmit';
import { emitConversationActivityUpdate } from '../emitConversationActivityUpdate';
import { queuedVariantOf, type QueuedPayloadFor } from '../queuedEventContract';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { E2eeSignalChannelRequiredError } from '../../services/e2ee/e2ee-signal-channel';

const logger = enhancedLogger.child({ module: 'ReactionHandler' });

export interface ReactionHandlerDependencies {
  io: SocketIOServer;
  prisma: PrismaClient;
  notificationService: NotificationService;
  reactionService: ReactionService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  deliveryQueue?: RedisDeliveryQueue | null;
}

export class ReactionHandler {
  private io: SocketIOServer;
  private prisma: PrismaClient;
  private notificationService: NotificationService;
  private reactionService: ReactionService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private deliveryQueue: RedisDeliveryQueue | null;
  private rateLimiter = getSocketRateLimiter();

  constructor(deps: ReactionHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.notificationService = deps.notificationService;
    this.reactionService = deps.reactionService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.deliveryQueue = deps.deliveryQueue ?? null;
  }

  /**
   * Injected after construction by `MeeshySocketIOManager.setDeliveryQueue`
   * (same instance shared with MessageHandler and the REST broadcast path),
   * since the queue is built once `server.ts` has the Redis-backed CacheStore.
   */
  setDeliveryQueue(queue: RedisDeliveryQueue): void {
    this.deliveryQueue = queue;
  }

  /**
   * Ajoute une réaction à un message
   */
  async handleReactionAdd(
    socket: Socket,
    data: { messageId: string; emoji: string },
    callback?: AckOf<'reaction:add'>
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketReactionAddSchema, data);
      if (schemaValidation.success === false) {
        if (callback) callback({ success: false, error: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        logger.error('reaction:add — unauthenticated socket', { socketId: socket.id });
        const errorResponse: AckResponseOf<'reaction:add'> = {
          success: false,
          error: 'User not authenticated'
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const user = userResult?.user;
      const userId = userResult?.realUserId || userIdOrToken;
      const isAnonymous = user?.isAnonymous || false;

      const rateLimitAllowed = await this.rateLimiter.checkLimit(userId, SOCKET_RATE_LIMITS.REACTION_ADD);
      if (!rateLimitAllowed) {
        const info = this.rateLimiter.getRateLimitInfo(userId, SOCKET_RATE_LIMITS.REACTION_ADD);
        if (callback) callback({ success: false, error: RATE_LIMIT_REFUSAL_MESSAGE });
        socket.emit(SERVER_EVENTS.ERROR, {
          message: `Too many reactions. Please wait ${Math.ceil(info.resetIn / 1000)} seconds.`
        });
        return;
      }

      const resolved = await this._resolveReactionContext(user, userId, isAnonymous, validated.messageId);
      if (!resolved) {
        const errorResponse: AckResponseOf<'reaction:add'> = { success: false, error: 'Could not resolve participant' };
        if (callback) callback(errorResponse);
        return;
      }
      const { participantId, conversationId } = resolved;

      const reactionService = this.reactionService;

      const addResult = await reactionService.addReaction({
        messageId: validated.messageId,
        emoji: validated.emoji,
        participantId
      });

      if (!addResult) {
        const errorResponse: AckResponseOf<'reaction:add'> = {
          success: false,
          error: 'Failed to add reaction'
        };
        if (callback) callback(errorResponse);
        return;
      }

      const { reaction } = addResult;

      if (addResult.unchanged) {
        // Idempotent no-op: the participant already had exactly this emoji on
        // this message (optimistic-UI double-fire, a socket retry after a lost
        // ACK, or a second device echoing the same tap). Nothing changed in the
        // DB, so reply success but skip the REACTION_ADDED broadcast and the
        // author notification — re-emitting them spams every participant in the
        // room and re-notifies the author for a reaction that never changed
        // state. Mirrors handleReactionRemove's already-absent guard below.
        if (callback) callback({ success: true, data: reaction });
        return;
      }

      // The reaction is now PERSISTED. ACK immediately: everything below (the
      // conversation lookup, the aggregation read `createUpdateEvent`, the
      // broadcasts and the offline enqueue) is a post-success side-effect. A
      // transient failure in those reads must NOT flip the ACK to failure — that
      // would make the client roll back a reaction already committed to the DB
      // and leave peers uninformed until the next reaction:sync. The success
      // response is sent here, before any further await, so the aggregation read
      // can never gate it.
      const successResponse: AckResponseOf<'reaction:add'> = {
        success: true,
        data: reaction
      };
      if (callback) callback(successResponse);

      // Fire-and-forget post-success side-effects so errors in the broadcast or
      // the notification do not confuse the already-confirmed client response.
      // Wrapped in its own try/catch so a throw never reaches the outer catch
      // (which would double-invoke the callback with failure).
      //
      // #20991 — **plus AUCUNE lecture ne se tient entre la réaction commise et
      // ses deux sorties.** L'adresse vient de `_resolveReactionContext`, qui la
      // lisait déjà avant l'écriture (une lecture de moins, et un mode de panne
      // de moins), et l'agrégation est récupérable
      // (`_reactionUpdateEventBestEffort`). Ce `try` ne garde donc plus que des
      // appels synchrones et des promesses détachées, chacune avec son `.catch` :
      // il ne peut plus priver l'enfilage, qui est le seul canal d'un pair hors
      // ligne et que rien ne rejoue.
      //
      // Ce bloc ne vérifie PLUS que le message existe encore, et c'est raisonné :
      // la seule chose que la relecture prouvait était l'absence de suppression
      // PHYSIQUE dans la fenêtre — un purgeur de conversation obsolète, le
      // nettoyage d'un téléversement échoué —, auquel cas la charge arrive chez
      // des clients fail-closed sur un message inconnu (web « message inconnu ⇒
      // rien ne change », iOS `upsertPatch` sur une ligne absente). Un événement
      // sans effet y coûte zéro, là où une entrée de file perdue coûte la
      // réaction définitivement.
      try {
        const updateEvent = await this._reactionUpdateEventBestEffort(
          validated.messageId,
          validated.emoji,
          'add',
          participantId,
          conversationId,
          userId
        );

        // Multi-réactions (2026-08-18) : un add n'évince plus jamais un
        // emoji précédent — aucun retrait compensatoire à diffuser.
        this._broadcastReactionEventWithConversationId(conversationId, updateEvent, SERVER_EVENTS.REACTION_ADDED)
          .catch(err => logger.error('reaction:add broadcast failed', { error: err, conversationId }));
        // `.catch` OBLIGATOIRE, comme sur la diffusion deux lignes plus haut
        // (leçon 230). Le `try` englobant n'attrape qu'un `throw` SYNCHRONE :
        // ce site-ci et ses trois voisins vivaient sans garde de promesse
        // alors que le site du dessus l'avait — la règle était appliquée à
        // l'appel qu'on venait d'écrire, pas à la famille.
        void this._enqueueOfflineReactionEvent(conversationId, participantId, 'reaction-added', validated.messageId, validated.emoji, updateEvent)
          .catch(err => logger.error('reaction:add offline enqueue rejected', { error: err, conversationId }));
        this._emitListLastReaction(conversationId, userId);
      } catch (sideEffectError) {
        // Reaction is persisted and the client already ACKed; the broadcast is
        // best-effort. Peers reconcile on the next reaction:sync.
        logger.error('reaction:add post-success side-effects failed', { error: sideEffectError });
      }
      // `_createReactionNotification` avale ses erreurs — mais c'est une
      // propriété du COLLABORATEUR, jamais une garantie du site d'appel
      // (leçon 230), et ce commentaire l'énonçait comme si c'en était une. Cet
      // appel est HORS du try/catch ci-dessus : rien d'autre que le `.catch`
      // ne se tient entre un rejet et l'arrêt du process sous Node 22.
      void this._createReactionNotification(validated.messageId, validated.emoji, participantId, isAnonymous, reaction.id)
        .catch(err => logger.error('reaction:add notification rejected', { error: err, messageId: validated.messageId }));
    } catch (error: unknown) {
      logger.error('reaction:add failed', { error });
      const errorResponse: AckResponseOf<'reaction:add'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to add reaction',
        ...(error instanceof E2eeSignalChannelRequiredError ? { code: error.code } : {})
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Supprime une réaction d'un message
   */
  async handleReactionRemove(
    socket: Socket,
    data: { messageId: string; emoji: string },
    callback?: AckOf<'reaction:remove'>
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketReactionRemoveSchema, data);
      if (schemaValidation.success === false) {
        if (callback) callback({ success: false, error: schemaValidation.error });
        return;
      }
      const validated = schemaValidation.data;

      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        const errorResponse: AckResponseOf<'reaction:remove'> = {
          success: false,
          error: 'User not authenticated'
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const user = userResult?.user;
      const userId = userResult?.realUserId || userIdOrToken;
      const isAnonymous = user?.isAnonymous || false;

      const rateLimitAllowed = await this.rateLimiter.checkLimit(userId, SOCKET_RATE_LIMITS.REACTION_REMOVE);
      if (!rateLimitAllowed) {
        const info = this.rateLimiter.getRateLimitInfo(userId, SOCKET_RATE_LIMITS.REACTION_REMOVE);
        if (callback) callback({ success: false, error: RATE_LIMIT_REFUSAL_MESSAGE });
        socket.emit(SERVER_EVENTS.ERROR, {
          message: `Too many reaction changes. Please wait ${Math.ceil(info.resetIn / 1000)} seconds.`
        });
        return;
      }

      const resolved = await this._resolveReactionContext(user, userId, isAnonymous, validated.messageId);
      if (!resolved) {
        const errorResponse: AckResponseOf<'reaction:remove'> = { success: false, error: 'Could not resolve participant' };
        if (callback) callback(errorResponse);
        return;
      }
      const { participantId, conversationId } = resolved;

      const reactionService = this.reactionService;

      const removed = await reactionService.removeReaction({
        messageId: validated.messageId,
        emoji: validated.emoji,
        participantId
      });

      if (!removed) {
        // Idempotent: the reaction is already absent — the caller's desired
        // end-state is achieved. Reply success (no broadcast, nothing changed)
        // instead of an error, which the client would treat as a failed un-react
        // and roll the optimistic removal back, re-showing a reaction that is
        // gone. Mirrors the idempotent REST DELETE (R-GW2) and the add path's
        // P2002 handling.
        if (callback) callback({ success: true });
        return;
      }

      // The removal is now PERSISTED. ACK immediately: the conversation lookup,
      // the aggregation read `createUpdateEvent`, the broadcast and the offline
      // enqueue below are post-success side-effects. A transient failure in
      // those reads must NOT flip the ACK to failure — that would make the client
      // roll its optimistic un-react back and re-show a reaction that is already
      // gone from the DB.
      const successResponse: AckResponseOf<'reaction:remove'> = { success: true };
      if (callback) callback(successResponse);

      // Wrapped in its own try/catch so a throw never reaches the outer catch
      // (which would double-invoke the callback with failure).
      //
      // #20991 — le jumeau EXACT du chemin d'ajout, et il reçoit le même
      // traitement : l'adresse vient de la résolution d'avant l'écriture,
      // l'agrégation est récupérable, et l'entrée de file hors ligne ne dépend
      // plus d'aucune lecture. Un lot qui n'aurait corrigé que l'ajout aurait
      // laissé le retrait d'une réaction se perdre pour les absents — la moitié
      // du symptôme, sous la même forme.
      try {
        const updateEvent = await this._reactionUpdateEventBestEffort(
          validated.messageId,
          validated.emoji,
          'remove',
          participantId,
          conversationId,
          userId
        );
        this._broadcastReactionEventWithConversationId(conversationId, updateEvent, SERVER_EVENTS.REACTION_REMOVED)
          .catch(err => logger.error('reaction:remove broadcast failed', { error: err, conversationId }));
        void this._enqueueOfflineReactionEvent(conversationId, participantId, 'reaction-removed', validated.messageId, validated.emoji, updateEvent)
          .catch(err => logger.error('reaction:remove offline enqueue rejected', { error: err, conversationId }));
        this._emitListLastReaction(conversationId, userId);
      } catch (sideEffectError) {
        // Removal is persisted and the client already ACKed; the broadcast is
        // best-effort. Peers reconcile on the next reaction:sync.
        logger.error('reaction:remove post-success side-effects failed', { error: sideEffectError });
      }
      // Le symétrique exact du `void this._createReactionNotification(…)` du
      // chemin d'ajout : la réaction défaite emporte la notification qu'elle
      // avait produite. HORS du try/catch ci-dessus, comme l'ajout — un échec
      // du broadcast ne doit pas sauter le retrait, ni l'inverse.
      void this._retractReactionNotification(validated.messageId, validated.emoji, participantId, isAnonymous)
        .catch(err => logger.error('reaction:remove notification retraction rejected', { error: err, messageId: validated.messageId }));
    } catch (error: unknown) {
      logger.error('reaction:remove failed', { error });
      const errorResponse: AckResponseOf<'reaction:remove'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to remove reaction'
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Synchronise les réactions d'un message
   */
  async handleReactionSync(
    socket: Socket,
    messageId: string,
    callback?: AckOf<'reaction:request-sync'>
  ): Promise<void> {
    try {
      const userIdOrToken = this.socketToUser.get(socket.id);
      if (!userIdOrToken) {
        logger.error('reaction:sync — unauthenticated socket', { socketId: socket.id });
        const errorResponse: AckResponseOf<'reaction:request-sync'> = {
          success: false,
          error: 'User not authenticated'
        };
        if (callback) callback(errorResponse);
        return;
      }

      const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
      const user = userResult?.user;
      const userId = userResult?.realUserId || userIdOrToken;
      const isAnonymous = user?.isAnonymous || false;

      const syncAllowed = await this.rateLimiter.checkLimit(userId, SOCKET_RATE_LIMITS.REACTION_SYNC);
      if (!syncAllowed) {
        if (callback) callback({ success: false, error: RATE_LIMIT_REFUSAL_MESSAGE });
        return;
      }

      // La synchronisation n'a pas d'adresse à servir — elle répond à l'appelant
      // par son accusé — donc elle ne retient que le participant de la paire.
      const resolved = await this._resolveReactionContext(user, userId, isAnonymous, messageId);
      if (!resolved) {
        const errorResponse: AckResponseOf<'reaction:request-sync'> = { success: false, error: 'Could not resolve participant' };
        if (callback) callback(errorResponse);
        return;
      }
      const { participantId } = resolved;

      const reactionService = this.reactionService;

      const reactionSync = await reactionService.getMessageReactions({
        messageId,
        currentParticipantId: participantId
      });

      const successResponse: AckResponseOf<'reaction:request-sync'> = {
        success: true,
        data: reactionSync
      };
      if (callback) callback(successResponse);
    } catch (error: unknown) {
      logger.error('reaction:sync failed', { error });
      const errorResponse: AckResponseOf<'reaction:request-sync'> = {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to sync reactions'
      };
      if (callback) callback(errorResponse);
    }
  }

  /**
   * Résout le Participant.id gaté par l'appartenance à la conversation du message.
   *
   * Registered : messageId → conversationId, puis Participant actif pour ce user
   * dans CETTE conversation.
   *
   * Anonyme : un Participant anonyme est lié à EXACTEMENT une conversation (créé
   * au join d'un lien de partage — voir AuthHandler._authenticateAnonymousUser).
   * On vérifie donc que le message appartient bien à la conversation de l'anon
   * AVANT de faire confiance à `user.participantId` en mémoire. Sans ce gate, un
   * anon qui a rejoint la conversation A pouvait passer un messageId de la
   * conversation B et lire, via `reaction:request-sync`, la liste des réacteurs
   * de B (displayName, avatar) — divulgation cross-conversation (IDOR). Le gate
   * ré-affirme aussi `isActive`, donc un anon banni/retiré depuis le connect est
   * rejeté. Miroir de `resolveParticipant` (utils/participant-resolver.ts), déjà
   * appliqué aux handlers typing:*.
   */
  /**
   * Le participant ET l'adresse, rendus ENSEMBLE — parce que la seule lecture
   * de cette méthode les porte tous les deux (#20991).
   *
   * Elle ne rendait que le `participantId` et JETAIT le `conversationId`
   * qu'elle venait de lire ; les deux blocs post-accusé relisaient donc la
   * MÊME ligne, par un second `message.findUnique`. Cette seconde lecture
   * était à la fois un aller-retour base de trop sur le chemin le plus chaud
   * des réactions, et un MODE DE PANNE : elle vivait dans le `try` dont le
   * `catch` ne fait que journaliser, si bien qu'un accroc transitoire y perdait
   * l'adresse — donc la diffusion de room ET l'entrée de file hors ligne, le
   * seul canal d'un pair absent, que rien ne rejoue.
   *
   * Rendre l'adresse d'ici ne la rend pas seulement moins chère : elle est
   * désormais connue AVANT l'écriture, donc plus aucune lecture ne se tient
   * entre la réaction commise et ses deux sorties.
   */
  private async _resolveReactionContext(
    user: SocketUser | undefined,
    userId: string,
    isAnonymous: boolean,
    messageId: string
  ): Promise<{ readonly participantId: string; readonly conversationId: string } | undefined> {
    // Guard: a `messageId` still carrying a client-generated optimistic id
    // (`cid_<uuid>`) — or anything not a 24-hex Mongo ObjectId — must NEVER reach
    // prisma.message.findUnique, which throws P2023 ("Malformed ObjectID") and
    // aborts the whole reaction flow. The optimistic row is not yet reconciled to
    // its server id, so we skip gracefully; the caller replies "Could not resolve
    // participant" and the client retries after the send ACK reconciles the cid.
    if (!isValidObjectId(messageId)) {
      logger.warn('reaction — unreconciled optimistic messageId, skipping', { messageId });
      return undefined;
    }

    const msg = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { conversationId: true }
    });
    if (!msg) return undefined;

    if (isAnonymous) {
      const participantId = user?.participantId;
      if (!participantId) return undefined;
      const anonParticipant = await this.prisma.participant.findFirst({
        where: { id: participantId, conversationId: msg.conversationId, ...PARTICIPATION_VIVANTE },
        select: { id: true }
      });
      return anonParticipant ? { participantId, conversationId: msg.conversationId } : undefined;
    }

    const participant = await this.prisma.participant.findFirst({
      where: { userId, conversationId: msg.conversationId, ...PARTICIPATION_VIVANTE },
      select: { id: true }
    });
    return participant ? { participantId: participant.id, conversationId: msg.conversationId } : undefined;
  }

  /**
   * L'agrégation, ou RIEN — et « rien » est un état déclaré du contrat
   * (`ReactionUpdateEvent.aggregation`, #20991).
   *
   * C'est la seule lecture qui subsiste entre la réaction commise et ses deux
   * sorties, et c'est elle que l'issue nomme. Elle est désormais RÉCUPÉRABLE :
   * une panne rend l'événement sans son agrégat, et les deux sorties partent
   * quand même. La file est la plus exposée des deux — la diffusion est
   * légitimement best-effort, les pairs en ligne se réconciliant au prochain
   * `reaction:sync`, tandis que l'entrée de file est le SEUL canal d'un absent
   * et que rien ne la rejoue : une lecture tombée lui coûtait la réaction
   * définitivement.
   *
   * **Aucune agrégation de substitution n'est fabriquée ici**, et c'est la
   * décision du lot : `{ count: 0 }` comme `participantIds: []` sont des
   * AFFIRMATIONS, pas des silences, et la seconde détruit — iOS cale le nombre
   * de lignes d'un emoji sur l'agrégat servi (`ReactionLedger.calibrated`),
   * donc une liste vide mais non nulle élague toutes les lignes attribuées à
   * autrui. L'absence du champ est au contraire l'état que les deux clients
   * natifs déclarent déjà, chacun avec son chemin de delta testé.
   */
  private async _reactionUpdateEventBestEffort(
    messageId: string,
    emoji: string,
    action: 'add' | 'remove',
    participantId: string,
    conversationId: string,
    userId: string
  ): Promise<ReactionUpdateEventData> {
    try {
      return await this.reactionService.createUpdateEvent(
        messageId,
        emoji,
        action,
        participantId,
        conversationId,
        userId
      );
    } catch (error: unknown) {
      logger.error('reaction aggregation read failed — serving the event without it', {
        error,
        messageId,
        conversationId,
        action,
      });
      return { messageId, conversationId, participantId, userId, emoji, action, timestamp: new Date() };
    }
  }

  /**
   * La ligne de LISTE apprend la dernière réaction (#7545), relue depuis la
   * base — un ajout comme un retrait convergent sur la même valeur — et le rang
   * de la ligne, servi à CHAQUE participant (#9026).
   */
  private _emitListLastReaction(conversationId: string, userId: string): void {
    void emitConversationActivityUpdate(this.prisma, this.io, {
      conversationId,
      updatedByUserId: userId,
      reaction: true,
      onError: (error) => logger.error('conversation:updated lastReaction failed', { error, conversationId }),
    }).catch((error: unknown) => logger.error('conversation:updated lastReaction rejected', { error, conversationId }));
  }

  /**
   * Broadcaster un événement de réaction
   */
  private async _broadcastReactionEventWithConversationId(
    conversationId: string,
    // Cycle 101 — `unknown` ici ANNULAIT le contrat pour l'émission ci-dessous :
    // la garde d'un `MeeshySocket` ne vaut que jusqu'au premier paramètre non
    // typé (leçon du cycle 100, `SocialEventsHandler`). `createUpdateEvent`
    // rend déjà exactement cette forme.
    updateEvent: ReactionUpdateEventData,
    eventType: typeof SERVER_EVENTS.REACTION_ADDED | typeof SERVER_EVENTS.REACTION_REMOVED
  ): Promise<void> {
    const normalizedConversationId = await normalizeConversationId(
      conversationId,
      (where) => this.prisma.conversation.findUnique({ where, select: { id: true, identifier: true } })
    );
    // #20989 — la room de conversation PLUS les rooms personnelles. Un pair qui
    // a FERMÉ le fil a quitté la première et garde la seconde, et la file hors
    // ligne le saute parce qu'il est CONNECTÉ : les deux canaux le manquaient.
    // La loi, son coût et l'arbitrage « ids, pas de contenu » sont écrits une
    // fois dans `reactionAudience.ts`.
    const target = await reactionAudienceTarget(this.prisma, normalizedConversationId, {
      onError: (error) => logger.error('reaction audience read failed — falling back to the conversation room', { conversationId: normalizedConversationId, error }),
    });
    emitServerEvent(this.io.to(target), eventType, updateEvent);
  }

  /**
   * Offline delivery queue for reaction add/remove — mirrors
   * `MessageHandler._enqueueOfflineEventForParticipants` for edits/deletes.
   *
   * Delegates to `enqueueOfflineReactionEvent`, the single implementation now
   * also used by the REST reaction routes and the agent reaction path (via
   * `broadcastReactionMutation` / `MeeshySocketIOManager`). This handler used to
   * own the only copy, which is exactly why the other five reaction writers
   * could ship without the offline audience and nothing signalled it.
   */
  private async _enqueueOfflineReactionEvent(
    conversationId: string,
    actorParticipantId: string | null | undefined,
    eventType: ReactionEventType,
    messageId: string,
    emoji: string,
    payload: QueuedPayloadFor<ReactionEventType>
  ): Promise<void> {
    await enqueueOfflineReactionEvent(
      { deliveryQueue: this.deliveryQueue, prisma: this.prisma, connectedUsers: this.connectedUsers },
      { conversationId, actorParticipantId, messageId, emoji, ...queuedVariantOf(eventType, payload) }
    );
  }

  /**
   * Créer une notification de réaction
   */
  private async _createReactionNotification(
    messageId: string,
    emoji: string,
    reactorId: string,
    isAnonymous: boolean,
    _reactionId: string
  ): Promise<void> {
    // Source unique partagée avec la route REST `POST /reactions`
    // (cf. notifyReactionAdded) — évite la dérive entre transports qui avait
    // fait disparaître les notifs de réaction sur le chemin outbox/REST.
    await notifyReactionAdded(
      { prisma: this.prisma, notificationService: this.notificationService },
      { messageId, reactorParticipantId: reactorId, emoji, isAnonymous }
    ).catch((error) => {
      logger.error('reaction notification creation failed', { error });
    });
  }

  /**
   * Retirer la notification qu'une réaction avait produite, quand elle est
   * défaite.
   *
   * Source unique partagée avec les routes REST (cf. `notifyReactionRemoved`),
   * pour la même raison que le jumeau d'ajout juste au-dessus : c'est la
   * divergence entre transports qui avait fait disparaître les notifs de
   * réaction sur le chemin outbox/REST, et rien n'empêchait la même divergence
   * de s'installer sur le retrait.
   *
   * Le `try/catch` est INDISPENSABLE et non défensif : les deux appelants
   * DÉTACHENT cette promesse par `void`, si bien qu'un rejet sans écouteur
   * terminerait le process sous le `--unhandled-rejections=throw` par défaut de
   * Node 22 (cf. CLAUDE.md § « `void p` exige TOUJOURS `p.catch(...)` »).
   *
   * `try/catch` plutôt qu'un `.catch` sur la promesse rendue, parce que les
   * deux gardes sont DISJOINTES : un `.catch` n'attrape que le rejet, jamais un
   * throw SYNCHRONE de l'appel lui-même — et celui-ci se produit pour de vrai
   * dès qu'un double de test ne stub pas la fonction. Le `try/catch` couvre les
   * deux, et c'est la seule forme qui rende la promesse non-rejetante quoi
   * qu'il arrive, ce que le `void` des appelants EXIGE.
   */
  private async _retractReactionNotification(
    messageId: string,
    emoji: string,
    reactorId: string,
    isAnonymous: boolean
  ): Promise<void> {
    try {
      await notifyReactionRemoved(
        { prisma: this.prisma, notificationService: this.notificationService },
        { messageId, reactorParticipantId: reactorId, emoji, isAnonymous }
      );
    } catch (error) {
      logger.error('reaction notification retraction failed', { error });
    }
  }
}
