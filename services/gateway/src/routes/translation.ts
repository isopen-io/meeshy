import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError, logWarn } from '../utils/logger';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendSuccess, sendError, sendNotFound, sendBadRequest } from '../utils/response.js';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { creditTranslationRequest, lazyTranslationRequestEngagement } from '../services/messaging/translationRequestCredit';
import { gatewayKeyring, SERVER_AT_REST_UNREADABLE_TRANSLATION_MESSAGE, translationSourceOf } from '../services/messaging/atRestTranslationSource';
import { SERVER_AT_REST_UNREADABLE } from '../services/messaging/serverAtRest';
import { resolveServerTargetLanguages } from '../services/message-translation/serverTargetLanguages';
import { historyReaderFromAuthContext } from '../services/historyFloor';
import { readerMayTranslateMessage } from '../services/messaging/translationReadGate';

// Schémas de validation
const TranslateRequestSchema = z.object({
  text: z.string().min(1).max(1000).optional(), // Optional si message_id est fourni
  // Borne alignée sur la SSOT `CommonSchemas.language` (`packages/shared/utils/validation.ts`,
  // `.max(6)`) : un code ISO 639-3 régionalisé (`bas-CM`, `ewo-CM`) fait 6 caractères.
  // Le `.max(5)` local rejouait la régression que la SSOT documente avoir corrigée.
  source_language: z.string().min(2).max(6).optional(),
  target_language: z.string().min(2).max(6),
  model_type: z.enum(['basic', 'medium', 'premium']).optional(), // Optional car on peut le prédire automatiquement
  message_id: z.string().optional(), // ID du message pour retraduction ; la ligne fait foi, `text` est alors ignoré
  conversation_id: z.string().optional() // Accepté pour compatibilité, ignoré : un texte traduit n'est jamais écrit
}).refine((data) => {
  // Soit text est fourni, soit message_id est fourni
  return (data.text !== undefined && data.text.length > 0) || (data.message_id !== undefined);
}, {
  message: "Either 'text' or 'message_id' must be provided"
});

interface TranslateRequest {
  text?: string;
  sourceLanguage?: string;
  targetLanguage: string;
  modelType?: 'basic' | 'medium' | 'premium';
  messageId?: string;
  conversationId?: string;
}

// Fonction pour prédire le type de modèle selon la taille du texte
function getPredictedModelType(textLength: number): 'basic' | 'medium' | 'premium' {
  if (textLength < 20) return 'basic';
  if (textLength <= 100) return 'medium';
  return 'premium';
}

// =============================================================================
// OpenAPI Schemas
// =============================================================================

/**
 * OpenAPI schema for translation request body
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
      description: 'Translation model type. If set to "basic", the system will automatically predict the best model based on text length. Optional.',
      example: 'medium'
    },
    message_id: {
      type: 'string',
      description: 'ID of an existing message to retranslate. Either text or message_id must be provided.',
      example: 'msg_123abc'
    },
    conversation_id: {
      type: 'string',
      description: 'Accepted for compatibility and ignored. A text translated without message_id is never persisted as a message: sending goes through the message endpoints.',
      example: 'conv_456def'
    }
  },
  required: ['target_language']
} as const;

/**
 * OpenAPI schema for successful translation response
 */
const translationSuccessResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: true },
    data: {
      type: 'object',
      properties: {
        message_id: {
          type: 'string',
          description: 'ID of the translated message',
          example: 'msg_123abc'
        },
        translated_text: {
          type: 'string',
          description: 'The translated text',
          example: 'Bonjour, comment allez-vous?'
        },
        original_text: {
          type: 'string',
          description: 'The original text before translation',
          example: 'Hello, how are you?'
        },
        source_language: {
          type: 'string',
          description: 'Detected or provided source language code',
          example: 'en'
        },
        target_language: {
          type: 'string',
          description: 'Target language code',
          example: 'fr'
        },
        model_used: {
          type: 'string',
          description: 'Translation model that was used',
          example: 'medium',
          enum: ['basic', 'medium', 'premium', 'fallback', 'none']
        },
        confidence: {
          type: 'number',
          minimum: 0,
          maximum: 1,
          description: 'Translation confidence score (0-1)',
          example: 0.95
        },
        processing_time: {
          type: 'number',
          description: 'Processing time in seconds',
          example: 0.234
        },
        from_cache: {
          type: 'boolean',
          description: 'Whether the translation was retrieved from cache',
          example: false
        },
        cache_key: {
          type: 'string',
          description: 'Cache key used for this translation (optional)',
          example: 'trans_en_fr_abc123'
        },
        timestamp: {
          type: 'string',
          format: 'date-time',
          description: 'ISO 8601 timestamp of the response',
          example: '2024-01-15T10:30:00.000Z'
        }
      }
    }
  }
} as const;

