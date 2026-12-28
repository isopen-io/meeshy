import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError, logger } from '../utils/logger';
import { sendSuccess, sendError, sendBadRequest, sendForbidden, sendNotFound, sendInternalError } from '../utils/response.js';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { resolveConversationId } from '../utils/conversation-id-cache';
import { isDirectMessageBlocked } from '../utils/direct-message-block';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { creditTranslationRequest, lazyTranslationRequestEngagement } from '../services/messaging/translationRequestCredit';
import { gatewayKeyring, SERVER_AT_REST_UNREADABLE_TRANSLATION_MESSAGE, translationSourceOf } from '../services/messaging/atRestTranslationSource';
import { SERVER_AT_REST_UNAVAILABLE, SERVER_AT_REST_UNREADABLE } from '../services/messaging/serverAtRest';
import { GLOBAL_ADULTS_ONLY_CODE } from '../services/messaging/conversationWriteAdmission';
import { relayRefusalStatus } from '../services/e2ee/e2ee-relay-errors';
import { ErrorCode, ErrorMessages } from '@meeshy/shared/types';
import { historyReaderFromAuthContext } from '../services/historyFloor';
import { readerMayTranslateMessage } from '../services/messaging/translationReadGate';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';

// ===== SCHEMAS DE VALIDATION =====
const TranslateRequestSchema = z.object({
  text: z.string().min(1).max(1000).optional(),
  // Borne alignée sur la SSOT `CommonSchemas.language` (`packages/shared/utils/validation.ts`,
  // `.max(6)`) : un code ISO 639-3 régionalisé (`bas-CM`, `ewo-CM`) fait 6 caractères.
  source_language: z.string().min(2).max(6).optional(),
  target_language: z.string().min(2).max(6),
  model_type: z.enum(['basic', 'medium', 'premium']).optional(),
  message_id: z.string().optional(),
  conversation_id: z.string().optional()
}).refine((data) => {
  return (data.text !== undefined && data.text.length > 0) || (data.message_id !== undefined);
}, {
  message: "Either 'text' or 'message_id' must be provided"
});

// ===== TYPES =====
interface TranslateRequest {
  text?: string;
  source_language?: string;
  target_language: string;
  model_type?: 'basic' | 'medium' | 'premium';
  message_id?: string;
  conversation_id?: string;
}

// =============================================================================
// OpenAPI Schemas
// =============================================================================

/**
 * OpenAPI schema for non-blocking translation request body
 */
const translateRequestSchema = {
  type: 'object',
  properties: {
    text: {
      type: 'string',
      minLength: 1,
      maxLength: 1000,
      description: 'Text to translate. Required if message_id is not provided.',
      example: 'Hello, how are you?'
    },
    source_language: {
      type: 'string',
      minLength: 2,
      maxLength: 6,
      description: 'Source language code (ISO 639-1/639-3, optional BCP-47 region subtag e.g. bas-CM). Optional, can be auto-detected.',
      example: 'en'
    },
    target_language: {
      type: 'string',
      minLength: 2,
      maxLength: 6,
      description: 'Target language code (ISO 639-1/639-3, optional BCP-47 region subtag e.g. bas-CM). Required.',
      example: 'fr'
    },
    model_type: {
      type: 'string',
      enum: ['basic', 'medium', 'premium'],
      description: 'Translation model type. Optional, defaults to "basic".',
      example: 'medium'
    },
    message_id: {
      type: 'string',
      description: 'ID of an existing message to retranslate. Either text or message_id must be provided.',
      example: 'msg_123abc'
    },
    conversation_id: {
      type: 'string',
      description: 'ID of the conversation or identifier. Required when message_id is not provided.',
      example: 'conv_456def'
    }
  },
  required: ['target_language']
} as const;

/**
 * OpenAPI schema for non-blocking translation success response
 */
const translationNonBlockingResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: true },
    data: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Status message',
          example: 'Translation request submitted successfully'
        },
        messageId: {
          type: 'string',
          description: 'ID of the message being translated',
          example: 'msg_123abc'
        },
        conversationId: {
          type: 'string',
          description: 'ID of the conversation',
          example: 'conv_456def'
        },
        targetLanguage: {
          type: 'string',
          description: 'Target language code',
          example: 'fr'
        },
        status: {
          type: 'string',
          description: 'Processing status',
          example: 'processing',
          enum: ['processing']
        }
      }
    }
  }
} as const;

type SendRefusal = { readonly error?: string; readonly code?: string; readonly retryAfter?: number };

const FORBIDDEN_SEND_CODES: ReadonlySet<string> = new Set(['WRITE_NOT_PERMITTED', ErrorCode.USER_BLOCKED, GLOBAL_ADULTS_ONLY_CODE]);

