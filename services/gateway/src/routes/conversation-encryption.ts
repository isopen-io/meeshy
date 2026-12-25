/**
 * Conversation Encryption Routes
 *
 * Handles encryption settings for conversations:
 * - Enable encryption (E2EE, Server, or Hybrid mode)
 * - Get encryption status
 * - Disable encryption (#12522) — at-rest modes only (server, hybrid). An e2ee
 *   conversation NEVER goes back to plaintext (#12949): DELETE answers
 *   409 E2EE_IRREVERSIBLE, and so does a POST that would set another mode.
 *
 * Encryption Modes:
 * - e2ee: Full end-to-end encryption (Signal Protocol) - NO translation
 * - server: Server-side encryption (AES-256-GCM) - translation supported
 * - hybrid: chiffré AU REPOS comme server (#11374) — jamais de bout en bout - translation supported
 */

import { FastifyInstance, FastifyReply } from 'fastify';
import { getEncryptionService } from '../services/EncryptionService';
import { createUnifiedAuthMiddleware, UnifiedAuthRequest } from '../middleware/auth';
import { validateParams, validateBody } from '../validation/helpers.js';
import { ConversationIdParamSchema, SetEncryptionModeBodySchema } from '../validation/conversation-encryption-schemas.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { sendSuccess, sendBadRequest, sendError, sendForbidden, sendInternalError } from '../utils/response.js';
import { isServerAtRestUnavailable } from '../services/messaging/serverAtRest';
import {
  noticeDelivery,
  postSystemNotice,
  type SocketNoticeGateway,
  type SystemNoticeDeps,
  type SystemNoticeInput,
} from '../services/conversations/conversationNotice';
import { refuserCommeIntrouvable } from './conversations/utils/access-control';
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority';
import { MemberRole } from '@meeshy/shared/types/role-types';
import {
  ENCRYPTION_ACTIVATION_RESTRICTED_CODE,
  mayActivateConversationEncryption,
} from '../utils/encryption-activation-policy';
import {
  E2EE_DIRECT_ALREADY_END_TO_END_MESSAGE,
  E2EE_DIRECT_NOT_A_PAIR_MESSAGE,
  E2EE_ERROR_CODES,
  E2EE_IRREVERSIBLE_MESSAGE,
  E2EE_PARTICIPANT_WITHOUT_DEVICE_MESSAGE,
} from '@meeshy/shared/types/e2ee-directory';
import { membersWithoutEndToEndDevice } from '../services/e2ee/members-without-device';
import { otherEndToEndDirectOf, pairOfMembers, serverReadsMode } from '../services/conversations/directPair';
import {
  ENCRYPTION_MODE_UNSUPPORTED_CODE,
  END_TO_END_DIRECT_ONLY_MESSAGE,
  endToEndSupportsConversationType,
} from '@meeshy/shared/utils/conversation-creation-encryption';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { participantUserRooms } from '../socketio/emitToConversationParticipants';
import { cutTalkiesOnEndToEnd, talkieCutDepsOf } from '../services/talkie/talkieCut';
import { endLiveLocationsOnEndToEnd } from '../services/liveLocation/liveLocationCut';
import type { ConversationEncryptionChangedEventData } from '@meeshy/shared/types/socketio-events';
import {
  ENCRYPTION_ALREADY_ENABLED_CODE,
  ENCRYPTION_NOT_ENABLED_CODE,
  ENCRYPTION_AT_REST_PERMANENT_CODE,
  ENCRYPTION_AT_REST_PERMANENT_MESSAGE,
  encryptionStatusView,
  regimeEpochOf,
  regimeIsActive,
  regimeIsEndToEnd,
  regimeMayBeLeft,
  switchEncryptionRegime,
  type SwitchedRegime,
} from '../services/conversations/encryptionRegime';
const logger = enhancedLogger.child({ module: 'ConversationEncryptionRoutes' });

// EncryptionMode type - defined locally to avoid build order issues
type EncryptionMode = 'e2ee' | 'server' | 'hybrid';

/**
 * La diffusion de l'avis, DÉTACHÉE de la réponse (#11416) : `message:new` et
 * `conversation:updated` partent par le chemin ordinaire des messages, mais
 * l'activation ne les attend pas — l'avis est déjà écrit, et une émission
 * lente ou en panne ne doit ni retenir ni faire échouer le geste. La remise
 * ciblée d'un groupe encore silencieux (#14659) n'émet qu'un `message:new` par
 * créateur, sans lecture : elle passe telle quelle.
 */
