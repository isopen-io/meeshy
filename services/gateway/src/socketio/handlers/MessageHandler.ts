/**
 * Message Handler
 * Gère l'envoi et le broadcast des messages
 *
 * Unified Participant model: messages use senderId pointing to Participant.
 * No more anonymousSenderId / anonymousSender dual path.
 */

// Cycle 101 (bis) — ce handler est le ONZIÈME et DERNIER basculé sur
// `MeeshySocket` : ses émissions sont désormais vérifiées à la compilation
// contre `ServerToClientEvents`, comme celles des dix autres (cycles 99, 100).
//
// Le flip butait sur deux dettes, l'une derrière l'autre :
//
//  1. `message:edited` — le producteur omettait trois des sept champs requis
//     par `SocketIOMessage`. C'est le défaut de production que ce flip a nommé,
//     réparé par `socketio/messageEditedPayload.ts` et retenu par son cliquet.
//
//  2. `message:new` — la charge était rendue en `unknown`, que six
//     enrichissements MUTAIENT ensuite via `as Record<string, unknown>`. Un tel
//     sac de clés ne satisfait AUCUN champ requis : c'est lui qui rendait le
//     fichier entier intypable, `message:edited` compris. Les enrichissements
//     sont maintenant composés par étalement IMMUABLE, et le type inféré de
//     `buildMessageNewPayload` survit jusqu'à l'émission.
//
// Une dette annoncée s'est révélée inexistante, et c'est mesuré : `messageType`
// était donné pour bloquant, servi en `string` là où le contrat déclare l'union
// `MessageType`. Il ne l'est pas — `Message.messageType` EST déjà cette union
// (`@meeshy/shared/types/index`), donc `message.messageType || 'text'` la rend.
// Une fois le sac de clés retiré, il ne restait AUCUN blocage : ni cast, ni
// validateur au producteur.
import type { MeeshySocket, MeeshyIOServer } from '../typed-socket';
import { clientDeclaredProtection } from './messageProtectionInput';
import { sendProvenanceOf } from '../../validation/send-provenance';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { isDirectMessageBlocked } from '../../utils/direct-message-block';
import { bringSendDepsOf, bringSentGoesThrough } from '../../services/bring/bringSendLink';
import { MessagingService } from '../../services/MessagingService';
import { carriesNonTextBody } from '../../services/messaging/nonTextBody';
import { mentionsResolutionField } from '../../services/messaging/mentionsResolutionField';
import { StatusService } from '../../services/StatusService';
import { NotificationService } from '../../services/notifications/NotificationService';
import { MessageTranslationService } from '../../services/message-translation/MessageTranslationService';
import { attachmentSocketSelect, MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { readershipAudienceRooms } from '../readershipAudienceRooms';
import { serializeAttachmentForSocket } from '../serializeAttachmentForSocket';
import { transformTranslationsToArray, type MessageTranslationJSON } from '../../utils/translation-transformer';
import { emitConversationPreviewUpdate } from '../emitConversationPreviewUpdate';
import { emitMessageDeletedToAudience } from '../emitMessageDeletedToAudience';
import { enqueueForOfflineParticipants, type LiveAudienceAddress } from '../offlineParticipantQueue';
import { offlineSignedEdit, queueSigningFields } from '../editedOfflineSigning';
import { emitUnreadCountsToRecipients } from '../emitUnreadCountsToRecipients';
import { ConversationBridgeService } from '../../services/ConversationBridgeService';
import { maskedReadersOf } from '../maskedReaders';
import { autoDeliverToOnlineRecipients } from '../autoDeliveryReceipt';
import { validateMessageLength } from '../../config/message-limits';
import {
  getConnectedUser,
  normalizeConversationId,
  type SocketUser
} from '../utils/socket-helpers';
import { resolveParticipant } from '../utils/participant-resolver.js';
import { agentSenderIdentity } from './agentSenderIdentity.js';
import { agentMayReadMessage, agentReadableMessage, notifyAgentOfMessage } from './agentMessageNotification.js';
import { gatewayKeyring } from '../../services/messaging/atRestTranslationSource';
import { isServerAtRestUnavailable, queuedEventSealsAtRest } from '../../services/messaging/serverAtRest';
import { safeBroadcast } from '../serverEmit';
import { loadEditedQuote, planEditedDelivery, withEditedQuote } from '../editedQuote';
import { messageReadership, blockedReaderKeys, emitEditedToReaders } from '../editedAudience';
import { commonQuoteVariant, loadSealedQuoteAudience, sealedForEveryone, sealedQuoteReaders, sealedQuoteVariant } from '../quotedEphemeralAudience';
import { buildMessageAckData, buildMessageFailureAck, messageRateLimitRefusal, messageRefusalEvent, type MessageAckSource } from '../utils/message-ack-shaping.js';
import { messageTypeFromMimeTypes } from '../../services/messaging/attachmentMessageType.js';
import { admitLoadedMessageAttachments } from '../../services/messaging/attachmentSendAdmission';
import { BoundedTtlCache } from '../../utils/bounded-cache.js';
import type {
  MessageRequest,
  MessageResponse
} from '@meeshy/shared/types/messaging';
import type {
  SocketIOResponse,
  MessageSendData,
  MessageSendWithAttachmentsData,
} from '@meeshy/shared/types/socketio-events';
import type { Message } from '@meeshy/shared/types/index';
import { broadcastNewMessage } from '../newMessage/broadcastNewMessage';
import { buildMessageEditedCore } from '../messageEditedPayload';
import { ErrorCode, ErrorMessages } from '@meeshy/shared/types';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { resolveUsernamesToIds } from '../../services/MentionService';
import { reconcileEditedMentions, type MentionResolver } from '../../services/messaging/messageMentions';
import { editedMessageMetadata } from '../../services/messaging/editedMessageMetadata';
import type { LinkReconciler } from '../../services/messaging/messageLinks';
import { editedLinksFor, editSealsAtRest } from '../../services/messaging/atRestEdit';
import {
  admitMessageEdit,
  editRefusalCode,
  isEditRefused,
  describeEditRefusalForSocket,
} from '../../services/messaging/messageEditAdmission';
import { admitMessageDelete } from '../../services/messaging/messageDeleteAdmission';
import { isE2eePlaintextRefusal } from '../../services/messaging/e2eePlaintextAdmission';
import { writeGuardedMessageEdit } from '../../services/messaging/messageEditWrite';
import { completeModeratedMessageRemoval, moderationReasonOf, MODERATION_REASON_MESSAGE, MODERATION_REASON_REQUIRED } from '../../services/moderation/contentRemoval';
import { applyMessageRemovalEffects } from '../../services/messaging/messageRemovalEffects';
import { softDeleteMessage } from '../../services/messaging/softDeleteMessage';
import {
  admitEditedContent,
  isEditedContentRefused,
  EMPTY_EDIT_REFUSAL_MESSAGE,
} from '../../services/messaging/messageEditContent';
import { emitMentionCreated } from '../emitMentionCreated';
import { TrackingLinkService } from '../../services/TrackingLinkService';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../utils/socket-rate-limiter.js';
import { giveBackMessageSendBudgetOnReplay, spendMessageSendBudget } from '../utils/message-send-budget.js';
import type { ZmqAgentClient } from '../../services/zmq-agent/ZmqAgentClient.js';
import { AttachmentService } from '../../services/attachments/AttachmentService';
import { MessageReadStatusService } from '../../services/MessageReadStatusService.js';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService.js';
import { validateSocketEvent } from '../../middleware/validation.js';
import {
  SocketMessageSendSchema,
  SocketMessageSendWithAttachmentsSchema,
  SocketMessageEditSchema,
  SocketMessageDeleteSchema,
} from '../../validation/socket-event-schemas.js';
import { toDeviceLayer, toEncryptedPayload } from '../../validation/encryption-envelope.js';
import { enhancedLogger, performanceLogger } from '../../utils/logger-enhanced';
import type { RedisDeliveryQueue } from '../../services/RedisDeliveryQueue';
import type { QueuedVariantFor } from '../queuedEventContract';
import { discoverConversationIdsByMessageIds, withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';
import { messageRefusesPlainErasure, SIGNAL_CHANNEL_REFUSAL } from '../../services/e2ee/e2ee-signal-channel';

const handlerLogger = enhancedLogger.child({ module: 'MessageHandler' });


export interface MessageHandlerDependencies {
  io: MeeshyIOServer;
  prisma: PrismaClient;
  messagingService: MessagingService;
  translationService: MessageTranslationService;
  statusService: StatusService;
  notificationService: NotificationService;
  connectedUsers: Map<string, SocketUser>;
  socketToUser: Map<string, string>;
  stats: { messages_processed: number; errors: number };
  agentClient?: ZmqAgentClient | null;
  attachmentService: AttachmentService;
  readStatusService: MessageReadStatusService;
  privacyPreferencesService: PrivacyPreferencesService;
  deliveryQueue?: RedisDeliveryQueue | null;
  /**
   * Optionnel : sans lui, une édition socket laisse les lignes `Mention`
   * telles quelles plutôt que d'en déduire que le message ne nomme plus
   * personne (cf. `reconcileEditedMentions`, qui distingue « établi vide » de
   * « rien établi »).
   */
  mentionService?: MentionResolver | null;
  /**
   * Optionnel pour le seul bénéfice des tests : sans injection, le handler en
   * construit un sur son propre `prisma`. Le laisser à la charge du site de
   * construction rejouerait le défaut qu'on corrige — un écrivain qui oublie
   * de câbler, et l'édition socket réécrit du texte brut sans que rien ne le
   * dise.
   */
  trackingLinkService?: LinkReconciler | null;
}

export class MessageHandler {
  private io: MeeshyIOServer;
  private prisma: PrismaClient;
  private messagingService: MessagingService;
  private translationService: MessageTranslationService;
  private statusService: StatusService;
  private notificationService: NotificationService;
  private connectedUsers: Map<string, SocketUser>;
  private socketToUser: Map<string, string>;
  private stats: { messages_processed: number; errors: number };
  private agentClient: ZmqAgentClient | null;
  private attachmentService: AttachmentService;
  private readStatusService: MessageReadStatusService;
  // Le pont ✦ (G-123) — construit depuis `this.prisma`, jamais injecté : les
  // trois transports d'envoi partagent la même discipline « une instance,
  // sans état, réutilisée » que `readStatusService`.
  private bridgeService: ConversationBridgeService;
  private privacyPreferencesService: PrivacyPreferencesService;
  private deliveryQueue: RedisDeliveryQueue | null;
  private mentionService: MentionResolver | null;
  private trackingLinkService: LinkReconciler;
  private rateLimiter = getSocketRateLimiter();

  /**
   * Short-lived in-process cache for (userId, conversationId) → participantId lookups.
   * Avoids a DB findFirst query on every message send for active users.
   * TTL: 5 minutes, size-bounded (BoundedTtlCache) so a long-running gateway
   * process doesn't accumulate one entry per (user, conversation) pair forever.
   * Also invalidated on conversation leave / kick events via
   * `invalidateParticipantCache`. Key: `${userId}:${conversationId}`.
   *
   * Uses `BoundedTtlCache` (size cap + lazy/bulk TTL eviction) rather than a raw
   * `Map`: a lazily-checked TTL only reclaims a key when the SAME key is read
   * again, so a one-shot (user, conversation) sender that never sends again would
   * leak its entry forever on a long-lived gateway. The size cap hard-bounds the
   * heap regardless of read patterns, matching `StatusHandler.identityCache`.
   */
  private static readonly PARTICIPANT_CACHE_MAX_SIZE = 50_000;
  private readonly PARTICIPANT_CACHE_TTL_MS = 5 * 60 * 1000;
  private participantIdCache = new BoundedTtlCache<string, string>({
    maxSize: MessageHandler.PARTICIPANT_CACHE_MAX_SIZE,
    ttlMs: this.PARTICIPANT_CACHE_TTL_MS,
  });

  constructor(deps: MessageHandlerDependencies) {
    this.io = deps.io;
    this.prisma = deps.prisma;
    this.messagingService = deps.messagingService;
    this.translationService = deps.translationService;
    this.statusService = deps.statusService;
    this.notificationService = deps.notificationService;
    this.connectedUsers = deps.connectedUsers;
    this.socketToUser = deps.socketToUser;
    this.stats = deps.stats;
    this.agentClient = deps.agentClient ?? null;
    this.attachmentService = deps.attachmentService;
    this.readStatusService = deps.readStatusService;
    this.bridgeService = new ConversationBridgeService(deps.prisma);
    this.privacyPreferencesService = deps.privacyPreferencesService;
    this.deliveryQueue = deps.deliveryQueue ?? null;
    this.mentionService = deps.mentionService ?? null;
    this.trackingLinkService = deps.trackingLinkService ?? new TrackingLinkService(deps.prisma);
  }

  /**
   * Injected after construction by `MeeshySocketIOManager.setDeliveryQueue`
   * (same instance shared with the REST broadcast path), since the queue is
   * built once `server.ts` has the Redis-backed CacheStore ready.
   */
  setDeliveryQueue(queue: RedisDeliveryQueue): void {
    this.deliveryQueue = queue;
  }

  /**
   * Gère l'envoi d'un nouveau message (texte simple)
   */
  async handleMessageSend(
    socket: MeeshySocket,
    // Le contrat de fil PARTAGÉ, pas une transcription locale : une forme
    // recopiée ici retenait chaque champ ajouté au contrat (`sticker`, #4823)
    // sans qu'aucun témoin rougisse — la validation réelle est Zod, ci-dessous.
    data: MessageSendData,
    callback?: (response: SocketIOResponse<{ messageId: string }>) => void
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketMessageSendSchema, data);
      if (schemaValidation.success === false) {
        this._sendError(callback, schemaValidation.error, socket);
        return;
      }
      const validated = schemaValidation.data;

      const userContext = this._getUserContext(socket);
      if (!userContext) {
        this._sendError(callback, 'User not authenticated', socket);
        return;
      }

      const { participantId, userId, isAnonymous } = userContext;
      handlerLogger.debug('message:send received', { conversationId: validated.conversationId, userId: userId ?? participantId, isAnonymous });

      // Les deux budgets d'envoi, dépensés par leur unité unique — qui les REND
      // si la réponse est celle d'un rejeu (`message-send-budget.ts`, #21945).
      const sendBudget = await spendMessageSendBudget({
        limiter: this.rateLimiter,
        actorKey: userId || participantId,
        conversationId: validated.conversationId,
      });
      if (sendBudget.refusal) {
        const refusal = messageRateLimitRefusal(sendBudget.refusal);
        if (callback) callback(refusal.ack);
        socket.emit(SERVER_EVENTS.ERROR, refusal.event);
        return;
      }

      // L'enveloppe de chiffrement est recomposée depuis le VALIDÉ, par la même
      // unité que la route REST (`validation/encryption-envelope.ts`). Elle
      // était lue sur le `data` BRUT, sous un nom — `encryptedPayload` —
      // qu'aucun client n'émet et qu'aucun schéma ne produit : seul champ de
      // tout ce chemin à échapper au schéma, donc toujours `undefined`.
      const encryptedPayload = toEncryptedPayload(validated, { sessionId: (socket.data as { sessionId?: string } | undefined)?.sessionId ?? null });

      // RÈGLE JUMELLE de `MessageValidator.validateRequest` — une seule loi
      // (`carriesNonTextBody`, qui dit chaque porteur et pourquoi) : ce
      // transport est le repli documenté quand le POST REST échoue (#4039),
      // une porte restée fermée ici refuse à coup sûr sur chaque tentative.
      const validation = validateMessageLength(validated.content);
      const bodyWithoutText = carriesNonTextBody({
        encryptedPayload,
        forwardedFromId: validated.forwardedFromId,
        copyAttachmentsFromMessageId: validated.copyAttachmentsFromMessageId,
        location: validated.location,
        sticker: validated.sticker,
      });
      if (!validation.isValid && !bodyWithoutText) {
        this._sendError(callback, validation.error || 'Message invalide', socket);
        return;
      }

      if (!isAnonymous && userId) {
        const blocked = await this._isDirectMessageBlocked(validated.conversationId, userId)
          && !(await bringSentGoesThrough(bringSendDepsOf(this.prisma), { ...validated, userId }));
        if (blocked) {
          this._sendError(
            callback,
            ErrorMessages[ErrorCode.USER_BLOCKED].en,
            socket,
            ErrorCode.USER_BLOCKED
          );
          return;
        }
      }

      // Mettre à jour l'activité
      this.statusService.updateLastSeen(userId || participantId, isAnonymous);

      const resolvedParticipantId = await this._resolveParticipantId(userId, participantId, validated.conversationId, isAnonymous);
      if (!resolvedParticipantId) {
        this._sendError(callback, 'Not a participant in this conversation', socket);
        return;
      }

      const corr: Record<string, any> = {
        clientMessageId: validated.clientMessageId,
        conversationId: validated.conversationId,
        socketId: socket.id,
        participantId: resolvedParticipantId,
        isAnonymous
      };
      const handlerStart = Date.now();
      handlerLogger.info('perf:ws.message.send', {
        ...corr, step: 'ws.message.send', phase: 'start'
      });

      const messageRequest: MessageRequest = {
        conversationId: validated.conversationId,
        content: validated.content,
        // Phase 4 §6.2 — `clientMessageId` est obligatoire dans le schema
        // Zod du socket (validé à l'entrée), mais le destructure historique
        // l'oubliait — sans cette ligne le pattern catch-P2002 du
        // MessagingService ne se déclenche jamais sur le path Socket.IO
        // (qui est pourtant la surface d'envoi principale), rendant tout
        // le contrat de dedup inopérant en pratique.
        clientMessageId: validated.clientMessageId,
        originalLanguage: validated.originalLanguage,
        messageType: validated.messageType || 'text',
        replyToId: validated.replyToId,
        attachmentReplyTo: validated.attachmentReplyTo,
        storyReplyToId: validated.storyReplyToId,
        ...sendProvenanceOf(validated),
        // Diffusion : les pièces jointes du message source sont copiées côté
        // serveur (`MessageProcessor.saveMessage` → `copyAttachments`). Franchir
        // la garde sans transmettre le champ laisserait la copie muette.
        copyAttachmentsFromMessageId: validated.copyAttachmentsFromMessageId,
        encryptedPayload,
        // #14369 — la couche appareil d'un envoi hybride, à côté du clair (même unité que REST).
        deviceLayer: toDeviceLayer(validated, { sessionId: (socket.data as { sessionId?: string } | undefined)?.sessionId ?? null }),
        // Effets de protection déclarés par le client — parité avec
        // POST /messages, déclarés UNE fois (`messageProtectionInput.ts`) pour
        // les deux chemins socket. Sans cette propagation, une photo view-once
        // / floutée / éphémère envoyée sur le path des pièces jointes — le
        // PRINCIPAL — serait persistée comme un média normal, rouvrable
        // indéfiniment.
        ...clientDeclaredProtection(validated),
        isAnonymous,
        // Lieu partagé et sticker (#4823) — champs dédiés transmis tels quels ;
        // validés et écrits dans `metadata.location` / `metadata.sticker` par
        // `MessageProcessor.saveMessage`.
        location: validated.location,
        liveLocation: validated.liveLocation,
        sticker: validated.sticker,
        // Mentionnés nommés par l'ÉMETTEUR — parité avec POST /messages, qui
        // les honore depuis toujours. Sans cette propagation, la résolution
        // retombe sur l'extraction des `@` du CONTENU : un repli suffisant tant
        // que le contenu porte le texte, et VIDE en mode `e2ee`, où le client
        // a remplacé `content` par le littéral `[Encrypted]` avant d'émettre.
        // Nommer quelqu'un dans une conversation chiffrée ne produisait alors
        // ni ligne `Mention`, ni `validatedMentions`, ni notification.
        mentionedUserIds: validated.mentionedUserIds,
        metadata: {
          source: 'websocket',
          socketId: socket.id,
          clientTimestamp: Date.now()
        }
      };

      // Envoyer via MessagingService (simplified: participantId only)
      const response: MessageResponse = await this.messagingService.handleMessage(
        messageRequest,
        resolvedParticipantId
      );

      // Répondre au client. Le cid SOUMIS voyage explicitement : celui de la
      // ligne relue nomme un AUTRE message sur un hit de dédup (#17058).
      this._sendResponse(callback, response, socket, validated.clientMessageId);

      // Le rejeu rend son jeton : la ligne existait déjà (#21945).
      await giveBackMessageSendBudgetOnReplay(sendBudget, response);

      // Broadcaster le message si succès — SAUF sur un dedup idempotent
      // (même clientMessageId renvoyé). Le message existe déjà et a déjà été
      // broadcasté au premier envoi ; re-broadcaster `message:new` duplique la
      // bulle. Flag posé in-process par MessageProcessor.saveMessage.
      // response.data is already enriched (sender.user, attachments, replyTo) from saveMessage include
      if (response.success && response.data && !(response.data as { isDuplicate?: boolean }).isDuplicate) {
        const message = response.data as unknown as import('@meeshy/shared/types/index').Message;
        await performanceLogger.withTiming(
          'ws.broadcastNewMessage',
          () => this.broadcastNewMessage(message, message.conversationId, socket),
          { ...corr, messageId: message.id }
        );

        if (maskedReadersOf(message).size === 0) await this._notifyAgent(message);

        // Le comptage du message n'est plus fait ici : il vit avec les trois
        // autres obligations post-commit, dans `runMessagePostSaveEffects`, que
        // `MessagingService.handleMessage` vient d'exécuter pour CE message.
        // Le garder ici le compterait deux fois — et le laisser ici seulement
        // était exactement ce qui laissait tous les autres tuyaux d'envoi
        // (REST, liens de partage) ne jamais compter.
      }

      handlerLogger.info('perf:ws.message.send', {
        ...corr, step: 'ws.message.send', phase: 'end',
        durationMs: Date.now() - handlerStart,
        success: response.success,
        messageId: response.success ? response.data?.id : undefined
      });

      this.stats.messages_processed++;
    } catch (error: unknown) {
      handlerLogger.error('message:send failed', { error });
      this.stats.errors++;
      this._sendError(callback, 'Failed to send message', socket);
    }
  }

  /**
   * Gère l'envoi d'un message avec attachments
   */
  async handleMessageSendWithAttachments(
    socket: MeeshySocket,
    // Même contrat partagé que `handleMessageSend` — même raison.
    data: MessageSendWithAttachmentsData,
    callback?: (response: SocketIOResponse<{ messageId: string }>) => void
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketMessageSendWithAttachmentsSchema, data);
      if (schemaValidation.success === false) {
        this._sendError(callback, schemaValidation.error, socket);
        return;
      }
      const validated = schemaValidation.data;

      const userContext = this._getUserContext(socket);
      if (!userContext) {
        this._sendError(callback, 'User not authenticated', socket);
        return;
      }

      const { participantId, userId, isAnonymous } = userContext;

      // Les deux budgets, par la MÊME unité que `handleMessageSend` (#21945) :
      // les deux transports en portaient la paire de gardes COPIÉE.
      const sendBudget = await spendMessageSendBudget({
        limiter: this.rateLimiter,
        actorKey: userId || participantId,
        conversationId: validated.conversationId,
      });
      if (sendBudget.refusal) {
        const refusal = messageRateLimitRefusal(sendBudget.refusal);
        if (callback) callback(refusal.ack);
        socket.emit(SERVER_EVENTS.ERROR, refusal.event);
        return;
      }

      if (validated.content && validated.content.trim()) {
        const validation = validateMessageLength(validated.content);
        if (!validation.isValid) {
          this._sendError(callback, validation.error || 'Message invalide', socket);
          return;
        }
      }

      if (!isAnonymous && userId) {
        const blocked = await this._isDirectMessageBlocked(validated.conversationId, userId)
          && !(await bringSentGoesThrough(bringSendDepsOf(this.prisma), { ...validated, userId }));
        if (blocked) {
          this._sendError(
            callback,
            ErrorMessages[ErrorCode.USER_BLOCKED].en,
            socket,
            ErrorCode.USER_BLOCKED
          );
          return;
        }
      }

      // Mettre à jour l'activité — parité avec handleMessageSend. L'envoi de
      // pièces jointes (notamment les notes vocales, dont ce path WS est le
      // SEUL transport) est une activité utilisateur qui doit rafraîchir
      // lastActiveAt, sinon la présence d'un utilisateur voice-first se périme.
      this.statusService.updateLastSeen(userId || participantId, isAnonymous);

      const resolvedParticipantId = await this._resolveParticipantId(userId, participantId, validated.conversationId, isAnonymous);
      if (!resolvedParticipantId) {
        this._sendError(callback, 'Not a participant in this conversation', socket);
        return;
      }

      const attachmentService = this.attachmentService;

      // UNE requête pour les N pièces (cf. `getAttachmentsByIds`) : le
      // `Promise.all` de `findUnique` qui vivait ici ouvrait autant de
      // requêtes MongoDB que de pièces jointes — jusqu'à 199 par envoi.
      // Le tableau reste aligné sur `attachmentIds`, donc `invalidIndex`
      // ci-dessous continue de nommer la pièce fautive.
      const attachments = await attachmentService.getAttachmentsByIds(validated.attachmentIds);
      const admission = await admitLoadedMessageAttachments(this.prisma, {
        attachments, attachmentIds: validated.attachmentIds, ownerId: userId || participantId,
        conversationId: validated.conversationId, clientMessageId: validated.clientMessageId,
      });
      if (!admission.ok) {
        this._sendError(callback, `Attachment ${admission.invalidAttachmentId} invalid`, socket);
        return;
      }

      const corr: Record<string, any> = {
        clientMessageId: validated.clientMessageId,
        conversationId: validated.conversationId,
        socketId: socket.id,
        participantId: resolvedParticipantId,
        isAnonymous,
        attachmentCount: validated.attachmentIds.length
      };
      const handlerStart = Date.now();
      handlerLogger.info('perf:ws.message.send-with-attachments', {
        ...corr, step: 'ws.message.send-with-attachments', phase: 'start'
      });

      const messageRequest: MessageRequest = {
        conversationId: validated.conversationId,
        content: validated.content,
        // Phase 4 §6.2 — propagation obligatoire (cf. fix dans le sibling
        // handler `handleMessageSend` plus haut). Sans ce champ, le path
        // attachments — qui inclut tout l'audio (Whisper transcription) —
        // contournerait également le dedup serveur.
        clientMessageId: validated.clientMessageId,
        originalLanguage: validated.originalLanguage,
        // Le schéma socket n'expose pas `messageType` (le client ne peut pas le
        // fournir) — on le DÉRIVE des MIME des pièces jointes déjà résolues
        // ci-dessus. Sans ça, une photo/vidéo/audio (dont les médias view-once /
        // floutés / éphémères qui transitent principalement par CE path) était
        // persistée et diffusée en `'text'`, faisant afficher un ballon 💬 au
        // lieu de l'icône média dans `protectedPreview`/`contentTypeIcon`.
        messageType: messageTypeFromMimeTypes(attachments.map((a) => a?.mimeType)) ?? 'text',
        replyToId: validated.replyToId,
        attachmentReplyTo: validated.attachmentReplyTo,
        storyReplyToId: validated.storyReplyToId,
        ...sendProvenanceOf(validated),
        // Effets de protection déclarés par le client — parité avec
        // POST /messages, déclarés UNE fois (`messageProtectionInput.ts`) pour
        // les deux chemins socket. Sans cette propagation, une photo view-once
        // / floutée / éphémère envoyée sur le path des pièces jointes — le
        // PRINCIPAL — serait persistée comme un média normal, rouvrable
        // indéfiniment.
        ...clientDeclaredProtection(validated),
        isAnonymous,
        // Aligner avec GatewayMessage: attachments are passed as IDs for linking
        attachmentIds: validated.attachmentIds,
        // Lieu partagé et sticker — même contrat que handleMessageSend ci-dessus.
        // Ce chemin est le NOMINAL du sticker : PNG rendu joint + descripteur.
        location: validated.location,
        liveLocation: validated.liveLocation,
        sticker: validated.sticker,
        // Mentionnés nommés par l'émetteur — même contrat que handleMessageSend.
        // Ce path porte TOUT l'audio : la légende d'un média y est souvent le
        // seul texte, et c'est là qu'un `@` a le plus de chances de manquer.
        mentionedUserIds: validated.mentionedUserIds,
        // Enveloppe de chiffrement — même unité que handleMessageSend. Ce
        // chemin-ci ne la portait pas du tout : une pièce jointe envoyée dans
        // une conversation chiffrée perdait son chiffré sans qu'aucun type ni
        // schéma ne puisse le dire. Et la SESSION, comme sur `message:send` :
        // le relais libsignal n'admet que l'appareil lié à cette session (#10789).
        encryptedPayload: toEncryptedPayload(validated, { sessionId: (socket.data as { sessionId?: string } | undefined)?.sessionId ?? null }),
        metadata: {
          source: 'websocket',
          socketId: socket.id,
          clientTimestamp: Date.now()
        }
      };

      const response: MessageResponse = await this.messagingService.handleMessage(
        messageRequest,
        resolvedParticipantId
      );

      // Phase 4 — ack the client BEFORE running the broadcast / agent
      // notification side effects. The previous order delayed the ACK
      // behind `broadcastNewMessage`, so a throw inside the broadcast
      // (Prisma read failure, connection drop) would silently skip the
      // callback and leave iOS / web waiting indefinitely → spurious
      // retry. Mirror the order used by `handleMessageSend` above.
      this._sendResponse(callback, response, socket, validated.clientMessageId);

      // Idem transport texte : un rejeu rend son jeton (#21945).
      await giveBackMessageSendBudgetOnReplay(sendBudget, response);

      if (response.success && response.data && !(response.data as { isDuplicate?: boolean }).isDuplicate) {
        const message = response.data as unknown as import('@meeshy/shared/types/index').Message;
        await performanceLogger.withTiming(
          'ws.broadcastNewMessage',
          () => this.broadcastNewMessage(message, message.conversationId, socket),
          { ...corr, messageId: message.id }
        );

        if (maskedReadersOf(message).size === 0) await this._notifyAgent(message);

        // Idem : le comptage — pièces jointes comprises — vit dans
        // `runMessagePostSaveEffects`, qui lit les MIME du message committé au
        // lieu de retraduire ici une table déjà écrite ailleurs.
      }

      handlerLogger.info('perf:ws.message.send-with-attachments', {
        ...corr, step: 'ws.message.send-with-attachments', phase: 'end',
        durationMs: Date.now() - handlerStart,
        success: response.success,
        messageId: response.success ? response.data?.id : undefined
      });

      this.stats.messages_processed++;
    } catch (error: unknown) {
      handlerLogger.error('message:send-with-attachments failed', { error });
      this.stats.errors++;
      this._sendError(callback, 'Failed to send message', socket);
    }
  }

  /**
   * Handles real-time message editing via WebSocket.
   * Mirrors the REST PUT /messages/:messageId logic but operates over socket
   * so the edit is propagated without an HTTP round-trip.
   *
   * Permissions: `admitMessageEdit` — l'auteur pendant 24h, ET tout membre
   * actif porteur d'un rôle GLOBAL privilégié (MODERATOR/ADMIN/BIGBOSS), sans
   * fenêtre. Cette ligne annonçait encore « seul l'auteur peut éditer », ce que
   * le code avait cessé de faire : c'est en la lisant qu'on a laissé la file de
   * rejeu hors ligne exclure l'auteur en croyant exclure l'acteur.
   * Anonymous users cannot edit (no stable identity → no ownership proof).
   */
  async handleMessageEdit(
    socket: MeeshySocket,
    data: { messageId: string; content: string },
    callback?: (response: SocketIOResponse) => void
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketMessageEditSchema, data);
      if (schemaValidation.success === false) {
        this._sendGenericError(callback, schemaValidation.error, socket);
        return;
      }
      const validated = schemaValidation.data;

      const userContext = this._getUserContext(socket);
      if (!userContext || !userContext.userId || userContext.isAnonymous) {
        this._sendGenericError(callback, 'Authentication required to edit messages', socket);
        return;
      }

      const { userId } = userContext;

      const editBudget = await this.rateLimiter.spend(userId, SOCKET_RATE_LIMITS.MESSAGE_EDIT);
      if (!editBudget.allowed) {
        const secondes = Math.max(1, Math.ceil(editBudget.resetInMs / 1000));
        this._sendGenericError(callback, `Rate limit exceeded. Please wait ${secondes} seconds.`, socket);
        return;
      }

      // La lecture n'ENCODE plus la règle d'admission : elle filtrait
      // `sender: { userId }`, donc la ligne d'un message qu'on n'a pas écrit
      // n'atteignait jamais la décision — et aucun modérateur ne pouvait être
      // admis ici, alors que l'UI web lui propose le geste et que la route
      // conversation-scopée l'admet. Une politique cachée dans un `where` est
      // une politique qu'on ne peut ni lire ni unifier.
      const message = await withOrphanedSenderRepair(
        { prisma: this.prisma, conversationIds: discoverConversationIdsByMessageIds(this.prisma, [validated.messageId]) },
        () =>
          this.prisma.message.findFirst({
            where: {
              id: validated.messageId,
              deletedAt: null,
            },
            select: {
              id: true,
              conversationId: true,
              // L'état TERMINAL du conteneur, exigé par `admitMessageEdit`. Deux
              // colonnes ajoutées à un `select` déjà là : aucun aller-retour de plus.
              conversation: { select: { isActive: true, closedAt: true, type: true, encryptionMode: true, serverEncryptionKeyId: true } },
              senderId: true,
              content: true,
              originalLanguage: true,
              // `messageType` et `createdAt` ne sont pas lus par la décision
              // d'admission : ils sont REQUIS par le contrat de fil
              // (`SocketIOMessage`) que la diffusion doit servir. Deux colonnes de
              // plus sur un `select` déjà là — aucun aller-retour supplémentaire.
              messageType: true,
              createdAt: true,
              // #12881 — ce que la LIGNE porte : un message scellé sous e2ee ne
              // s'édite pas en clair après une désactivation.
              isEncrypted: true, encryptionMode: true, encryptedContent: true, encryptionMetadata: true,
              // #26064 — rendues telles quelles si la conversation passe au bout en bout pendant l'écriture.
              isEdited: true, editedAt: true, thirdPartyEditorId: true, thirdPartyEditorRole: true, translations: true,
              // Lu pour la réconciliation des mentions : une mention ajoutée en
              // éditant un message éphémère ne doit pas survivre à ce message.
              expiresAt: true,
              // Lu pour la réconciliation des liens : `metadata` est un blob
              // PARTAGÉ, et le recomposer sans le lire écraserait `postReplyTo` et
              // `location`.
              metadata: true,
              // #26094 — ce que le message cite décide de la charge de chaque lecteur.
              replyToId: true,
              // #12792 — lus par `admitMessageEdit` (vue unique) ; le chiffré ci-dessus (#12881), les pièces par `attachmentSocketSelect`.
              isViewOnce: true, effectFlags: true,
              sender: { select: { id: true, userId: true, displayName: true, avatar: true, role: true } },
              // #7014 — `attachmentSocketSelect`, jamais `attachmentMediaSelect`
              // nu : ce que cette requête charge repart par
              // `serializeAttachmentForSocket` sur `message:edited`, et
              // `attachmentMediaSelect` est délibérément SANS drapeau de
              // protection. Sans les trois colonnes, l'édition d'un message
              // rediffusait une pièce MUETTE sur sa propre protection.
              attachments: { select: attachmentSocketSelect, orderBy: MESSAGE_ATTACHMENT_ORDER },
            },
          })
      );

      if (!message) {
        this._sendGenericError(callback, 'Message not found or you are not authorized to edit it', socket);
        return;
      }

      // L'unique énoncé de « qui peut éditer, et jusqu'à quand » (`messageEditAdmission`), jadis déplié ici
      // et varié sur les trois entrées REST. Le privilège est un rôle GLOBAL (`User.role`), JAMAIS le
      // `Participant.role` minuscule de `message.sender.role` — leur confusion avait produit un bypass mort.
      // Lectures paresseuses : l'auteur dans sa fenêtre n'en déclenche aucune.
      const admission = await admitMessageEdit({
        prisma: this.prisma,
        editorUserId: userId,
        message: {
          authorUserId: message.sender?.userId,
          conversationId: message.conversationId,
          conversation: message.conversation,
          createdAt: message.createdAt, messageType: message.messageType, metadata: message.metadata,
          isViewOnce: message.isViewOnce, effectFlags: message.effectFlags, isEncrypted: message.isEncrypted,
          encryptionMode: message.encryptionMode, attachments: message.attachments,
        },
        onError: (err) => console.error('[MESSAGE_HANDLER] Edit admission lookup failed:', err),
      });

      if (isEditRefused(admission)) {
        // Le fil terminé a sa branche PROPRE. Sans elle, il tomberait dans le
        // `else` et s'annoncerait « vous n'êtes pas autorisé » — un refus
        // d'autorisation pour un état qui n'en est pas un, et que l'éditeur
        // corrigerait indéfiniment sans comprendre.
        this._sendGenericError(callback, describeEditRefusalForSocket(admission.reason), socket, editRefusalCode(admission.reason));
        return;
      }

      // Ce qu'une édition a le droit d'ÉCRIRE (`admitEditedContent`), énoncé
      // une seule fois pour les quatre transports d'édition.
      const contentAdmission = admitEditedContent({
        content: validated.content,
        hasAttachments: (message.attachments?.length ?? 0) > 0,
      });

      if (isEditedContentRefused(contentAdmission)) {
        this._sendGenericError(callback, EMPTY_EDIT_REFUSAL_MESSAGE, socket);
        return;
      }

      // Les liens `[[url]]` / `<url>` deviennent des `m+<token>` traçables AVANT
      // l'écriture, exactement comme à l'envoi. Ce chemin — le transport
      // d'édition PRIMAIRE, celui qu'emploie le web — écrivait le texte BRUT :
      // les crochets restaient en dur dans le message, pour toujours, alors que
      // le même texte envoyé produit un lien traçable. Le contenu traité est
      // ensuite le SEUL en circulation : base, mentions, retraduction, payload.
      // La seconde moitié — le mapping des URLs BRUTES (`metadata.trackingLinks`)
      // — n'était recomposée par aucun transport d'édition : une URL brute
      // ajoutée par édition restait intraçable pour toujours.
      const editedLinks = await editedLinksFor(editSealsAtRest(message), {
        linkService: this.trackingLinkService,
        message: { id: validated.messageId, conversationId: message.conversationId, sender: message.sender },
        content: contentAdmission.content,
        editorUserId: userId,
        onError: (err) => handlerLogger.warn('tracking link processing failed on socket edit', { messageId: validated.messageId, error: err }),
      });
      const editedContent = editedLinks.processedContent;

      // Écrit seulement si la réconciliation a ÉTABLI quelque chose — y compris
      // l'ensemble vide, qui dit « ce texte ne porte plus d'URL ». Sur panne, la
      // base garde le mapping qu'elle avait.
      const nextMetadata = editedMessageMetadata(message.metadata, editedLinks);

      const { written, editedAt, editedBy } = await writeGuardedMessageEdit({
        prisma: this.prisma,
        messageId: validated.messageId,
        content: editedContent,
        row: message,
        admission,
        editorUserId: userId,
        nextMetadata,
        previous: {
          id: message.id,
          conversationId: message.conversationId,
          senderId: message.senderId,
          senderUserId: message.sender?.userId ?? null,
        },
      });

      if (!written) {
        this._sendGenericError(callback, 'Message not found or you are not authorized to edit it', socket);
        return;
      }

      // Ce que ce message doit à ceux qu'il NOMME, après édition. Ce chemin
      // n'écrivait AUCUNE mention : ni ligne `Mention`, ni `validatedMentions`,
      // ni notification — alors qu'il est le transport d'édition PRIMAIRE.
      // Éditer « salut @alice » en « salut @bob » laissait Alice mentionnée et
      // ne nommait jamais Bob. Même unité que la route REST, aux mêmes
      // conditions : la réconciliation ne détruit rien qu'elle n'ait pu lire,
      // et seuls les ENTRANTS sont notifiés.
      // #26183 — chargée AVANT la bannière et la mention des nouveaux nommés, qui portent le texte modifié ; `message:edited` la réutilise.
      const quote = await loadSealedQuoteAudience(this.prisma, { id: message.replyToId }, { keys: [message.senderId, message.sender?.userId], conversationId: message.conversationId });
      const editedMentions = await reconcileEditedMentions({
        prisma: this.prisma, quote,
        mentionService: this.mentionService,
        notificationService: this.notificationService,
        message: {
          id: message.id,
          conversationId: message.conversationId,
          senderId: message.senderId,
          expiresAt: message.expiresAt,
        },
        content: editedContent,
        editorUserId: userId,
        onError: (err) => handlerLogger.warn('mention reconciliation failed after socket edit', { messageId: validated.messageId, error: err }),
      });

      // Le NOYAU du contrat `message:edited` vient de `buildMessageEditedCore`
      // — la source unique partagée avec les autres producteurs de l'événement.
      // Ce littéral était manuscrit, et il omettait TROIS des sept champs que
      // `SocketIOMessage` déclare requis (`senderId`, `messageType`,
      // `createdAt`), ce qui faisait échouer le décodage iOS du message ENTIER
      // et rendait invisible en direct, sur iOS, toute édition faite depuis le
      // web. Détail et tableau de parité : `socketio/messageEditedPayload.ts`.
      //
      // `sender` reste ici, en passthrough BRUT : la forme est propre à ce
      // transport (le `select` ci-dessus porte `role`, pas `user`), et
      // l'aligner sur celle du manager serait un CHANGEMENT de forme, pas un
      // ajout.
      const updatedMessage = {
        ...buildMessageEditedCore(message as unknown as Message, {
          conversationId: message.conversationId,
          content: editedContent,
          isEdited: true,
          editedAt,
          editedBy,
        }),
        sender: message.sender,
      };

      // Trigger async retranslation — fire-and-forget, non-blocking
      const retranslationPayload = {
        id: validated.messageId,
        content: editedContent,
        originalLanguage: message.originalLanguage,
        conversationId: message.conversationId,
        senderId: message.senderId,
      };
      this.translationService.retranslateMessageAsync(validated.messageId, retranslationPayload)
        .catch((err: unknown) => handlerLogger.warn('retranslation failed after socket edit', { messageId: validated.messageId, error: err }));

      // QUI a le droit de LIRE ce message — résolu UNE fois, et partagé par les
      // deux sorties qui portent le texte édité : la mention ci-dessous et
      // `message:edited` plus bas. Les résoudre séparément serait deux lectures
      // pour la même question, et surtout deux occasions de n'en garder qu'une.
      const editReaders = await messageReadership(this.prisma, message.conversationId, validated.messageId, (err) =>
        handlerLogger.error('edit readership unresolvable — edit not delivered live nor queued', { messageId: validated.messageId, error: err }),
      );
      const editReaderBlocked = blockedReaderKeys(editReaders);

      // `mention:created` aux ENTRANTS — le POURQUOI vit dans le doc-comment de
      // l'éventail, y compris la garde de la demande en attente qui ne
      // s'enroule plus ici (#20897). Ce que ce site seul sait : les `User.id`
      // sont déjà résolus, inutile de repasser par les usernames.
      await emitMentionCreated({
        readership: editReaders, quote,
        io: this.io,
        prisma: this.prisma,
        newlyMentionedUserIds: editedMentions.newlyMentionedUserIds,
        messageId: message.id,
        conversationId: message.conversationId,
        editorUserId: userId,
        content: editedContent,
        timestamp: editedAt,
        onError: (err) => handlerLogger.warn('mention:created fanout (edit) failed', { messageId: validated.messageId, error: err }),
      });

      // Attachments are unaffected by a content edit — carry over the ones
      // fetched pre-edit so clients that overwrite their cached message with
      // this payload (`{ ...cached, ...editedPayload }`) do not lose the
      // photo/video/audio that was attached to the message being edited.
      // `validatedMentions` n'est recopié que si la réconciliation a ÉTABLI
      // quelque chose — y compris l'ensemble vide, qui dit « ce texte ne nomme
      // plus personne ». Le poser inconditionnellement rejouerait dans le
      // payload l'effacement que l'unité vient d'empêcher en base : les clients
      // écrasent leur message caché avec `{ ...cached, ...editedPayload }`, et
      // un `[]` venu d'une panne transitoire effacerait un surlignage vivant.
      // #7028 — sérialisé DIRECTEMENT (type Prisma exact du `select`
      // ci-dessus), jamais via `serializeMessageAttachmentsForSocket`, dont
      // le paramètre `unknown` érode vers `any` et rendrait un
      // `attachmentMediaSelect` nu invisible (TS2345). Le cliquet de type
      // est ici la seule garde — ce chemin ne passe par aucune source qui le
      // pose en amont, contrairement à `buildNewMessagePayload` (#7070).
      const attachments = message.attachments.map((att) => serializeAttachmentForSocket(att));
      // Plan signé par destinataire, plancher d'historique, et enrobage
      // best-effort : les trois raisons vivent à leur site, `editedAudience.ts`.
      const { plan: editPlan, quote: editedQuote } = await planEditedDelivery(
        this.prisma,
        {
          conversationId: message.conversationId, messageId: validated.messageId, attachments,
          quote: await loadEditedQuote({ prisma: this.prisma, message, audience: quote, keyring: gatewayKeyring(this.prisma) }),
        },
        (error) => handlerLogger.error('reader-signed plan failed (socket edit) — no live per-reader delivery', { conversationId: message.conversationId, messageId: validated.messageId, error }),
      );
      const editedPayload = withEditedQuote({
        ...updatedMessage,
        conversationId: message.conversationId,
        translations: [],
        ...(editedMentions.reconciled ? { validatedMentions: [...editedMentions.validatedUsernames] } : {}),
        attachments,
        ...(message.replyToId ? { replyToId: message.replyToId } : {}),
      }, editedQuote);
      const commonPayload = commonQuoteVariant(quote, editedPayload);

      // L'audience ADMISE rend AUSSI l'ensemble à taire, que la file lit (#20855).
      const editAudience = editReaders.kind === 'unknown'
        ? null
        : await readershipAudienceRooms({
            prisma: this.prisma,
            conversationId: message.conversationId,
            roomBranchServes: editPlan === null,
            readerBlocked: editReaderBlocked,
            onError: (error) => handlerLogger.error('live audience failed (socket edit) — room only', {
              conversationId: message.conversationId, messageId: validated.messageId, error,
            }),
          });
      const editBlocked = editAudience?.blocked ?? editReaderBlocked;
      if (editAudience !== null) {
        safeBroadcast('message:edited', () => emitEditedToReaders({
          io: this.io,
          conversationId: message.conversationId,
          audienceRooms: editAudience.rooms,
          payload: commonPayload,
          plan: editPlan,
          sealed: sealedQuoteReaders(quote),
          blocked: editBlocked,
          sealedVariant: (_common, key) => sealedQuoteVariant(quote, key, editedPayload),
          sealedForAll: () => sealedForEveryone(quote, editedPayload),
        }), (error) => handlerLogger.error('message:edited live emission failed — offline replay unaffected', { conversationId: message.conversationId, messageId: validated.messageId, error }));
      }

      // Fan a conversation:updated preview refresh to participants sitting on
      // the conversation list (in user:<id> but not conversation:<id>) so an
      // edit of the latest message updates their row — MESSAGE_EDITED alone
      // only reaches the conversation room. Mirrors broadcastNewMessage.
      await emitConversationPreviewUpdate(
        this.prisma, this.io, message.conversationId, userId,
        (err) => handlerLogger.warn('conversation preview fanout (edit) failed', { error: err }),
        { about: message.id }
      );

      // Skip the EDITOR, not the author. Depuis que `admitMessageEdit` admet un
      // modérateur sur le message d'autrui, les deux ne sont plus la même
      // personne : `message.senderId` est le `Participant.id` de l'AUTEUR. Le
      // passer ici sautait l'auteur hors ligne, qui n'apprenait alors JAMAIS
      // que son message avait été modéré — rien ne rejoue l'événement et aucun
      // client ne refetch spontanément, donc sa copie gardait le texte
      // d'avant-modération pendant que toute la conversation lisait le texte
      // corrigé. Le seul destinataire que le geste concerne vraiment était le
      // seul exclu. `userId` est l'éditeur, et c'est un `User.id` réel :
      // l'anonyme est refusé en tête de ce handler. Jumeau du même correctif
      // dans `handleMessageDelete`.
      // La file est la TROISIÈME sortie de la même charge — exclusion,
      // `'unknown'`, et signature par lecteur : tout est à son site,
      // `socketio/editedOfflineSigning.ts`.
      const signedEdit = offlineSignedEdit({ plan: editPlan, payload: editedPayload, quote });
      if (editReaders.kind !== 'unknown' && signedEdit.kind !== 'withhold') {
        this._enqueueOfflineEventForParticipants({
          conversationId: message.conversationId,
          actorUserId: userId,
          eventType: 'edited',
          messageId: validated.messageId,
          payload: commonPayload,
          atRest: queuedEventSealsAtRest(message) || editedQuote?.atRest === true,
          ...(editBlocked.size > 0 ? { excludedQueueKeys: editBlocked } : {}),
          ...queueSigningFields(signedEdit),
          // #23892 — `readershipAudienceRooms` porte les rooms personnelles : tout pair CONNECTÉ est servi en direct.
          liveAudience: 'participant-rooms',
        }).catch((err) => handlerLogger.warn('offline enqueue (edit) failed', { error: err }));
      }

      // L'AUTEUR APPREND QUE SES MENTIONS N'ONT PAS PU ÊTRE ÉTABLIES (#23639).
      //
      // Le champ ne part QUE sur l'accusé — jamais sur la diffusion plus haut :
      // un lecteur tiers n'a rien à faire d'une mention non résolue, et la
      // diffuser la lui apprendrait. C'est le pendant, côté AUTEUR, de
      // l'omission de `validatedMentions` dans `editedPayload` : là on
      // s'abstient d'effacer, ici on DIT pourquoi.
      callback?.({
        success: true,
        data: { messageId: validated.messageId, ...mentionsResolutionField(editedMentions) },
      });
      handlerLogger.debug('message:edit processed', { messageId: validated.messageId, userId, conversationId: message.conversationId });
    } catch (error: unknown) {
      if (isE2eePlaintextRefusal(error)) return void this._sendGenericError(callback, error.message, socket, error.code);
      handlerLogger.error('message:edit failed', { error });
      this._sendGenericError(callback, isServerAtRestUnavailable(error) ? error.message : 'Failed to edit message', socket, isServerAtRestUnavailable(error) ? error.code : undefined);
    }
  }

  /**
   * Handles real-time message deletion (soft delete) via WebSocket.
   * Mirrors the REST DELETE /messages/:messageId logic.
   *
   * Permissions : `admitMessageDelete`, partagée par les trois transports. Un
   * tiers (#11149) doit un motif ; les utilisateurs anonymes ne suppriment pas.
   */
  async handleMessageDelete(
    socket: MeeshySocket,
    data: { messageId: string },
    callback?: (response: SocketIOResponse) => void
  ): Promise<void> {
    try {
      const schemaValidation = validateSocketEvent(SocketMessageDeleteSchema, data);
      if (schemaValidation.success === false) {
        this._sendGenericError(callback, schemaValidation.error, socket);
        return;
      }
      const validated = schemaValidation.data;

      const userContext = this._getUserContext(socket);
      if (!userContext || !userContext.userId || userContext.isAnonymous) {
        this._sendGenericError(callback, 'Authentication required to delete messages', socket);
        return;
      }

      const { userId } = userContext;

      const deleteBudget = await this.rateLimiter.spend(userId, SOCKET_RATE_LIMITS.MESSAGE_DELETE);
      if (!deleteBudget.allowed) {
        const secondes = Math.max(1, Math.ceil(deleteBudget.resetInMs / 1000));
        this._sendGenericError(callback, `Rate limit exceeded. Please wait ${secondes} seconds.`, socket);
        return;
      }

      const message = await withOrphanedSenderRepair(
        { prisma: this.prisma, conversationIds: discoverConversationIdsByMessageIds(this.prisma, [validated.messageId]) },
        () =>
          this.prisma.message.findFirst({
            where: { id: validated.messageId, deletedAt: null },
            select: {
              id: true,
              conversationId: true, createdAt: true,
              senderId: true,
              sender: { select: { id: true, userId: true } },
              // L'appartenance n'est plus jointe : `admitMessageDelete` la lit
              // lui-même, et seulement quand l'acteur n'est PAS l'auteur. La
              // conversation ne l'est plus non plus : `applyMessageRemovalEffects`
              // relit `lastMessageAt` lui-même, au plus près de son écriture
              // conditionnelle. Restent le contenu et les métadonnées, qui portent
              // les deux représentations des `/l/<token>` du message. Et, depuis que
              // le décompte des compteurs vit dans la même unité, `messageType` et
              // les MIME des pièces jointes — capturés ICI parce qu'ils ne sont plus
              // lisibles une fois les attachements supprimés, quelques lignes plus
              // bas.
              content: true,
              metadata: true,
              messageType: true,
              isEncrypted: true,
              encryptionMode: true,
              attachments: { select: { id: true, mimeType: true } },
            },
          })
      );

      if (!message) {
        this._sendGenericError(callback, 'Message not found', socket);
        return;
      }

      // Qui peut supprimer : `admitMessageDelete`, l'unique énoncé de la règle.
      const admission = await admitMessageDelete({
        prisma: this.prisma,
        deleterUserId: userId,
        message: {
          authorUserId: message.sender?.userId,
          conversationId: message.conversationId, createdAt: message.createdAt, messageType: message.messageType, metadata: message.metadata,
        },
        onError: (err) => handlerLogger.warn('delete admission read failed', { messageId: validated.messageId, error: err }),
      });

      if (!admission.admitted) {
        this._sendGenericError(callback, admission.hidden ? 'Message not found' : 'You are not authorized to delete this message', socket);
        return;
      }
      // #13142 — un message scellé au serveur se supprime pour tous par signal
      // chiffré signé de l'auteur ; un message d'avant l'activation, en clair, ici.
      if (await messageRefusesPlainErasure(this.prisma, message)) {
        callback?.({ success: false, ...SIGNAL_CHANNEL_REFUSAL });
        return;
      }
      const moderationReason = admission.byModeration ? moderationReasonOf(validated) : null;
      if (admission.byModeration && moderationReason === null) {
        this._sendGenericError(callback, MODERATION_REASON_MESSAGE, socket, MODERATION_REASON_REQUIRED);
        return;
      }

      // Delete attachments (best-effort, non-blocking on individual failures)
      if (message.attachments && message.attachments.length > 0) {
        await Promise.allSettled(
          message.attachments.map((att) => this.attachmentService.deleteAttachment(att.id))
        );
      }

      // #17079 — le retrait et sa garde OPTIMISTE, par leur site unique.
      // L'audit ne nommait que le transport REST ; celui-ci portait le même
      // trou, et c'est le transport que le dépôt appelle « primaire ». Deux
      // suppressions CONCURRENTES franchissaient toutes deux la lecture
      // d'amont et appliquaient toutes deux les effets du retrait, dont un
      // décompte NON idempotent.
      // L'heure du retrait est prise UNE fois, et c'est elle qui part sur le
      // fil : la valeur écrite en base et celle que les clients gravent sont
      // alors la MÊME. Recomposer un `new Date()` à l'émission rendrait deux
      // instants pour un seul retrait — l'écart est petit ici, et il n'existe
      // pas du tout une fois la valeur passée.
      const deletedAt = new Date();
      if (await softDeleteMessage(this.prisma, validated.messageId, { translations: null, deletedAt }) === 'already-deleted') {
        this._sendGenericError(callback, 'Message not found', socket);
        return;
      }

      // Les effets DURABLES du retrait — recalcul de `lastMessageAt` et
      // désactivation des `/l/<token>` que ce message emporte. La liste vit
      // dans `applyMessageRemovalEffects`, une fois pour les quatre écrivains.
      await applyMessageRemovalEffects(this.prisma, {
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        senderUserId: message.sender?.userId ?? null,
        messageType: message.messageType,
        attachmentMimeTypes: (message.attachments ?? []).map((att) => att.mimeType ?? ''),
        content: message.content,
        metadata: message.metadata, removedByParticipantId: admission.actorParticipantId ?? null,
      });
      if (moderationReason !== null) await completeModeratedMessageRemoval({ prisma: this.prisma }, { actorUserId: userId, authorUserId: message.sender?.userId, messageId: message.id, conversationId: message.conversationId, reason: moderationReason });

      // Le fan-out vit dans `emitMessageDeletedToAudience` : audience vivante
      // (#19943, #20007), charge d'ids, émission gardée. Ses raisons — la room
      // personnelle comme seule adresse d'un `message:new` par lecteur, et le
      // plafond qui TRONQUE en journalisant — vivent là-bas, avec la loi
      // qu'elles décrivent. C'est la réponse que `dev` a donnée sur ce hunk
      // (#20032 : rendre au budget les lignes qui ne parlent pas de CE fichier),
      // poussée d'un cran.
      const deletedPayload = await emitMessageDeletedToAudience({
        io: this.io, prisma: this.prisma, conversationId: message.conversationId,
        messageId: validated.messageId, deletedAt,
        onAudienceError: (error) => handlerLogger.warn('message:deleted audience lookup failed — conversation room only', { messageId: validated.messageId, error }),
        onEmitError: (error) => handlerLogger.error('message:deleted live emission failed — offline replay unaffected', { messageId: validated.messageId, error }),
      });

      // Fan a conversation:updated preview refresh to list-screen participants
      // (in user:<id> but not conversation:<id>): deleting the latest message
      // changes their row's PREVIEW, which MESSAGE_DELETED tells no one — ce
      // canal-ci dit qu'une bulle disparaît, pas ce que la ligne de liste
      // devient. The latest non-deleted message is recomputed inside the
      // helper, consistent with the lastMessageAt recompute above.
      await emitConversationPreviewUpdate(
        this.prisma, this.io, message.conversationId, userId,
        (err) => handlerLogger.warn('conversation preview fanout (delete) failed', { error: err }),
        { about: message.id }
      );

      // Le badge de non-lus doit ce retrait aux mêmes destinataires.
      //
      // `conversation:unread-updated` n'était émis que par les chemins d'ENVOI :
      // aucun chemin de suppression ne le repoussait, et la pastille continuait
      // de compter un message que le lecteur voit disparaître. Le décompte est
      // déjà juste côté service (`getUnreadCountsForParticipants` filtre
      // `deletedAt: null`) — il ne manquait que de le redemander.
      //
      // L'exclusion porte sur l'AUTEUR (`message.senderId`), pas sur l'acteur :
      // c'est la seule identité dont le compteur ne peut pas bouger ici (ses
      // propres messages ne comptent jamais dans ses non-lus), tandis qu'un
      // modérateur qui supprime le message d'un autre est, lui, un destinataire
      // à rafraîchir. C'est exactement le contrat de l'unité partagée avec les
      // trois transports d'envoi.
      await this._updateUnreadCounts(message.senderId, message.conversationId, undefined, message.id);

      // Skip the DELETER, not the author. A moderator/admin may delete another
      // user's message (`message.senderId` is the author's participant id, not
      // the actor's) — passing the author here skipped the offline author, who
      // then never learns their moderated message was removed.
      //
      // Les DEUX monnaies d'identité de l'acteur sont passées, et elles se
      // relaient. Le `Participant.id` a deux provenances, et une seule est
      // juste dans chaque cas :
      //   - l'acteur EST l'auteur → c'est `message.senderId`, par définition ;
      //   - l'acteur est un tiers → c'est la ligne que `admitMessageDelete`
      //     vient de lire pour l'admettre, JAMAIS `message.senderId`, qui
      //     désigne alors la personne à servir et non celle à exclure.
      // Il reste `undefined` pour un admin GLOBAL non-participant, lequel a
      // toujours un `User.id`. L'exclusion ne dépend donc jamais du fait que
      // l'acteur soit connecté. Les deux espaces d'id ne se croisant pas, en
      // passer deux ne sur-exclut personne : ils désignent la même personne.
      const deleterParticipantId = message.sender?.userId === userId
        ? message.senderId
        : admission.actorParticipantId;
      this._enqueueOfflineEventForParticipants({
        conversationId: message.conversationId,
        actorParticipantId: deleterParticipantId,
        actorUserId: userId,
        eventType: 'deleted',
        messageId: validated.messageId,
        payload: deletedPayload,
        // #23892 — `emitMessageDeletedToAudience` porte les rooms personnelles (`conversationAudienceRooms`).
        liveAudience: 'participant-rooms',
      }).catch((err) => handlerLogger.warn('offline enqueue (delete) failed', { error: err }));

      callback?.({ success: true, data: { messageId: validated.messageId } });
      handlerLogger.debug('message:delete processed', { messageId: validated.messageId, userId, conversationId: message.conversationId });
    } catch (error: unknown) {
      handlerLogger.error('message:delete failed', { error });
      this._sendGenericError(callback, 'Failed to delete message', socket);
    }
  }

  /**
   * Annoncer un message envoyé par WebSocket. Tout ce qui part, et dans quel ordre, vit dans le diffuseur commun aux
   * deux chemins (`newMessage/broadcastNewMessage.ts`) ; ici, seulement ce que ce chemin sait seul.
   */
  async broadcastNewMessage(message: Message, conversationId: string, senderSocket?: MeeshySocket): Promise<void> {
    try {
      await broadcastNewMessage(
        {
          prisma: this.prisma,
          io: this.io,
          connectedUsers: this.connectedUsers,
          socketToUser: this.socketToUser,
          readStatusService: this.readStatusService,
          bridgeService: this.bridgeService,
          deliveryQueue: this.deliveryQueue,
          autoDeliver: (sent, id) => this.autoDeliverToOnlineRecipients(sent, id),
        },
        {
          message,
          conversationId: await normalizeConversationId(
            conversationId,
            (where) => this.prisma.conversation.findUnique({ where, select: { id: true, identifier: true } })
          ),
          translations: await this._getMessageTranslations(message).catch(() => []),
          transport: 'socket',
          senderSocket,
        },
      );
    } catch (error) {
      handlerLogger.error('broadcastNewMessage failed', { error });
    }
  }

  /**
   * Offline delivery queue for message:edit / message:delete — mirrors the
   * enqueue block in `broadcastNewMessage` for the WS `message:send` path.
   * Without this, an edit or delete made while a recipient is offline is
   * lost for them: `RedisDeliveryQueue` only ever replayed `message:new`
   * entries on reconnect, so the recipient's cached message stays on the
   * pre-edit content (or a "deleted" message stays visible) until an
   * unrelated full refetch of that conversation happens to occur.
   *
   * L'exclusion porte sur l'ACTEUR — celui qui édite ou supprime — et sur
   * personne d'autre. Le paramètre s'appelait `senderParticipantId`, et ce nom
   * décrivait l'auteur du message : les deux coïncident tant qu'on ne peut
   * toucher que ses propres messages, et divergent dès qu'un modérateur
   * intervient. `handleMessageEdit` passait effectivement `message.senderId`,
   * si bien que l'auteur hors ligne — le seul destinataire que la modération
   * concerne vraiment — était le seul que le rejeu sautait. Un paramètre-objet
   * nommé d'après le RÔLE (`actor…`) plutôt que d'après une valeur qu'on avait
   * sous la main est ce qui rend le prochain appel lisible au premier coup
   * d'œil.
   */
  private async _enqueueOfflineEventForParticipants(params: {
    conversationId: string;
    /** `Participant.id` de l'acteur, quand le transport le connaît. */
    actorParticipantId?: string | null;
    /** `User.id` de l'acteur. Les deux espaces d'id ne se croisent jamais. */
    actorUserId?: string | null;
    messageId: string;
    /** Les clés que le plancher d'historique écarte (`editedAudience.ts`). */
    excludedQueueKeys?: ReadonlySet<string>;
    /** #19939 — la charge de ce lecteur, signée pour sa ligne `Participant` (`offlineParticipantQueue.ts`). */
    resolvePayloadForReader?: (queueKey: string, participantId: string) => Record<string, unknown>;
    /** #23892 — l'adresse de l'émission, déclarée par l'appelant qui l'a composée (`LiveAudienceAddress`). */
    liveAudience?: LiveAudienceAddress;
  } & QueuedVariantFor<'edited' | 'deleted'>): Promise<void> {
    await enqueueForOfflineParticipants(
      { deliveryQueue: this.deliveryQueue, prisma: this.prisma, connectedUsers: this.connectedUsers },
      params
    );
  }

  /**
   * La remise automatique aux destinataires EN LIGNE — une COUTURE de dix
   * lignes sur `socketio/autoDeliveryReceipt.ts`, où la responsabilité vit
   * depuis #21006.
   *
   * Publique, et elle doit le rester : c'est la source unique partagée par le
   * diffuseur d'un nouveau message (`newMessage/broadcastNewMessage.ts`,
   * WebSocket et REST) et par les deux
   * routes de lien de partage (via `broadcastLinkMessage`). Tous partagent
   * le même `io` et les mêmes services, donc le comportement est identique quel
   * que soit le transport — c'est la parité d'accusé, et elle tient à ce que ce
   * nom ne se dédouble pas.
   */
  async autoDeliverToOnlineRecipients(
    message: { id: string; senderId: string | null },
    conversationId: string
  ): Promise<void> {
    await autoDeliverToOnlineRecipients(
      {
        io: this.io,
        prisma: this.prisma,
        connectedUsers: this.connectedUsers,
        readStatusService: this.readStatusService,
        privacyPreferencesService: this.privacyPreferencesService
      },
      message,
      conversationId
    );
  }

  /**
   * Récupère le contexte utilisateur depuis le socket
   */
  private _getUserContext(socket: MeeshySocket): {
    participantId: string;
    userId?: string;
    isAnonymous: boolean;
    user?: SocketUser;
  } | null {
    const userIdOrToken = this.socketToUser.get(socket.id);
    if (!userIdOrToken) return null;

    const userResult = getConnectedUser(userIdOrToken, this.connectedUsers);
    if (!userResult) return null;

    const socketUser = userResult.user;
    return {
      participantId: socketUser.participantId || socketUser.id,
      userId: socketUser.userId,
      isAnonymous: socketUser.isAnonymous,
      user: socketUser
    };
  }

  /**
   * Resolve participant ID for a given conversation.
   * For anonymous users, their socket id IS the participantId.
   * For registered users, look up their Participant row for this conversation.
   */
  private async _resolveParticipantId(
    userId: string | undefined,
    fallbackParticipantId: string,
    conversationId: string,
    isAnonymous: boolean
  ): Promise<string | null> {
    if (isAnonymous) {
      return fallbackParticipantId;
    }

    if (!userId) return null;

    const cacheKey = `${userId}:${conversationId}`;
    const cached = this.participantIdCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const result = await resolveParticipant({
      prisma: this.prisma,
      userIdOrToken: userId,
      conversationId,
      connectedUsers: this.connectedUsers,
    });

    if (result?.participantId) {
      this.participantIdCache.set(cacheKey, result.participantId);
    }

    return result?.participantId ?? null;
  }

  /**
   * Invalidate participantId cache entries for a given user (e.g. on leave/kick).
   * Pass conversationId to remove just one entry, omit to clear all for the user.
   */
  invalidateParticipantCache(userId: string, conversationId?: string): void {
    if (conversationId) {
      this.participantIdCache.delete(`${userId}:${conversationId}`);
    } else {
      for (const key of this.participantIdCache.keys()) {
        if (key.startsWith(`${userId}:`)) {
          this.participantIdCache.delete(key);
        }
      }
    }
  }

  /**
   * Récupère les traductions d'un message.
   * Court-circuite la DB si le champ translations est déjà présent sur l'objet
   * (messages tout juste créés → null, messages re-broadcastés après traduction → objet).
   */
  private async _getMessageTranslations(message: Message): Promise<unknown[]> {
    if (message.translations !== undefined) {
      return this._parseTranslations(message.id, message.translations);
    }
    const msg = await this.prisma.message.findUnique({
      where: { id: message.id },
      select: { translations: true }
    });
    return this._parseTranslations(message.id, msg?.translations);
  }

  /**
   * Sérialise les traductions d'un message pour le fil `message:new`.
   *
   * Deux formes entrent ici, et une seule sort :
   * - une **carte Mongo** (`{ "en": { text, translationModel, ... } }`), telle
   *   que la colonne `Message.translations` la stocke — c'est ce que rend le
   *   `findUnique` ci-dessus, et ce que porte un message re-broadcasté après
   *   traduction ;
   * - un **tableau déjà au format API**, ce que le type partagé
   *   `Message.translations` promet (`readonly MessageTranslation[]`) — laissé
   *   intact, le re-transformer produirait `targetLanguage: "0"` (les clés
   *   d'un tableau sont ses index).
   *
   * La carte passe par `transformTranslationsToArray`, le MÊME sérialiseur que
   * le chemin REST/ZMQ (`MeeshySocketIOManager._servedTranslations`). Ce
   * handler en portait une seconde copie qui répandait l'entrée Mongo telle
   * quelle (`{ targetLanguage, ...data }`) : il en sortait `text`, jamais
   * `translatedContent`, et ni `id` ni `messageId`. Ces trois champs sont NON
   * optionnels dans `APITextTranslation` (SDK iOS), et `APIMessage.init(from:)`
   * décode le tableau avec `try` et non `try?` — une seule entrée mal formée
   * fait échouer le décodage du `message:new` ENTIER : le message n'apparaît
   * pas du tout en temps réel, il ne lui manque pas seulement ses traductions.
   * Le même message rechargé par `GET /messages` s'affichait normalement ; la
   * visibilité dépendait donc du transport qui l'avait apporté.
   *
   * Les entrées inexploitables de la carte (valeur nulle, primitive, `text`
   * non textuel — une colonne `Json` n'a pas de schéma pour l'interdire) sont
   * ÉCARTÉES avant transformation, jamais émises mutilées : une entrée sans
   * `translatedContent` utilisable ferait échouer le décodage du message
   * entier, exactement le défaut que ce sérialiseur corrige. Les écarter ici
   * plutôt que de laisser `transformTranslationsToArray` déréférencer `null`
   * garde aussi les traductions VALIDES de la même carte — un seul `throw`
   * remonterait au `.catch(() => [])` de l'appelant et les perdrait toutes.
   */
  private _parseTranslations(messageId: string, translations: unknown): unknown[] {
    if (!translations || typeof translations !== 'object') return [];
    if (Array.isArray(translations)) return translations;

    const usableEntries = Object.entries(translations as Record<string, unknown>)
      .filter(([, data]) => typeof (data as { text?: unknown })?.text === 'string');

    return transformTranslationsToArray(
      messageId,
      Object.fromEntries(usableEntries) as Record<string, MessageTranslationJSON>
    );
  }

  /**
   * Met à jour les unread counts pour tous les participants.
   *
   * Délègue à `emitUnreadCountsToRecipients` — l'unité partagée par les TROIS
   * transports d'envoi (WS ici, REST/ZMQ via `MeeshySocketIOManager`, lien de
   * partage via `broadcastLinkMessage`). L'implémentation vivait ici, dans un
   * `private`, donc inatteignable par les routes de lien qui contournent cette
   * classe : leur badge ne bougeait jamais.
   *
   * `preloadedParticipants` est transmis tel quel — `broadcastNewMessage` a déjà
   * chargé cette liste pour la file hors ligne, et un second aller-retour sur le
   * chemin le plus chaud du service n'est pas acceptable.
   *
   * Ne prend que le `senderId` — la seule chose que l'unité lise du message.
   * Exiger un `Message` complet obligeait les appelants qui n'en ont qu'une
   * projection (la SUPPRESSION lit un `select` étroit) à mentir par cast.
   */
  private async _updateUnreadCounts(
    senderId: string,
    conversationId: string,
    preloadedParticipants?: { id: string; userId: string | null; joinedAt: Date }[],
    about?: string
  ): Promise<void> {
    await emitUnreadCountsToRecipients({
      io: this.io,
      prisma: this.prisma,
      readStatusService: this.readStatusService,
      bridgeService: this.bridgeService,
      conversationId,
      senderId, about,
      participants: preloadedParticipants,
      onError: (error) => handlerLogger.warn('unread count update failed', { error }),
    });
  }


  private async _resolveMentionUserIds(usernames: string[]): Promise<string[]> {
    if (usernames.length === 0) return [];
    try {
      return await resolveUsernamesToIds(this.prisma, usernames);
    } catch (error) {
      handlerLogger.warn('mention user lookup failed (mentions skipped)', { usernames, error });
      return [];
    }
  }

  /** Décision 2026-11-01 — l'agent lit le repos DÉCHIFFRÉ, jamais le bout en bout (`agentMessageNotification`). */
  private async _notifyAgent(served: Message): Promise<void> {
    if (!this.agentClient || !agentMayReadMessage(served)) return;
    const message = await agentReadableMessage(served, gatewayKeyring(this.prisma));
    notifyAgentOfMessage({
      agent: this.agentClient,
      message: {
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        ...agentSenderIdentity(message.sender),
        content: message.content,
        originalLanguage: message.originalLanguage,
        encryptionMode: message.encryptionMode, isEncrypted: message.isEncrypted,
        replyToId: message.replyToId,
        mentionedUserIds: await this._resolveMentionUserIds((message.validatedMentions as string[] | undefined) ?? []),
        createdAt: message.createdAt,
      },
      onError: (err) => handlerLogger.warn('agent event delivery failed (non-blocking)', { messageId: message.id, error: err }),
    });
  }

  private _sendError(
    callback: ((response: SocketIOResponse<{ messageId: string }>) => void) | undefined,
    error: string,
    socket: MeeshySocket,
    code?: string
  ): void {
    const errorResponse: SocketIOResponse<{ messageId: string }> = {
      success: false,
      error,
      ...(code ? { code } : {})
    };
    if (callback) callback(errorResponse);
    socket.emit(SERVER_EVENTS.ERROR, { message: error, ...(code ? { code } : {}) });
  }

  private _sendGenericError(
    callback: ((response: SocketIOResponse) => void) | undefined,
    error: string,
    socket: MeeshySocket,
    code?: string
  ): void {
    const errorResponse: SocketIOResponse = {
      success: false,
      error,
      ...(code ? { code } : {})
    };
    if (callback) callback(errorResponse);
    socket.emit(SERVER_EVENTS.ERROR, { message: error, ...(code ? { code } : {}) });
  }

  /**
   * DM-only bidirectional block gate shared by `message:send` and
   * `message:send-with-attachments`. Returns true when the conversation is a
   * direct/dm and the sender is blocked by — or has blocked — any other active
   * participant. Non-direct conversations are never block-enforced.
   *
   * The result is cached per ordered pair of participants for 5 minutes. The
   * cache key is symmetric (the user ids are sorted) so it reflects the
   * bidirectional semantics: blocking in either direction yields the same key.
   */
  private async _isDirectMessageBlocked(
    conversationId: string,
    userId: string
  ): Promise<boolean> {
    return isDirectMessageBlocked(this.prisma, conversationId, userId);
  }

  /**
   * Envoie une réponse de succès
   *
   * Wrapped in try-catch: a throwing callback must never propagate up to the
   * Socket.IO event handler frame, which would tear down the entire socket
   * connection for an unrelated serialization / client-side bug.
   */
  private _sendResponse(
    callback: ((response: SocketIOResponse<{ messageId: string; clientMessageId?: string; createdAt?: string }>) => void) | undefined,
    response: MessageResponse, socket?: MeeshySocket,
    /** Le cid SOUMIS — #17058. Jamais celui de la ligne relue. */
    submittedClientMessageId?: string,
  ): void {
    const refusal = response.success ? null : messageRefusalEvent(response);
    if (refusal) socket?.emit(SERVER_EVENTS.ERROR, refusal);
    if (!callback) return;

    try {
      if (response.success && response.data) {
        // Phase 4 §6.2 — echo `clientMessageId` back so iOS / web can match the
        // ACK against their pending optimistic row by cid (the `messageId`
        // alone is insufficient: the optimistic row has a `cid_*` local id
        // and only learns the server `messageId` from this very ACK).
        // `createdAt` is echoed too so the WS-first send path can stamp the
        // optimistic row with the authoritative server time without waiting
        // for the `message:new` broadcast.
        callback({
          success: true,
          data: buildMessageAckData({
            row: response.data as MessageAckSource,
            ...(submittedClientMessageId ? { submittedClientMessageId } : {}),
          }),
        });
      } else callback(buildMessageFailureAck(response));
    } catch (error) {
      handlerLogger.error('ACK callback threw — socket connection preserved', { error });
    }
  }
}
