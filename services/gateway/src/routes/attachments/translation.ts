/**
 * Translation routes for attachments
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AttachmentTranslateService } from '../../services/AttachmentTranslateService';
import { ConsentValidationService } from '../../services/ConsentValidationService';
import { attachmentTranslateSelect } from '../../services/attachments/attachmentIncludes';
import { resolveAttachmentReadVerdict, denyAttachmentRead } from '../../services/attachments/attachmentReadVerdict';
import { serverReadsAttachmentCarrier } from '../../services/attachments/attachmentCarrierServerReadable';
import { attachmentSideContentIsProducible } from '../../services/attachments/attachmentSideContentAdmission';
import { pieceReaderOf, sideContentProducibleForReader } from '../../services/attachments/protectedPieceOpening';
import { messageAttachmentSchema, errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import type { AttachmentParams, TranslateBody, TranscribeBody } from './types';
import { voiceTranslatedAudioSchema } from '../voice/types';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendSuccess, sendError, sendUnauthorized, sendForbidden, sendNotFound, sendBadRequest, sendInternalError } from '../../utils/response.js';
import {
  creditAcceptedTranslationRequest,
  lazyTranslationRequestEngagement
} from '../../services/messaging/translationRequestCredit';

const logger = enhancedLogger.child({ module: 'AttachmentTranslationRoutes' });

/**
 * Whether the transcribe endpoint should short-circuit and return the
 * already-persisted transcription. `force: true` always re-runs a fresh
 * `transcription_only` ZMQ request (cache-free path).
 */
export function shouldReturnExistingTranscription(
  input: { hasTranscription: boolean; force: boolean }
): boolean {
  return input.hasTranscription && !input.force;
}