function detachedNoticeDelivery(gateway: SocketNoticeGateway): Pick<SystemNoticeDeps, 'broadcast' | 'deliverTo'> {
  const { broadcast, deliverTo } = noticeDelivery(gateway);
  return {
    deliverTo,
    broadcast: async (message, conversationId) => {
      void Promise.resolve(broadcast?.(message, conversationId)).catch((error: unknown) => {
        logger.warn('encryption notice written but not broadcast', {
          conversationId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    },
  };
}

interface EnableEncryptionRequest {
  mode: EncryptionMode;
}

interface EncryptionStatusParams {
  conversationId: string;
}

type RegimeMember = {
  /**
   * La SEULE raison d'être de ce champ : nommer la room personnelle d'un
   * participant SANS compte (`userId ?? id`). Un invité de lien partagé n'a pas
   * de ligne `User`, et l'adresser par `userId` seul saute une room qui EXISTE.
   */
  readonly id: string;
  readonly userId: string | null;
  readonly role?: string | null;
  readonly user?: { readonly role?: string | null } | null;
};

type RegimeConversation = {
  readonly id: string;
  readonly type: string;
  readonly encryptionEnabledAt: Date | null;
  readonly encryptionMode: string | null;
  readonly encryptionEnabledBy: string | null;
  readonly encryptionEpoch?: number | null;
  /** #12822 — la clé que la conversation désigne déjà ; l'activation la reprend si elle s'ouvre. */
  readonly serverEncryptionKeyId?: string | null;
  readonly participants: readonly RegimeMember[];
};

/** La lecture UNIQUE du régime et des membres actifs, pour les trois routes. */
const REGIME_SELECT = {
  id: true,
  type: true,
  encryptionEnabledAt: true,
  encryptionMode: true,
  encryptionEnabledBy: true,
  encryptionEpoch: true,
  serverEncryptionKeyId: true,
  participants: {
    where: { isActive: true },
    select: {
      // `id` ET `userId` : la projection est la moitié de la loi `userId ?? id`
      // (#16830). Sans la colonne, la room d'un invité est inadressable en
      // aval, et aucun témoin de comportement ne peut le voir — un double
      // Prisma rend ce qu'on lui dit quel que soit le `select`.
      id: true,
      userId: true,
      role: true,
      user: { select: { role: true } }
    }
  }
} as const;

/** Le refus d'une bascule : ni mode ni époque, rien que ce qu'il faut pour le dire. */
type ToggleRefusal = (reply: FastifyReply) => void;

/**
 * Qui bascule le régime, dans les deux sens (#12517, #12588, #11218) — la
 * politique UNIQUE de plateforme (`mayActivateConversationEncryption`), puis,
 * hors tête-à-tête, le rang de conversation. Rend le refus, ou `null`.
 */
function toggleRefusal(conversation: RegimeConversation, member: RegimeMember): ToggleRefusal | null {
  if (!mayActivateConversationEncryption({ platformRole: member.user?.role })) {
    return (reply) => sendForbidden(reply, 'Encryption can only be enabled or disabled by a platform staff role (ANALYST or above) for now', {
      code: ENCRYPTION_ACTIVATION_RESTRICTED_CODE,
    });
  }
  const hasModeratorRole = actorHasMinimumRole(
    { conversationRole: member.role, platformRole: member.user?.role },
    MemberRole.MODERATOR
  );
  if (conversation.type !== 'direct' && !hasModeratorRole) {
    return (reply) => sendForbidden(reply, 'Only moderators and above can enable or disable encryption in group conversations');
  }
  return null;
}

const memberOf = (conversation: RegimeConversation | null, userId: string): RegimeMember | undefined =>
  conversation?.participants.find((participant) => participant.userId === userId);

function encryptionChange(conversationId: string, switched: SwitchedRegime, actorUserId: string): ConversationEncryptionChangedEventData {
  return {
    conversationId,
    isEncrypted: switched.mode !== null,
    mode: switched.mode,
    epoch: switched.epoch,
    changedByUserId: actorUserId,
    changedAt: new Date().toISOString(),
  };
}

export default async function encryptionRoutes(fastify: FastifyInstance) {
  const prisma = fastify.prisma;
  const encryptionService = await getEncryptionService(prisma);
  const authMiddleware = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: false
  });

  /** #12949 — le bout en bout ne se quitte pas : lisible et stable pour un ancien client (#9223). */
  const irreversible = (reply: FastifyReply) =>
    sendError(reply, 409, E2EE_IRREVERSIBLE_MESSAGE, { code: E2EE_ERROR_CODES.IRREVERSIBLE });

  /**
   * #12966 — une paire a au plus UN tête-à-tête chiffré de bout en bout. Le
   * refus nomme celui qui existe : l'appelant, membre actif des deux, peut y
   * être mené.
   */
  const pairAlreadyEndToEnd = (reply: FastifyReply, existingConversationId: string) =>
    sendError(reply, 409, E2EE_DIRECT_ALREADY_END_TO_END_MESSAGE, {
      code: E2EE_ERROR_CODES.DIRECT_ALREADY_END_TO_END,
      details: { existingConversationId },
    });

  /**
   * #16113 — aucun client ne chiffre un groupe de bout en bout, et le bout en
   * bout ne se quitte pas (#12949) : le même refus que la création, lisible
   * par un ancien client (#9223). Un groupe déjà `e2ee` n'arrive pas ici.
   */
  const endToEndDirectOnly = (reply: FastifyReply) =>
    sendError(reply, 400, END_TO_END_DIRECT_ONLY_MESSAGE, { code: ENCRYPTION_MODE_UNSUPPORTED_CODE });

  /** #12966 — un tête-à-tête ne se chiffre de bout en bout qu'entre deux membres inscrits actifs : un tiers ne contourne pas la règle de la paire. */
  const notAPair = (reply: FastifyReply) =>
    sendError(reply, 409, E2EE_DIRECT_NOT_A_PAIR_MESSAGE, { code: E2EE_ERROR_CODES.DIRECT_NOT_A_PAIR });

  /** #20073 — un membre sans appareil chiffré ne lirait rien : la bascule le nomme et n'écrit rien. */
  const participantsWithoutDevice = (reply: FastifyReply, userIds: readonly string[]) =>
    sendError(reply, 409, E2EE_PARTICIPANT_WITHOUT_DEVICE_MESSAGE, {
      code: E2EE_ERROR_CODES.PARTICIPANT_WITHOUT_DEVICE,
      details: { withoutDeviceUserIds: userIds },
    });

  /** Le tête-à-tête chiffré que la paire a déjà, à côté de ce tête-à-tête lisible, ou `null`. */
  const pairEndToEndOf = async (conversation: RegimeConversation): Promise<string | null> => {
    // Un tête-à-tête que le serveur lit — clair, `server` ou `hybrid` — peut
    // désormais monter en `e2ee` (2026-11-01) : la règle de la paire (#12966)
    // le juge comme un tête-à-tête en clair. Seul un chiffré n'a pas d'autre chiffré à chercher.
    if (conversation.type !== 'direct' || !serverReadsMode(conversation.encryptionMode) || (regimeIsActive(conversation) && !conversation.encryptionMode)) return null;
    const pair = pairOfMembers(conversation.participants.map((participant) => participant.userId));
    return pair ? otherEndToEndDirectOf(fastify.prisma, { conversationId: conversation.id, pair }) : null;
  };

  const regimeChanged = (reply: FastifyReply) =>
    sendError(reply, 409, 'The encryption of this conversation has just changed: reload it and try again', {
      code: E2EE_ERROR_CODES.REGIME_CHANGED,
    });

  /**
   * #14490 — le bout en bout vient d'être écrit : la voix en clair de la paire s'arrête
   * à l'instant, sans attendre le rejugement du relais. Une coupure qui ne s'écrit pas
   * ne défait pas la bascule (irréversible, #12949) : le rejugement d'arrière-plan prend le
   * relais au fragment suivant (au plus `REJUDGE_EVERY_MS` + `REJUDGE_TIMEOUT_MS`).
   */
  const cutClearTalkies = async (conversation: RegimeConversation): Promise<void> => {
    try {
      await cutTalkiesOnEndToEnd(talkieCutDepsOf(), { userIds: conversation.participants.map((participant) => participant.userId) });
    } catch (error) {
      logger.warn('end-to-end enabled but the talkie cut was not written', {
        conversationId: conversation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * #13365 — le bout en bout vient d'être écrit : plus aucun lieu en clair ne se relaie
   * dans ce fil, et les partages de position en cours s'éteignent. Comme la coupure du
   * talkie, une extinction qui échoue ne défait pas la bascule : la loi d'admission
   * refuse tout nouveau partage et toute session inconnue, et le pas d'une minute
   * de chaque session connue la rejoue — une extinction perdue tient au plus une minute.
   */
  const endClearLiveLocations = async (conversation: RegimeConversation): Promise<void> => {
    try {
      await endLiveLocationsOnEndToEnd({ conversationId: conversation.id });
    } catch (error) {
      logger.warn('end-to-end enabled but live locations were not ended', {
        conversationId: conversation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * Après une bascule : l'avis système (auteur nommé, #12522) et l'événement
   * `conversation:encryption-changed` vers la room personnelle de chaque
   * membre actif. Ni l'un ni l'autre ne retient ni ne fait échouer le geste.
   */
  const announceSwitch = async (
    conversation: RegimeConversation,
    switched: SwitchedRegime,
    actorUserId: string,
    notice: (actor: { participantId: string; displayName: string }) => Pick<SystemNoticeInput, 'content' | 'originalLanguage' | 'metadata'>,
  ): Promise<void> => {
    const actor = await fastify.prisma.participant.findFirst({
      where: { userId: actorUserId, conversationId: conversation.id, isActive: true },
      select: { id: true, displayName: true }
    });
    if (actor) {
      await postSystemNotice(
        { prisma: fastify.prisma, ...detachedNoticeDelivery(fastify.socketIOHandler) },
        { conversationId: conversation.id, senderParticipantId: actor.id, ...notice({ participantId: actor.id, displayName: actor.displayName }) },
      );
    }
    try {
      const io = fastify.socketIOHandler?.getManager()?.getIO();
      const change = encryptionChange(conversation.id, switched, actorUserId);
      // #16830 — la loi `userId ?? id`, par son site UNIQUE. Le `flatMap` qui
      // vivait ici JETAIT tout participant sans compte, pendant que le
      // doc-comment ci-dessus promettait « chaque membre actif » : un invité de
      // lien partagé gardait son `encryptionMode` périmé, le web n'appliquant le
      // régime QUE depuis cet événement (`applyEncryptionAnnounced`). Il voyait
      // pourtant l'avis système dans le fil, celui-là partant bien à la room de
      // conversation — annoncé à tous, appliqué chez les seuls inscrits.
      //
      // Les rooms PERSONNELLES seules, comme avant : un destinataire déjà dans
      // le fil n'a pas besoin d'une seconde copie, et `postSystemNotice` a déjà
      // adressé la room de conversation.
      const rooms = participantUserRooms(conversation.participants); // vide, `to([])` s'adresserait à TOUT le monde
      if (rooms.length > 0) io?.to(rooms).emit(SERVER_EVENTS.CONVERSATION_ENCRYPTION_CHANGED, change);
    } catch (error) {
      logger.warn('encryption switched but not announced on sockets', {
        conversationId: conversation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * GET /api/v1/conversations/:conversationId/encryption-status
   * Get encryption status for a conversation
   */
  fastify.get<{
    Params: EncryptionStatusParams;
  }>(
    '/conversations/:conversationId/encryption-status',
    {
      preValidation: [authMiddleware],
      preHandler: [validateParams(ConversationIdParamSchema)],
    },
    async (request, reply) => {
      try {
        const { conversationId } = request.params as EncryptionStatusParams;
        const authRequest = request as UnifiedAuthRequest;
        const authContext = authRequest.authContext;

        const conversation = await fastify.prisma.conversation.findUnique({
          where: { id: conversationId },
          select: REGIME_SELECT,
        }) as RegimeConversation | null;

        if (!conversation) {
          return refuserCommeIntrouvable(reply);
        }

        // Un non-membre reçoit le 404 d'une conversation inexistante (#8116).
        const member = authContext.isAnonymous ? undefined : memberOf(conversation, authContext.userId);
        if (!authContext.isAnonymous && !member) {
          return refuserCommeIntrouvable(reply);
        }

        const status = encryptionStatusView(conversation, {
          mayToggle: member !== undefined && toggleRefusal(conversation, member) === null,
          pairEndToEndConversationId: member === undefined ? null : await pairEndToEndOf(conversation),
        });

        return sendSuccess(reply, status);

      } catch (error) {
        logger.error('Error getting encryption status', error as Error);
        return sendInternalError(reply, 'Internal server error');
      }
    }
  );

  /**
   * POST /api/v1/conversations/:conversationId/encryption
   * Enable encryption for a conversation (disable it with DELETE, #12522).
   * Restricted to platform ANALYST and above (#12517, #12588, utils/encryption-activation-policy.ts).
   */
  fastify.post<{
    Params: EncryptionStatusParams;
    Body: EnableEncryptionRequest;
  }>(
    '/conversations/:conversationId/encryption',
    {
      preValidation: [authMiddleware],
      preHandler: [validateParams(ConversationIdParamSchema), validateBody(SetEncryptionModeBodySchema)],
    },
    async (request, reply) => {
      try {
        const { conversationId } = request.params as EncryptionStatusParams;
        const { mode } = request.body as EnableEncryptionRequest;
        const authRequest = request as UnifiedAuthRequest;
        const authContext = authRequest.authContext;

        // Anonymous users cannot enable encryption
        if (authContext.isAnonymous) {
          return sendForbidden(reply, 'Anonymous users cannot enable encryption');
        }

        // Validate mode
        if (!mode || !['e2ee', 'server', 'hybrid'].includes(mode)) {
          return sendBadRequest(reply, 'Invalid encryption mode. Must be "e2ee", "server", or "hybrid"');
        }

        // #12563 — l'appartenance, puis la politique, AVANT toute information
        // sur la conversation : un étranger reçoit le 404 d'un identifiant
        // inexistant, qu'elle soit chiffrée ou non ; un membre sans le rôle
        // reçoit le 403 de la politique, jamais « déjà activé ».
        const conversation = await fastify.prisma.conversation.findUnique({
          where: { id: conversationId },
          select: REGIME_SELECT,
        }) as RegimeConversation | null;

        const member = memberOf(conversation, authContext.userId);
        if (!conversation || !member) {
          return refuserCommeIntrouvable(reply);
        }

        const refusal = toggleRefusal(conversation, member);
        if (refusal) {
          return refusal(reply);
        }

        if (regimeIsEndToEnd(conversation) && mode !== 'e2ee') {
          return irreversible(reply);
        }

        // Directive porteur du 2026-11-01 — le chiffrement au repos ne se
        // désactive plus : `server` et `hybrid` se quittent vers un AUTRE mode.
        // Seul le mode qu'elle porte déjà, ou une anomalie (date sans mode), refuse.
        if (regimeIsActive(conversation) && (conversation.encryptionMode === mode || !regimeMayBeLeft(conversation))) {
          return sendBadRequest(reply, 'Encryption is already enabled for this conversation', {
            code: ENCRYPTION_ALREADY_ENABLED_CODE,
          });
        }

        if (mode === 'e2ee' && !endToEndSupportsConversationType(conversation.type)) {
          return endToEndDirectOnly(reply);
        }

        if (mode === 'e2ee') {
          if (!pairOfMembers(conversation.participants.map((participant) => participant.userId))) {
            return notAPair(reply);
          }
          const existingEndToEnd = await pairEndToEndOf(conversation);
          if (existingEndToEnd) {
            return pairAlreadyEndToEnd(reply, existingEndToEnd);
          }
          const unequipped = await membersWithoutEndToEndDevice(prisma, conversation.participants.map((participant) => participant.userId));
          if (unequipped.length > 0) {
            return participantsWithoutDevice(reply, unequipped);
          }
        }

        // Determine encryption protocol based on mode
        // - e2ee: Signal Protocol only
        // - server: AES-256-GCM only
        // - hybrid: Both (Signal + AES-256-GCM)
        const protocol = mode === 'e2ee' ? 'signal_v3' : 'aes-256-gcm';

        // Get or create server encryption key (for server and hybrid modes)
        let serverEncryptionKeyId: string | null = null;
        if (mode === 'server' || mode === 'hybrid') {
          // #11381 — la clé est RATTACHÉE à sa conversation : elle n'ouvre rien ailleurs.
          // #12822 — la clé déjà désignée, qui s'ouvre encore, est reprise.
          serverEncryptionKeyId = await encryptionService.activationKeyId(conversationId, conversation.serverEncryptionKeyId ?? null);
        }

        // #12521 — UNE écriture conditionnelle sur l'époque lue.
        const switched = await switchEncryptionRegime(fastify.prisma, {
          conversationId,
          observedEpoch: regimeEpochOf(conversation),
          target: { mode, protocol, enabledBy: authContext.userId, serverEncryptionKeyId },
          at: new Date(),
        });
        if (!switched) {
          return regimeChanged(reply);
        }

        if (mode === 'e2ee') {
          await cutClearTalkies(conversation);
          await endClearLiveLocations(conversation);
        }

        // Create system message to notify members
        const encryptionMessages: Record<EncryptionMode, string> = {
          e2ee: '🔒 End-to-end encryption enabled. Messages are now fully encrypted.',
          server: '🔐 Server-side encryption enabled. Messages are encrypted with translation support.',
          // #11374 — `hybrid` est chiffré AU REPOS, comme `server` : jamais « de bout en bout ».
          hybrid: '🔐 Server-side encryption enabled. Messages are encrypted at rest with translation support.',
        };

        const encryptionLabels: Record<EncryptionMode, string> = {
          e2ee: 'End-to-end',
          server: 'Server-side',
          hybrid: 'Hybrid',
        };

        // #11416 — l'avis suit le chemin ordinaire d'un message système :
        // il devient le dernier message du fil, puis part en `message:new`
        // (room de la conversation) et en `conversation:updated` porteur de
        // `lastMessageSystemEvent` (rooms personnelles des membres). La ligne
        // de liste en lit la clé localisable `system.encryption-enabled`
        // (#7545) ; le web y ferme le régime de chiffrement (#11373).
        await announceSwitch(conversation, switched, authContext.userId, (actor) => ({
          content: encryptionMessages[mode],
          originalLanguage: 'en',
          metadata: { kind: 'encryption-enabled', mode, epoch: switched.epoch, actor },
        }));

        logger.info('Encryption enabled for conversation', { conversationId, mode, epoch: switched.epoch });

        return sendSuccess(reply, encryptionStatusView(
          { encryptionMode: switched.mode, encryptionEnabledAt: switched.enabledAt, encryptionEnabledBy: switched.enabledBy, encryptionEpoch: switched.epoch },
          { mayToggle: true },
        ), { message: `${encryptionLabels[mode]} encryption enabled successfully` });

      } catch (error) {
        // #11381 — sans clé maîtresse, aucun mode `server`/`hybrid` ne s'active.
        if (isServerAtRestUnavailable(error)) {
          logger.error('Server encryption unavailable: ENCRYPTION_MASTER_KEY missing or invalid', { reason: error.reason });
          return sendError(reply, 503, error.message, { code: error.code });
        }
        logger.error('Error enabling encryption', error as Error);
        return sendInternalError(reply, 'Internal server error');
      }
    }
  );
  /**
   * DELETE /api/v1/conversations/:conversationId/encryption
   * Disable AT-REST encryption (#12522) : `server` ou `hybrid` seulement, que
   * le serveur lit déjà. Une conversation `e2ee` ne repasse JAMAIS en clair
   * (#12949) : 409 E2EE_IRREVERSIBLE, rien n'est écrit ni annoncé — et
   * l'écriture conditionnelle le refuserait de toute façon. Même gardes que
   * l'activation, dans le même ordre (#12563) : un étranger reçoit le 404, un
   * membre sans le rôle le 403, avant tout mot sur le régime.
   */
  fastify.delete<{
    Params: EncryptionStatusParams;
  }>(
    '/conversations/:conversationId/encryption',
    {
      preValidation: [authMiddleware],
      preHandler: [validateParams(ConversationIdParamSchema)],
    },
    async (request, reply) => {
      try {
        const { conversationId } = request.params as EncryptionStatusParams;
        const authContext = (request as UnifiedAuthRequest).authContext;

        if (authContext.isAnonymous) {
          return sendForbidden(reply, 'Anonymous users cannot disable encryption');
        }

        const conversation = await fastify.prisma.conversation.findUnique({
          where: { id: conversationId },
          select: REGIME_SELECT,
        }) as RegimeConversation | null;

        const member = memberOf(conversation, authContext.userId);
        if (!conversation || !member) {
          return refuserCommeIntrouvable(reply);
        }

        const refusal = toggleRefusal(conversation, member);
        if (refusal) {
          return refusal(reply);
        }

        if (!regimeIsActive(conversation)) {
          return sendBadRequest(reply, 'Encryption is not enabled for this conversation', {
            code: ENCRYPTION_NOT_ENABLED_CODE,
          });
        }

        if (!regimeMayBeLeft(conversation)) {
          logger.warn('Refused to disable an irreversible encryption regime', { conversationId, mode: conversation.encryptionMode });
          return irreversible(reply);
        }

        // Directive porteur du 2026-11-01 — le serveur chiffre toujours au
        // repos : on change de mode, on ne repasse jamais en clair.
        return sendError(reply, 409, ENCRYPTION_AT_REST_PERMANENT_MESSAGE, { code: ENCRYPTION_AT_REST_PERMANENT_CODE });

      } catch (error) {
        logger.error('Error disabling encryption', error as Error);
        return sendInternalError(reply, 'Internal server error');
      }
    }
  );
}