/** Les mêmes statuts et les mêmes codes que l'envoi ordinaire (`POST /conversations/:id/messages`). */
function sendRefusalStatus(code: string | undefined): number {
  if (code === ErrorCode.NEWCOMER_SLOW_MODE) return 429;
  if (code === ErrorCode.MESSAGE_SEND_RETRYABLE || code === SERVER_AT_REST_UNAVAILABLE) return 503;
  if (code !== undefined && FORBIDDEN_SEND_CODES.has(code)) return 403;
  return relayRefusalStatus(code) ?? 400;
}

function sendMessageRefusal(reply: FastifyReply, refusal: SendRefusal): void {
  if (refusal.retryAfter !== undefined) reply.header('retry-after', String(refusal.retryAfter));
  return sendError(reply, sendRefusalStatus(refusal.code), refusal.error || 'Invalid message request', {
    code: refusal.code,
    ...(refusal.retryAfter === undefined ? {} : { details: { retryAfter: refusal.retryAfter } })
  });
}

// ===== ROUTE NON-BLOQUANTE =====
export async function translationRoutes(fastify: FastifyInstance, _options: Record<string, unknown>) {
  // Recuperer les services depuis l'instance fastify (comme dans translation.ts)
  const translationService = fastify.translationService;
  const messagingService = fastify.messagingService;

  if (!translationService) {
    throw new Error('MessageTranslationService not provided to translation routes');
  }

  if (!messagingService) {
    throw new Error('MessagingService not provided to translation routes');
  }

  const engagement = lazyTranslationRequestEngagement(() => fastify.prisma);


  // ===== ROUTE PRINCIPALE NON-BLOQUANTE =====
  fastify.post<{ Body: TranslateRequest }>('/translate', {
    preHandler: [(req: FastifyRequest, rep: FastifyReply) => fastify.authenticate(req, rep)],
    schema: {
      description: 'Translate text asynchronously with non-blocking behavior. This endpoint submits a translation request and returns immediately with a "processing" status. The actual translation happens asynchronously in the background — the result is delivered via the real-time Socket.IO pipeline (translation:completed), not by polling. Supports both new message translation and retranslation of existing messages.',
      tags: ['translation'],
      summary: 'Translate text (non-blocking)',
      body: translateRequestSchema,
      response: {
        200: translationNonBlockingResponseSchema,
        400: {
          description: 'Bad request - validation error or missing required fields',
          ...errorResponseSchema
        },
        403: {
          description: 'Writing in this conversation is not permitted',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - message or conversation does not exist',
          ...errorResponseSchema
        },
        409: {
          description: 'Message unreadable by the server, or refused by the encryption regime of the conversation',
          ...errorResponseSchema
        },
        429: {
          description: 'Sending too fast - retry after the delay in the retry-after header',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error - translation service failure',
          ...errorResponseSchema
        },
        503: {
          description: 'Nothing was written - retry later',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{ Body: TranslateRequest }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      const validatedData = TranslateRequestSchema.parse(request.body);


      // ===== CAS 1: RETRADUCTION D'UN MESSAGE EXISTANT =====
      if (validatedData.message_id) {

        // SECURITY (#16557) : la loi de lecture, avant toute lecture de la ligne.
        // Tout compte valide pouvait retraduire un message arbitraire ; un membre
        // pouvait relancer celle d'un message rappelé, ou d'avant son arrivée. Le
        // refus ne dit ni que le message existe, ni qu'il est rappelé.
        const mayTranslate = await readerMayTranslateMessage(fastify.prisma, {
          reader: historyReaderFromAuthContext(authContext),
          messageId: validatedData.message_id,
          now: new Date()
        });
        if (!mayTranslate) {
          logger.warn('[Translation] Retraduction refusée par la loi de lecture', {
            messageId: validatedData.message_id
          });
          return sendNotFound(reply, 'Message not found');
        }

        const existingMessage = await fastify.prisma.message.findUnique({
          where: { id: validatedData.message_id },
          include: { conversation: { select: { encryptionMode: true } } }
        });

        if (!existingMessage) {
          return sendNotFound(reply, 'Message not found');
        }

        // SECURITY (GWX-07, #18906) — la MÊME loi que POST /translate-blocking :
        // le serveur ne retraduit que ce qu'il lit — régime de la conversation ET
        // du message, régime inconnu ⇒ scellé (fail-closed). Une ligne e2ee était
        // jugée « lisible » (son texte est le littéral `[Encrypted]`) et partait
        // vers le traducteur, qui rangeait la « traduction » d'un message scellé.
        const serverReadsMessage = sharedTranslationServerReadsMessage({
          conversationEncryptionMode: existingMessage.conversation?.encryptionMode ?? null,
          messageIsEncrypted: existingMessage.isEncrypted,
          messageEncryptionMode: existingMessage.encryptionMode,
        });
        if (!serverReadsMessage) {
          return sendBadRequest(reply, 'E2EE_NOT_TRANSLATABLE', { message: 'End-to-end encrypted messages cannot be translated by the server' });
        }

        // #11381 — un message `server`/`hybrid` se retraduit depuis son CLAIR, jamais depuis `content: ''`.
        const source = await translationSourceOf(existingMessage, gatewayKeyring(fastify.prisma));
        if (!source.readable) {
          return sendError(reply, 409, SERVER_AT_REST_UNREADABLE_TRANSLATION_MESSAGE, { code: SERVER_AT_REST_UNREADABLE });
        }

        // Preparer les donnees de traduction
        const messageData = {
          id: validatedData.message_id,
          conversationId: existingMessage.conversationId,
          content: source.row.content, // la ligne fait foi, jamais le texte du corps
          originalLanguage: validatedData.source_language || existingMessage.originalLanguage,
          targetLanguage: validatedData.target_language,
          modelType: validatedData.model_type || 'basic'
        };


        // DECLENCHEMENT NON-BLOQUANT - pas d'await !
        translationService.handleNewMessage(messageData).catch((error: any) => {
          logger.error(`[Translation] Async retranslation error: ${error.message}`);
        });

        // La RETRADUCTION est la seule demande de traduction de cette route :
        // le cas 2 est un ENVOI, déjà crédité comme message (#8959).
        creditTranslationRequest({
          engagement,
          requester: authContext,
          conversationId: existingMessage.conversationId,
          onError: (error) => logger.warn('[Translation] tool.translation_request engagement credit failed', { error })
        });

        // REPONSE IMMEDIATE - pas d'attente
        return sendSuccess(reply, {
          message: 'Translation request submitted successfully',
          messageId: validatedData.message_id,
          targetLanguage: validatedData.target_language,
          status: 'processing'
        });
      }

      // ===== CAS 2: NOUVEAU MESSAGE =====
      else {

        if (!validatedData.conversation_id) {
          return sendBadRequest(reply, 'conversation_id is required when message_id is not provided');
        }

        // Resoudre l'ID de conversation reel
        const resolved = await resolveConversationId(fastify.prisma, validatedData.conversation_id);
        if (!resolved) {
          return sendNotFound(reply, `Conversation with identifier '${validatedData.conversation_id}' not found`);
        }
        const resolvedConversationId = resolved;

        // Aucun client livré ne passe plus par ici : ce journal le mesure avant de retirer le chemin.
        logger.warn('[Translation] legacy send through /translate', { client: request.headers['x-meeshy-platform'] ?? 'unknown' });

        // Utiliser le MessagingService pour sauvegarder le message (meme pipeline que WebSocket)
        const messageRequest = {
          conversationId: resolvedConversationId,
          content: validatedData.text,
          originalLanguage: validatedData.source_language || 'auto',
          messageType: 'text',
          isAnonymous: authContext.isAnonymous ?? false,
          anonymousDisplayName: authContext.isAnonymous ? authContext.displayName : undefined
        };

        // Résout le Participant.id du sender AVANT d'appeler handleMessage.
        // MessagingService attend un Participant.id ; lui passer le userId brut
        // ne fonctionnait que via son fallback DEPRECATED (query supplémentaire
        // + log d'erreur à chaque requête de traduction non-bloquante).
        const senderParticipantId = authContext.isAnonymous
          ? authContext.participantId
          : (await fastify.prisma.participant.findFirst({
              where: { userId: authContext.userId, conversationId: resolvedConversationId, isActive: true },
              select: { id: true }
            }))?.id;

        if (!senderParticipantId) {
          return sendForbidden(reply, 'Not allowed to write in this conversation', { code: 'WRITE_NOT_PERMITTED' });
        }

        // La règle des autres portes d'envoi, qui la tiennent avant `handleMessage` ; un invité n'a pas de blocage.
        const { userId: writerId } = authContext;
        if (!authContext.isAnonymous && (!writerId || await isDirectMessageBlocked(fastify.prisma, resolvedConversationId, writerId))) {
          return sendForbidden(reply, ErrorMessages[ErrorCode.USER_BLOCKED].en, { code: ErrorCode.USER_BLOCKED });
        }

        // Répondre avant d'avoir écrit dirait « envoyé » d'un message refusé ou perdu.
        const result = await messagingService.handleMessage(messageRequest, senderParticipantId);
        if (!result.success) return sendMessageRefusal(reply, result);

        const written = result.data;
        if (written && !(written as { isDuplicate?: boolean }).isDuplicate) {
          fastify.socketIOHandler?.broadcastMessage(written, resolvedConversationId).catch((error: unknown) => {
            logger.error('[Translation] Message written but not broadcast', error);
          });
        }

        return sendSuccess(reply, {
          message: 'New message submitted for processing',
          conversationId: validatedData.conversation_id,
          targetLanguage: validatedData.target_language,
          status: 'processing'
        });
      }

    } catch (error) {
      logError(logger, '[Translation] Request validation error:', error);

      if (error instanceof z.ZodError) {
        return sendError(reply, 400, 'Invalid request data', { message: 'VALIDATION_ERROR' });
      }

      return sendInternalError(reply, 'Error processing translation request');
    }
  });

}