export async function registerTranslationRoutes(
  fastify: FastifyInstance,
  authRequired: any,
  prisma: PrismaClient,
  translateService: AttachmentTranslateService | null
) {
  // #8959 — une traduction ou une transcription acceptée rapporte
  // `tool.translation_request` ; le crochet ne voit que les réponses 2xx.
  const creditAccepted = creditAcceptedTranslationRequest({
    engagement: lazyTranslationRequestEngagement(() => prisma),
    requesterOf: (request) => (request as UnifiedAuthRequest).authContext,
    onError: (error) => logger.warn('tool.translation_request engagement credit failed', { error })
  });

  /**
   * POST /attachments/:attachmentId/translate
   * Translate an attachment based on its type
   */
  fastify.post(
    '/attachments/:attachmentId/translate',
    {
      onRequest: [authRequired],
      onResponse: creditAccepted,
      schema: {
        description: 'Translate an attachment to one or more target languages. Currently supports audio files with speech-to-text, translation, and text-to-speech (with optional voice cloning). Image, video, and document translation are planned but not yet implemented. Translation can be async with webhook notification.',
        tags: ['attachments', 'translation'],
        summary: 'Translate attachment',
        params: {
          type: 'object',
          required: ['attachmentId'],
          properties: {
            attachmentId: {
              type: 'string',
              description: 'Unique attachment identifier'
            }
          }
        },
        body: {
          type: 'object',
          required: ['targetLanguages'],
          properties: {
            targetLanguages: {
              type: 'array',
              items: { type: 'string' },
              minItems: 1,
              description: 'Array of target language codes (ISO 639-1: en, fr, es, etc.)',
              example: ['en', 'es', 'fr']
            },
            sourceLanguage: {
              type: 'string',
              description: 'Source language code (auto-detected if not provided)',
              example: 'fr'
            },
            generateVoiceClone: {
              type: 'boolean',
              description: 'Whether to clone the original voice in translated audio',
              default: false
            },
            async: {
              type: 'boolean',
              description: 'Whether to process translation asynchronously',
              default: false
            },
            webhookUrl: {
              type: 'string',
              format: 'uri',
              description: 'Webhook URL for async translation completion notification'
            },
            priority: {
              type: 'number',
              minimum: 1,
              maximum: 10,
              description: 'Translation priority (1=lowest, 10=highest)',
              default: 5
            }
          }
        },
        response: {
          200: {
            description: 'Translation completed or queued successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  status: { type: 'string', description: 'Translation status', example: 'completed' },
                  jobId: { type: 'string', description: 'Job ID for async translations' },
                  translations: {
                    type: 'array',
                    description: 'Translated attachment results (for sync translations)',
                    items: messageAttachmentSchema
                  }
                }
              }
            }
          },
          400: {
            description: 'Bad request - invalid parameters',
            ...errorResponseSchema
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          403: {
            description: 'Access denied, consent missing, end-to-end encrypted attachment (E2EE_NOT_TRANSLATABLE), or protected attachment not opened yet by the caller (PROTECTED_NOT_TRANSLATABLE)',
            ...errorResponseSchema
          },
          404: {
            description: 'Attachment not found',
            ...errorResponseSchema
          },
          413: {
            description: 'Audio too large to be translated (AUDIO_TOO_LARGE)',
            ...errorResponseSchema
          },
          501: {
            description: 'Not implemented - attachment type not supported for translation',
            ...errorResponseSchema
          },
          503: {
            description: 'Service unavailable - translation service not initialized',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      }
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        if (!translateService) {
          return sendError(reply, 503, 'SERVICE_UNAVAILABLE', { message: 'Translation service not available' });
        }

        const authContext = (request as UnifiedAuthRequest).authContext;
        if (!authContext?.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { attachmentId } = request.params as AttachmentParams;
        const body = request.body as TranslateBody;
        const userId = authContext.userId;

        // #4166, critère 4 — un seul aller-retour pour toute la requête :
        // `attachmentTranslateSelect` porte à la fois `mimeType` (le gate de
        // consentement ci-dessous) et tout ce que `translateService.translate`
        // lit sur la ligne. La ligne chargée ici est PASSÉE à `translate`
        // (dernier argument) au lieu de le laisser la relire.
        const attachment = await prisma.messageAttachment.findUnique({
          where: { id: attachmentId },
          select: attachmentTranslateSelect
        });

        if (!attachment) {
          return sendNotFound(reply, 'ATTACHMENT_NOT_FOUND', { message: 'Attachment not found' });
        }

        const verdict = await resolveAttachmentReadVerdict(request, attachment, prisma);
        if (verdict !== 'allow') {
          return denyAttachmentRead(reply, verdict, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
        }

        const mimeType = attachment.mimeType || '';

        // #10726 — un vocal que la passerelle ne lit pas (bout en bout) se
        // traduit sur l'appareil, jamais ici. Après le verdict d'accès, pour
        // qu'un étranger n'apprenne rien du mode de chiffrement.
        if (!(await serverReadsAttachmentCarrier(prisma, attachment.messageId))) {
          return sendForbidden(reply, 'E2EE_NOT_TRANSLATABLE', { code: 'E2EE_NOT_TRANSLATABLE', message: 'End-to-end encrypted attachments cannot be translated by the server' });
        }

        // Vérifier les consentements de l'utilisateur pour la traduction
        const consentService = new ConsentValidationService(prisma);
        const consentStatus = await consentService.getConsentStatus(userId);

        // Pour les fichiers audio, vérifier les consentements spécifiques
        if (mimeType.startsWith('audio/')) {
          if (!consentStatus.canTranscribeAudio) {
            return sendForbidden(reply, 'AUDIO_TRANSCRIPTION_NOT_ENABLED', { message: 'You must enable audio transcription consent to translate audio' });
          }

          if (!consentStatus.canTranslateAudio) {
            return sendForbidden(reply, 'AUDIO_TRANSLATION_NOT_ENABLED', { message: 'You must enable audio translation consent to translate audio' });
          }
          // Le clonage suit l'accord de l'AUTEUR, lu par `AttachmentTranslateService`, pas celui de qui demande (#26323).
        }

        // #21818 — traduire une pièce la transcrit et range son texte : la règle de `transcribe`, ci-dessous.
        if (!(await sideContentProducibleForReader(prisma, { attachmentId, reader: pieceReaderOf(authContext) }))) {
          return sendForbidden(reply, 'PROTECTED_NOT_TRANSLATABLE', { code: 'PROTECTED_NOT_TRANSLATABLE', message: 'Protected attachments cannot be translated before they are opened' });
        }

        // Une tâche asynchrone garde chez le traducteur le vocal et son texte : une pièce protégée se traduit dans la réponse.
        const mayOutliveTheRequest = await attachmentSideContentIsProducible(prisma, attachmentId);

        const result = await translateService.translate(userId, attachmentId, {
          targetLanguages: body.targetLanguages,
          sourceLanguage: body.sourceLanguage,
          generateVoiceClone: body.generateVoiceClone,
          async: mayOutliveTheRequest ? body.async : false,
          webhookUrl: body.webhookUrl,
          priority: body.priority
        }, attachment);

        if (!result.success) {
          const statusCode = result.errorCode === 'ATTACHMENT_NOT_FOUND' ? 404 :
                            result.errorCode === 'ACCESS_DENIED' ? 403 :
                            result.errorCode === 'NOT_IMPLEMENTED' ? 501 :
                            result.errorCode === 'AUDIO_TOO_LARGE' ? 413 :
                            400;
          return reply.status(statusCode).send({
            success: false,
            error: result.errorCode,
            message: result.error
          });
        }

        return sendSuccess(reply, result.data);
      } catch (error: any) {
        logger.error('Error translating attachment', error as Error);
        return sendInternalError(reply, 'TRANSLATION_FAILED', { message: 'Error translating attachment' });
      }
    }
  );

  /**
   * POST /attachments/:attachmentId/transcribe
   * Transcribe an audio attachment to text only (no translation, no TTS)
   */
  fastify.post(
    '/attachments/:attachmentId/transcribe',
    {
      onRequest: [authRequired],
      onResponse: creditAccepted,
      schema: {
        description: 'Transcribe an audio attachment to text only, without translation or voice synthesis. Uses Whisper for accurate speech-to-text. Returns the attachment enriched with transcription data including text, detected language, confidence score, and word-level timestamps.',
        tags: ['attachments', 'transcription'],
        summary: 'Transcribe audio attachment',
        params: {
          type: 'object',
          required: ['attachmentId'],
          properties: {
            attachmentId: {
              type: 'string',
              description: 'Unique attachment identifier'
            }
          }
        },
        body: {
          type: 'object',
          properties: {
            force: {
              type: 'boolean',
              description: 'Re-run a fresh transcription even if one already exists',
              default: false
            }
          }
        },
        response: {
          200: {
            description: 'Transcription completed or processing started',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  taskId: { type: 'string', nullable: true, description: 'Task ID for tracking (null if already completed)' },
                  status: { type: 'string', description: 'Processing status', enum: ['completed', 'processing'] },
                  attachment: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      messageId: { type: 'string' },
                      fileName: { type: 'string' },
                      fileUrl: { type: 'string' },
                      duration: { type: 'number', nullable: true },
                      mimeType: { type: 'string' }
                    }
                  },
                  transcription: {
                    type: 'object',
                    nullable: true,
                    description: 'Transcription data (null if still processing)',
                    properties: {
                      id: { type: 'string' },
                      text: { type: 'string' },
                      language: { type: 'string' },
                      confidence: { type: 'number' },
                      source: { type: 'string' },
                      segments: { type: 'array' },
                      durationMs: { type: 'number' }
                    }
                  },
                  translatedAudios: {
                    type: 'array',
                    description: 'Translated audio versions (if any)',
                    items: voiceTranslatedAudioSchema
                  }
                }
              }
            }
          },
          400: {
            description: 'Bad request - not an audio attachment',
            ...errorResponseSchema
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          403: {
            description: 'Feature not enabled, access denied to this attachment (caller is not a member of its conversation), or protected attachment not opened yet by the caller (PROTECTED_NOT_TRANSCRIBABLE)',
            ...errorResponseSchema
          },
          404: {
            description: 'Attachment not found (or its carrier message is gone — recalled, expired, or view-once burned)',
            ...errorResponseSchema
          },
          503: {
            description: 'Service unavailable - transcription service not initialized',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      }
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const translationService = fastify.translationService;
        if (!translationService) {
          return sendError(reply, 503, 'SERVICE_UNAVAILABLE', { message: 'Translation service not available' });
        }

        const authContext = (request as UnifiedAuthRequest).authContext;
        if (!authContext?.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { attachmentId } = request.params as AttachmentParams;
        const transcribeBody = (request.body ?? {}) as TranscribeBody;
        const force = transcribeBody.force === true;
        const userId = authContext.userId;

        const attachment = await prisma.messageAttachment.findUnique({
          where: { id: attachmentId },
          select: { id: true, messageId: true, mimeType: true, uploadedBy: true }
        });

        if (!attachment) {
          return sendNotFound(reply, 'ATTACHMENT_NOT_FOUND', { message: 'Attachment not found' });
        }

        // #5152 — cette route déclenchait une transcription Whisper (coût de
        // calcul) sur une pièce jointe de n'importe quelle conversation, sans
        // vérifier l'appartenance : `uploadedBy` était chargé et jamais lu.
        // Même verdict que le détail (#4923) et les octets, source unique.
        const verdict = await resolveAttachmentReadVerdict(request, attachment, prisma);
        if (verdict !== 'allow') {
          return denyAttachmentRead(reply, verdict, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
        }

        if (!attachment.mimeType?.startsWith('audio/')) {
          return sendBadRequest(reply, 'INVALID_ATTACHMENT_TYPE', { message: 'Only audio attachments can be transcribed' });
        }

        // #10726 — Whisper ne tourne que sur un vocal que la passerelle lit :
        // dans une conversation chiffrée de bout en bout, la transcription se
        // fait sur l'appareil. Après le verdict d'accès, pour qu'un étranger
        // n'apprenne rien du mode de chiffrement.
        if (!(await serverReadsAttachmentCarrier(prisma, attachment.messageId))) {
          return sendForbidden(reply, 'E2EE_NOT_TRANSCRIBABLE', { code: 'E2EE_NOT_TRANSCRIBABLE', message: 'End-to-end encrypted attachments cannot be transcribed by the server' });
        }

        // Vérifier les consentements de l'utilisateur pour la transcription audio
        const consentService = new ConsentValidationService(prisma);
        const consentStatus = await consentService.getConsentStatus(userId);

        if (!consentStatus.canTranscribeAudio) {
          return sendForbidden(reply, 'AUDIO_TRANSCRIPTION_NOT_ENABLED', { message: 'You must enable audio transcription consent to use this feature' });
        }

        // #20017 — une pièce protégée ne SERT pas son contenu latéral, et n'en
        // fait pas PRODUIRE. Ce gate couvre les DEUX sorties de ce handler d'un
        // seul geste : la branche qui rend une transcription DÉJÀ écrite, et
        // l'appel qui en fabrique une.
        //
        // Il est ici, après le verdict d'accès et le gate E2EE, pour la même
        // raison que celui-ci : un étranger n'apprend rien de l'état du média.
        //
        // Et il est en ADMISSION, pas en compensation : garder la transcription
        // au service empêche de la LIRE, cela ne défait pas qu'elle a été
        // ÉCRITE en clair dans une colonne que les sauvegardes emportent
        // (cycle 127 — « que reste-t-il de fait que ce nettoyage ne défait
        // pas ? »).
        //
        // #21818 — protégée, elle s'ouvre d'abord : ce lecteur l'a-t-il fait ?
        if (!(await sideContentProducibleForReader(prisma, { attachmentId, reader: pieceReaderOf(authContext) }))) {
          return sendForbidden(reply, 'PROTECTED_NOT_TRANSCRIBABLE', { code: 'PROTECTED_NOT_TRANSCRIBABLE', message: 'Protected attachments cannot be transcribed before they are opened' });
        }

        const existingData = await translationService.getAttachmentWithTranscription(attachmentId);

        if (!existingData) {
          return sendNotFound(reply, 'ATTACHMENT_NOT_FOUND', { message: 'Attachment not found' });
        }

        if (shouldReturnExistingTranscription({
          hasTranscription: !!existingData.transcription,
          force
        })) {
          return sendSuccess(reply, {
            taskId: null,
            status: 'completed',
            attachment: existingData.attachment,
            transcription: existingData.transcription,
            translatedAudios: existingData.translatedAudios
          });
        }

        const result = await translationService.transcribeAttachment(attachmentId);

        if (!result) {
          return sendInternalError(reply, 'TRANSCRIPTION_FAILED', { message: 'Failed to start transcription' });
        }

        return sendSuccess(reply, {
          taskId: result.taskId,
          status: 'processing',
          attachment: result.attachment,
          transcription: null,
          translatedAudios: []
        });
      } catch (error: any) {
        logger.error('Error transcribing attachment', error as Error);
        return sendInternalError(reply, 'TRANSCRIPTION_FAILED', { message: 'Error transcribing attachment' });
      }
    }
  );
}