/**
 * OpenAPI schema for language list response
 */
const languagesResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: true },
    data: {
      type: 'object',
      properties: {
        languages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'en' },
              name: { type: 'string', example: 'English' },
              flag: { type: 'string', example: 'US' }
            }
          }
        }
      }
    }
  }
} as const;

export async function translationRoutes(fastify: FastifyInstance) {
  // Récupérer le service de traduction depuis les options
  const translationService = fastify.translationService;

  if (!translationService) {
    throw new Error('MessageTranslationService not provided to translation routes');
  }

  const engagement = lazyTranslationRequestEngagement(() => fastify.prisma);

  // Route principale de traduction
  fastify.post<{ Body: TranslateRequest }>('/translate-blocking', {
    // SECURITY: authentification obligatoire.
    // Sans ce `preHandler`, `request.user` restait `undefined` pour tout
    // appelant anonyme, et la vérification d'appartenance à la conversation
    // (plus bas) — écrite comme `if (userId) { ... }` — était purement et
    // simplement SAUTÉE : n'importe qui connaissant un `message_id` obtenait
    // le contenu traduit d'une conversation à laquelle il n'appartenait pas
    // (CWE-862, IDOR). Aligné sur le chemin socket équivalent qui authentifie
    // systématiquement avant de servir une traduction
    // (socketio/MeeshySocketIOManager.ts:_handleTranslationRequest).
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    schema: {
      description: 'Translate text synchronously with blocking behavior. This endpoint waits for the translation to complete before responding. Translates either an existing message (message_id) or a free text; a free text is translated and returned, never persisted as a message. For E2E encrypted messages, translation is not supported as the server cannot decrypt the content.',
      tags: ['translation'],
      summary: 'Translate text (blocking)',
      body: translateRequestSchema,
      response: {
        200: translationSuccessResponseSchema,
        400: {
          description: 'Bad request - validation error or E2EE message',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - invalid or missing authentication',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - the message does not exist or the caller cannot read it',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error - translation service failure',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{ Body: TranslateRequest }>, reply: FastifyReply) => {
    try {
      const validatedData = TranslateRequestSchema.parse(request.body);


      const startTime = Date.now();

      let result: any;
      let messageId: string | undefined;
      let conversationId: string | undefined;

      // Gérer les deux cas : nouveau message vs retraduction
      if (validatedData.message_id) {
        // Cas 1: Retraduction d'un message existant

        // SECURITY (#16557) : la loi de lecture passe AVANT toute lecture de la
        // ligne, et rien de ce qui suit ne se dit à qui ne lit pas ce message —
        // ni qu'il existe, ni qu'il est rappelé, ni son régime de chiffrement.
        // Un seul refus pour tous, comme la route des traductions partagées.
        const readerMayTranslate = () => readerMayTranslateMessage(fastify.prisma, {
          reader: historyReaderFromAuthContext((request as UnifiedAuthRequest).authContext),
          messageId: validatedData.message_id,
          now: new Date()
        });
        if (!(await readerMayTranslate())) {
          return sendNotFound(reply, 'Message not found');
        }

        const existingMessage = await fastify.prisma.message.findUnique({
          where: { id: validatedData.message_id },
          include: { conversation: { select: { encryptionMode: true } } }
        });

        if (!existingMessage) {
          return sendNotFound(reply, 'Message not found');
        }

        // SECURITY: le serveur ne traduit que ce qu'il lit — régime de la
        // conversation ET du message, régime inconnu ⇒ chiffré (fail-closed).
        const serverReadsMessage = sharedTranslationServerReadsMessage({
          conversationEncryptionMode: existingMessage.conversation.encryptionMode,
          messageIsEncrypted: existingMessage.isEncrypted,
          messageEncryptionMode: existingMessage.encryptionMode,
        });
        if (!serverReadsMessage) {
          return sendBadRequest(reply, 'E2EE_NOT_TRANSLATABLE', { message: 'End-to-end encrypted messages cannot be translated by the server' });
        }

        conversationId = existingMessage.conversationId;

        // #11381 — un message `server`/`hybrid` se traduit depuis son CLAIR, jamais depuis `content: ''`.
        const source = await translationSourceOf(existingMessage, gatewayKeyring(fastify.prisma));
        if (!source.readable) {
          return sendError(reply, 409, SERVER_AT_REST_UNREADABLE_TRANSLATION_MESSAGE, { code: SERVER_AT_REST_UNREADABLE });
        }

        // La ligne fait foi, jamais le texte qu'un appelant affirme être le sien.
        const messageText = source.row.content;
        const messageSourceLanguage = validatedData.source_language || existingMessage.originalLanguage;

        // Rien à demander au translator : la source égale la cible, ou la paire
        // n'a pas de code NLLB-200 (#3659). Le lecteur reçoit l'ORIGINAL, dans
        // sa langue (règle 1 du Prisme) — jamais « [BYV] <texte> » après dix
        // secondes d'attente d'une traduction que personne n'a demandée.
        if (resolveServerTargetLanguages(messageSourceLanguage, [validatedData.target_language]).length === 0) {
          return sendSuccess(reply, {
            message_id: validatedData.message_id,
            translated_text: messageText,
            source_language: messageSourceLanguage || 'auto',
            target_language: messageSourceLanguage || 'auto',
            confidence: 1.0,
            processing_time: 0,
            model: 'none', // Pas de traduction nécessaire
            timestamp: new Date().toISOString()
          });
        }

        // Déterminer le type de modèle pour le texte récupéré
        const finalModelType = validatedData.model_type === 'basic'
          ? getPredictedModelType(messageText.length)
          : (validatedData.model_type || 'basic');

        // Créer les données du message pour retraduction
        const messageData: any = {
          id: validatedData.message_id,
          conversationId: existingMessage.conversationId,
          content: messageText,
          originalLanguage: messageSourceLanguage,
          targetLanguage: validatedData.target_language,
          modelType: finalModelType
        };

        // Appeler handleNewMessage qui gère la retraduction
        const handleResult = await translationService.handleNewMessage(messageData);
        messageId = handleResult.messageId;

        // Attendre la vraie traduction avec un timeout plus long
        let translationResult = null;
        const maxWaitTime = 10000; // 10 secondes
        const checkInterval = 500; // Vérifier toutes les 500ms
        let waitedTime = 0;

        while (!translationResult && waitedTime < maxWaitTime) {
          await new Promise(resolve => setTimeout(resolve, checkInterval));
          waitedTime += checkInterval;

          translationResult = await translationService.getTranslation(messageId, validatedData.target_language);
        }

        // #16557 — l'attente dure jusqu'à dix secondes : un rappel survenu entre-temps
        // ne laisse sortir ni la traduction, ni le repli, qui porte le clair.
        if (!(await readerMayTranslate())) {
          return sendNotFound(reply, 'Message not found');
        }

        if (!translationResult) {
          // Fallback seulement si la traduction n'est pas disponible après le timeout
          result = {
            translatedText: `[${validatedData.target_language.toUpperCase()}] ${messageText}`,
            sourceLanguage: messageSourceLanguage,
            targetLanguage: validatedData.target_language,
            confidenceScore: 0.1,
            processingTime: 0.001,
            modelType: 'fallback'
          };
        } else {
          result = translationResult;
        }

      } else {
        // Cas 2: un TEXTE à traduire, qui n'est PAS un envoi. Cette branche
        // écrivait un message (`handleNewMessage` → `_saveMessageToDatabase`)
        // hors de `MessagingService.handleMessage`, donc sans aucune de ses
        // gardes : ni appartenance (`senderParticipant?.id || senderId`), ni
        // clôture, ni rang, ni mode lent — un compte neuf écrivait dans Meeshy
        // Global sans limite (#7740). Envoyer passe par les trois transports
        // qui convergent sur `handleMessage` ; ici, on traduit et on rend.
        const finalModelType = validatedData.model_type === 'basic'
          ? getPredictedModelType(validatedData.text.length)
          : (validatedData.model_type || 'basic');

        messageId = undefined;
        result = await translationService.translateTextDirectly(
          validatedData.text,
          validatedData.source_language || 'auto',
          validatedData.target_language,
          finalModelType
        );
      }

      const processingTime = (Date.now() - startTime) / 1000;

      creditTranslationRequest({
        engagement,
        requester: (request as UnifiedAuthRequest).authContext,
        conversationId,
        onError: (error) => logWarn(request.log, 'tool.translation_request engagement credit failed', error)
      });

      return sendSuccess(reply, {
        message_id: messageId,
        translated_text: result.translatedText,
        original_text: validatedData.text,
        source_language: result.sourceLanguage,
        target_language: result.targetLanguage,
        confidence: result.confidenceScore,
        processing_time: processingTime,
        model: result.modelType || 'basic',
        timestamp: new Date().toISOString()
      });

    } catch (error: unknown) {
      logError(request.log, 'Translation error:', error);

      // Une SAISIE à corriger rend sa phrase — elle est écrite pour l'appelant.
      // Tout le reste est une exception INTERNE : son texte reste au journal.
      if (error instanceof z.ZodError) {
        return reply.status(400).send({
          success: false,
          error: 'VALIDATION_ERROR',
          message: error.message
        });
      }

      return reply.status(500).send({
        success: false,
        error: 'TRANSLATION_ERROR',
        message: 'Translation failed'
      });
    }
  });

  // Route pour obtenir les langues supportées
  fastify.get('/languages', {
    schema: {
      description: 'Get the list of supported languages for translation. Returns language codes, display names, and associated flag codes.',
      tags: ['translation'],
      summary: 'Get supported languages',
      response: {
        200: languagesResponseSchema,
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    return sendSuccess(reply, {
      languages: [
        { code: 'fr', name: 'Francais', flag: 'FR' },
        { code: 'en', name: 'English', flag: 'US' },
        { code: 'es', name: 'Espanol', flag: 'ES' },
        { code: 'de', name: 'Deutsch', flag: 'DE' },
        { code: 'pt', name: 'Portugues', flag: 'PT' },
        { code: 'zh', name: 'Chinese', flag: 'CN' },
        { code: 'ja', name: 'Japanese', flag: 'JP' },
        { code: 'ar', name: 'Arabic', flag: 'SA' }
      ]
    });
  });

  // Route de test pour le service de traduction
  fastify.get('/test', {
    // SECURITY: authentification obligatoire.
    // Cette route déclenche un VRAI job sur le pipeline de traduction (ZMQ) —
    // ce n'est pas un simple ping. Ouverte sans authentification, elle offrait
    // à n'importe quel appelant anonyme un vecteur gratuit et illimité de
    // sollicitation du pipeline ML (abus de ressources / coût). Aucune sonde
    // d'infra du dépôt ne cible cette route pour ses healthchecks (elles
    // ciblent `/health`), donc exiger l'authentification ne casse aucun
    // appelant légitime connu.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    schema: {
      description: 'Test the translation service by translating a sample text ("Hello world" from English to French). This endpoint is useful for health checks and verifying that the translation service is operational. Returns the translation result with metadata.',
      tags: ['translation'],
      summary: 'Test translation service',
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Translation service is working' },
                message_id: { type: 'string', example: 'msg_test123' },
                test_result: {
                  type: 'object',
                  properties: {
                    translated_text: { type: 'string', example: 'Bonjour le monde' },
                    source_language: { type: 'string', example: 'en' },
                    target_language: { type: 'string', example: 'fr' },
                    model: { type: 'string', example: 'basic' },
                    confidence: { type: 'number', example: 0.95 }
                  }
                }
              }
            }
          }
        },
        401: {
          description: 'Unauthorized - invalid or missing authentication',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error - test failed',
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', example: 'TEST_FAILED' },
            message: { type: 'string', example: 'Translation service test failed' },
          }
        }
      }
    }
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      // Test avec un nouveau message (comportement WebSocket)
      const messageData: any = {
        conversationId: 'test-conversation',
        content: 'Hello world',
        originalLanguage: 'en'
      };

      const handleResult = await translationService.handleNewMessage(messageData);

      // Attendre un peu pour que la traduction soit traitée
      await new Promise(resolve => setTimeout(resolve, 2000));

      // Récupérer le résultat de traduction
      const testResult = await translationService.getTranslation(handleResult.messageId, 'fr');

      if (!testResult) {
        return sendError(reply, 500, 'TEST_FAILED', { message: `Translation service test failed - no result available (messageId: ${handleResult.messageId})` });
      }

      return sendSuccess(reply, {
        message: 'Translation service is working',
        message_id: handleResult.messageId,
        test_result: {
          translated_text: testResult.translatedText,
          source_language: testResult.sourceLanguage,
          target_language: testResult.targetLanguage,
          model: testResult.modelType,
          confidence: testResult.confidenceScore
        }
      });

    } catch (error: unknown) {
      // Ce `catch` n'a JAMAIS journalisé : il servait le texte de l'exception,
      // et c'était sa seule trace. #24770 la retire de la charge, donc la ligne
      // de journal n'est pas un ornement — c'est ce qui empêche le lot
      // d'échanger une fuite contre une exception invisible.
      logError(_request.log, '[Translation] Service test error', error);
      return sendError(reply, 500, 'TEST_FAILED', { message: 'Translation service test failed' });
    }
  });
}
