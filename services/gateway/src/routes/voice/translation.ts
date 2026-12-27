/**
 * Voice Translation Routes - Translation and transcription endpoints
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AudioTranslateService, AudioTranslateError } from '../../services/AudioTranslateService';
import { MessageTranslationService } from '../../services/message-translation/MessageTranslationService';
import { resolveAttachmentReadVerdict } from '../../services/attachments/attachmentReadVerdict';
import { sideContentProducibleForReader } from '../../services/attachments/protectedPieceOpening';
import { ConsentValidationService } from '../../services/ConsentValidationService';
import { serverReadsAttachmentCarrier } from '../../services/attachments/attachmentCarrierServerReadable';
import { gatedVoiceClone, reusableVoiceTracks } from '../../services/voice-cloning-gate';
import { diffTranslationTargets } from '../../utils/translation-targets';
import { logger } from '../../utils/logger';
import { sendSuccess, sendError, sendForbidden, sendInternalError, sendNotFound, sendUnauthorized, sendBadRequest } from '../../utils/response';
import { toServedJob, toCancelOutcome, isTranslatorNotFound } from './servedJob';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import {
  creditAcceptedTranslationRequest,
  lazyTranslationRequestEngagement
} from '../../services/messaging/translationRequestCredit';
import {
  voiceTranslationResultSchema,
  voiceTranslatedAudioSchema,
  translationJobSchema,
  voiceAttachmentSchema,
  voiceTranscriptionSchema,
  errorResponseSchema,
  getUserId
} from './types';

const SERVER_UNREADABLE = {
  translate: { code: 'E2EE_NOT_TRANSLATABLE', message: 'End-to-end encrypted attachments cannot be translated by the server' },
  transcribe: { code: 'E2EE_NOT_TRANSCRIBABLE', message: 'End-to-end encrypted attachments cannot be transcribed by the server' },
} as const;

/**
 * #3624 — les trois routes `attachmentId` de ce fichier chargeaient et
 * traduisaient/transcrivaient une pièce jointe PAR ID sans jamais vérifier
 * que l'appelant appartient à sa conversation : lecture de transcriptions
 * d'autrui, écriture de traductions, coût Whisper/TTS déclenchable par
 * n'importe quel utilisateur authentifié. Même verdict que les octets
 * (`routes/attachments/download.ts`), le détail (#4923) et la route jumelle
 * `routes/attachments/translation.ts` (#5152) — source unique
 * `resolveAttachmentReadVerdict`, jamais réécrite ici.
 *
 * Ce fichier authentifie via `getUserId()`/`request.user` (JWT registered
 * user only — `fastify.authenticate` est monté avec `allowAnonymous: false`,
 * voir server.ts), pas via `UnifiedAuthRequest.authContext` comme les routes
 * d'attachments. Le verdict partagé ne lit que `authContext` : on lui fournit
 * donc un contexte minimal dérivé de l'identité déjà vérifiée, plutôt que de
 * dupliquer sa logique d'appartenance.
 */
async function ensureVoiceAttachmentAccessible(
  reply: FastifyReply,
  prisma: PrismaClient,
  userId: string,
  attachmentId: string,
  request: keyof typeof SERVER_UNREADABLE
): Promise<boolean> {
  const attachment = await prisma.messageAttachment.findUnique({
    where: { id: attachmentId },
    select: { messageId: true, uploadedBy: true, isViewOnce: true }
  });

  const caller = { authContext: { isAuthenticated: true, isAnonymous: false, userId } } as unknown as FastifyRequest;
  if (!attachment || (await resolveAttachmentReadVerdict(caller, attachment, prisma)) !== 'allow') {
    sendNotFound(reply, 'NOT_FOUND', { message: 'Attachment not found' });
    return false;
  }

  if (!(await serverReadsAttachmentCarrier(prisma, attachment.messageId))) {
    const refusal = SERVER_UNREADABLE[request];
    sendForbidden(reply, refusal.code, refusal);
    return false;
  }

  return true;
}

const UNOPENED = {
  translate: { code: 'PROTECTED_NOT_TRANSLATABLE', message: 'Protected attachments cannot be translated before they are opened' },
  transcribe: { code: 'PROTECTED_NOT_TRANSCRIBABLE', message: 'Protected attachments cannot be transcribed before they are opened' },
} as const;

/** #21818 — une pièce en vue unique, floutée ou éphémère ne se transcrit ni ne se traduit avant son ouverture par l'appelant. */
async function ensureOpenedByCaller(
  reply: FastifyReply,
  prisma: PrismaClient,
  userId: string,
  attachmentId: string,
  request: keyof typeof UNOPENED
): Promise<boolean> {
  if (await sideContentProducibleForReader(prisma, { attachmentId, reader: { userId } })) return true;
  sendForbidden(reply, UNOPENED[request].code, UNOPENED[request]);
  return false;
}

/**
 * #20017 — transcrire écrit un texte en clair : le consentement de l'appelant, puis la protection de la pièce, se
 * lisent avant. Mêmes gardes, même ordre et mêmes réponses que `POST /attachments/:id/transcribe`.
 */
async function ensureVoiceAttachmentTranscribable(
  reply: FastifyReply,
  prisma: PrismaClient,
  userId: string,
  attachmentId: string
): Promise<boolean> {
  const { canTranscribeAudio } = await new ConsentValidationService(prisma).getConsentStatus(userId);
  if (!canTranscribeAudio) {
    sendForbidden(reply, 'AUDIO_TRANSCRIPTION_NOT_ENABLED', { message: 'You must enable audio transcription consent to use this feature' });
    return false;
  }

  return ensureOpenedByCaller(reply, prisma, userId, attachmentId, 'transcribe');
}

/**
 * Traduire un vocal le transcrit d'abord : les deux consentements. Le clonage, lui, suit l'accord de l'AUTEUR,
 * lu là où le vocal part au translator, jamais celui de qui demande (#26323).
 * Mêmes gardes, même ordre et mêmes réponses que `POST /attachments/:id/translate`.
 */
async function ensureVoiceAttachmentTranslatable(
  reply: FastifyReply,
  prisma: PrismaClient,
  userId: string,
  attachmentId: string
): Promise<boolean> {
  const consents = await new ConsentValidationService(prisma).getConsentStatus(userId);
  if (!consents.canTranscribeAudio) {
    sendForbidden(reply, 'AUDIO_TRANSCRIPTION_NOT_ENABLED', { message: 'You must enable audio transcription consent to translate audio' });
    return false;
  }

  if (!consents.canTranslateAudio) {
    sendForbidden(reply, 'AUDIO_TRANSLATION_NOT_ENABLED', { message: 'You must enable audio translation consent to translate audio' });
    return false;
  }

  return ensureOpenedByCaller(reply, prisma, userId, attachmentId, 'translate');
}

function errorResponse(reply: FastifyReply, error: unknown) {
  if (error instanceof AudioTranslateError) {
    return sendError(reply, isTranslatorNotFound(error) ? 404 : 500, error.code, { message: error.message });
  }

  // #24770 — la JUMELLE d'`errorResponse` de `routes/voice/analysis.ts`, même
  // nom, même rôle, même branche « exception inattendue », répertoire voisin.
  // Elle servait le texte de l'exception à CINQ routes authentifiées, et le
  // premier jet du lot ne l'a pas vue : il a corrigé une moitié sans demander
  // si l'autre existait.
  //
  // Aucune ligne de journal ici : les cinq appelants en posent une, avec le nom
  // de LEUR route, et elle porte le détail depuis que `formatMessage` rend une
  // Error au lieu de « {} ». En ajouter une seconde, moins précise, est ce que
  // le commentaire jumeau de `routes/voice/analysis.ts` interdit.
  return sendError(reply, 500, 'INTERNAL_ERROR', { message: 'Internal server error' });
}

export function registerTranslationRoutes(
  fastify: FastifyInstance,
  audioTranslateService: AudioTranslateService,
  translationService: MessageTranslationService | undefined,
  prefix: string,
  prisma: PrismaClient
): void {
  // #8959 — traduire ou transcrire une voix À LA DEMANDE rapporte
  // `tool.translation_request` ; le crochet ne voit que les réponses 2xx.
  // Les routes de SUIVI de tâche (`/job/:jobId`) ne sont pas des demandes.
  const creditAccepted = creditAcceptedTranslationRequest({
    engagement: lazyTranslationRequestEngagement(() => prisma),
    requesterOf: (request) => ({
      userId: getUserId(request),
      isAnonymous: (request as UnifiedAuthRequest).authContext?.isAnonymous ?? false
    }),
    onError: (error) => logger.warn('[VoiceRoutes] tool.translation_request engagement credit failed', { error })
  });
  /**
   * POST /api/v1/voice/translate
   * Flexible voice translation - accepts audioBase64 OR attachmentId
   */
  fastify.post(`${prefix}/translate`, {
    // SECURITY: authentification obligatoire.
    // Sans ce `preHandler`, `registerVoiceRoutes` (câblée depuis
    // server.ts:1111) n'installait AUCUNE vérification en amont, et
    // `getUserId()` retombait sur l'en-tête brut `x-user-id` fourni par le
    // client : n'importe quel appelant anonyme pouvait usurper l'identité de
    // n'importe quel utilisateur (CWE-290 / CWE-807). Aligné sur le mécanisme
    // déjà utilisé par routes/translation.ts (`/translate-blocking`) et
    // routes/translation-non-blocking.ts:268.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    onResponse: creditAccepted,
    schema: {
      description: 'Translate audio to one or more target languages with voice cloning support. Accepts either direct audio (audioBase64) or an existing attachment (attachmentId). When using attachmentId, returns existing translations if available.',
      tags: ['voice'],
      summary: 'Translate audio (flexible input)',
      body: {
        type: 'object',
        properties: {
          audioBase64: {
            type: 'string',
            description: 'Audio data in base64 format (alternative to attachmentId)'
          },
          attachmentId: {
            type: 'string',
            description: 'ID of an existing audio attachment (alternative to audioBase64)',
            example: '507f1f77bcf86cd799439011'
          },
          targetLanguages: {
            type: 'array',
            items: { type: 'string' },
            description: 'Array of target language codes (ISO 639-1). Required.',
            example: ['en', 'es']
          },
          sourceLanguage: {
            type: 'string',
            description: 'Source language code (auto-detected if not provided)',
            example: 'fr'
          },
          generateVoiceClone: {
            type: 'boolean',
            description: 'Whether to clone the original voice in the translated audio. When omitted, the voice is cloned only if its owner allows it'
          }
        }
      },
      response: {
        200: {
          description: 'Translation completed or processing started',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                taskId: { type: 'string', nullable: true, description: 'Task ID for tracking (null if already completed)' },
                status: { type: 'string', description: 'Processing status', enum: ['completed', 'processing'] },
                attachment: voiceAttachmentSchema,
                transcription: voiceTranscriptionSchema,
                translatedAudios: { type: 'array', items: voiceTranslatedAudioSchema },
                result: voiceTranslationResultSchema
              }
            }
          }
        },
        400: {
          description: 'Bad request - must provide audioBase64 or attachmentId',
          ...errorResponseSchema
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'End-to-end encrypted attachment (E2EE_NOT_TRANSLATABLE), protected attachment not opened yet by the caller (PROTECTED_NOT_TRANSLATABLE), or consent missing: audio transcription (AUDIO_TRANSCRIPTION_NOT_ENABLED), audio translation (AUDIO_TRANSLATION_NOT_ENABLED)',
          ...errorResponseSchema
        },
        404: {
          description: 'Attachment not found, or not readable by the caller (when using attachmentId)',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error or translation service failure',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{
    Body: {
      audioBase64?: string;
      attachmentId?: string;
      targetLanguages?: string[];
      sourceLanguage?: string;
      generateVoiceClone?: boolean;
    }
  }>, reply: FastifyReply) => {
    const userId = getUserId(request);
    if (!userId) {
      return sendUnauthorized(reply, 'UNAUTHORIZED', { message: 'Authentication required' });
    }

    try {
      const { audioBase64, attachmentId, targetLanguages, sourceLanguage, generateVoiceClone } = request.body;

      if (!audioBase64 && !attachmentId) {
        return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'Must provide either audioBase64 or attachmentId' });
      }

      if (!targetLanguages || targetLanguages.length === 0) {
        return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'targetLanguages is required' });
      }

      if (audioBase64) {
        const result = await audioTranslateService.translateSync(userId, {
          audioBase64,
          targetLanguages,
          sourceLanguage,
          generateVoiceClone: await gatedVoiceClone(prisma, { requested: generateVoiceClone, voiceOwnerUserIds: [userId] })
        });

        return sendSuccess(reply, {
          taskId: null,
          status: 'completed',
          attachment: null,
          transcription: result.originalAudio ? {
            text: result.originalAudio.transcription,
            language: result.originalAudio.language,
            confidence: result.originalAudio.confidence,
            durationMs: result.originalAudio.durationMs
          } : null,
          translatedAudios: result.translations || [],
          result
        });
      }

      if (!translationService) {
        return sendInternalError(reply, 'SERVICE_UNAVAILABLE', { message: 'Translation service not available' });
      }

      if (!(await ensureVoiceAttachmentAccessible(reply, prisma, userId, attachmentId!, 'translate'))) {
        return;
      }

      if (!(await ensureVoiceAttachmentTranslatable(reply, prisma, userId, attachmentId!))) {
        return;
      }

      const existingData = await translationService.getAttachmentWithTranscription(attachmentId!);

      if (!existingData) {
        return sendNotFound(reply, 'NOT_FOUND', { message: 'Attachment not found' });
      }

      const reusableAudios = await reusableVoiceTracks(prisma, attachmentId!, existingData.translatedAudios ?? []);

      // Le translator ne rend jamais la langue parlée : l'attendre relancerait le pipeline à chaque demande.
      const spokenLanguage = existingData.transcription?.language;
      const missingLanguages = diffTranslationTargets(targetLanguages ?? [], [
        ...reusableAudios.map((track) => track.targetLanguage),
        ...(spokenLanguage ? [spokenLanguage] : []),
      ]).missing;

      if (reusableAudios.length > 0 && missingLanguages.length === 0) {
        return sendSuccess(reply, {
          taskId: null,
          status: 'completed',
          attachment: existingData.attachment,
          transcription: existingData.transcription,
          translatedAudios: reusableAudios
        });
      }

      const result = await translationService.translateAttachment(attachmentId!, {
        targetLanguages: missingLanguages.length > 0 ? missingLanguages : targetLanguages,
        generateVoiceClone: generateVoiceClone ?? true
      });

      if (!result) {
        return sendInternalError(reply, 'TRANSLATION_FAILED', { message: 'Failed to start translation' });
      }

      return sendSuccess(reply, {
        taskId: result.taskId,
        status: 'processing',
        attachment: result.attachment,
        transcription: null,
        translatedAudios: reusableAudios
      });
    } catch (error) {
      logger.error('[VoiceRoutes] Translate error:', error);
      return errorResponse(reply, error);
    }
  });

  /**
   * POST /api/v1/voice/translate/async
   * Asynchronous voice translation with advanced options
   */
  fastify.post(`${prefix}/translate/async`, {
    // SECURITY: authentification obligatoire — voir commentaire sur
    // POST /translate ci-dessus. Même faille, même correctif.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    onResponse: creditAccepted,
    schema: {
      description: 'Asynchronous voice translation with advanced options. Accepts audioBase64 or attachmentId. Supports webhooks for completion notification, priority queuing, and custom metadata.',
      tags: ['voice'],
      summary: 'Async voice translation with advanced options',
      body: {
        type: 'object',
        properties: {
          audioBase64: {
            type: 'string',
            description: 'Audio data in base64 format (alternative to attachmentId)'
          },
          attachmentId: {
            type: 'string',
            description: 'ID of an existing audio attachment (alternative to audioBase64)',
            example: '507f1f77bcf86cd799439011'
          },
          targetLanguages: {
            type: 'array',
            items: { type: 'string' },
            description: 'Array of target language codes (ISO 639-1). Required.',
            example: ['en', 'es', 'de']
          },
          sourceLanguage: {
            type: 'string',
            description: 'Source language code (auto-detected if not provided)',
            example: 'fr'
          },
          generateVoiceClone: {
            type: 'boolean',
            description: 'Whether to clone the original voice in the translated audio. When omitted, the voice is cloned only if its owner allows it'
          },
          webhookUrl: {
            type: 'string',
            format: 'uri',
            description: 'URL to receive completion notification via POST'
          },
          priority: {
            type: 'number',
            minimum: 1,
            maximum: 10,
            default: 1,
            description: 'Job priority (1=lowest, 10=highest)'
          },
          callbackMetadata: {
            type: 'object',
            description: 'Custom metadata to include in webhook callback'
          }
        }
      },
      response: {
        202: {
          description: 'Translation job accepted and queued',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                jobId: { type: 'string', description: 'Unique job identifier for status tracking' },
                taskId: { type: 'string', description: 'Task ID (alias for jobId)' },
                status: { type: 'string', enum: ['pending', 'processing'], description: 'Initial job status' },
                attachment: voiceAttachmentSchema
              }
            }
          }
        },
        400: {
          description: 'Bad request - must provide audioBase64 or attachmentId',
          ...errorResponseSchema
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'End-to-end encrypted attachment (E2EE_NOT_TRANSLATABLE), protected attachment not opened yet by the caller (PROTECTED_NOT_TRANSLATABLE), or consent missing: audio transcription (AUDIO_TRANSCRIPTION_NOT_ENABLED), audio translation (AUDIO_TRANSLATION_NOT_ENABLED)',
          ...errorResponseSchema
        },
        404: {
          description: 'Attachment not found, or not readable by the caller (when using attachmentId)',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{
    Body: {
      audioBase64?: string;
      attachmentId?: string;
      targetLanguages?: string[];
      sourceLanguage?: string;
      generateVoiceClone?: boolean;
      webhookUrl?: string;
      priority?: number;
      callbackMetadata?: Record<string, any>;
    }
  }>, reply: FastifyReply) => {
    const userId = getUserId(request);
    if (!userId) {
      return sendUnauthorized(reply, 'UNAUTHORIZED', { message: 'Authentication required' });
    }

    try {
      const {
        audioBase64,
        attachmentId,
        targetLanguages,
        sourceLanguage,
        generateVoiceClone,
        webhookUrl,
        priority,
        callbackMetadata
      } = request.body;

      if (!audioBase64 && !attachmentId) {
        return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'Must provide either audioBase64 or attachmentId' });
      }

      if (!targetLanguages || targetLanguages.length === 0) {
        return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'targetLanguages is required' });
      }

      if (audioBase64) {
        const result = await audioTranslateService.translateAsync(userId, {
          audioBase64,
          targetLanguages,
          sourceLanguage,
          generateVoiceClone: await gatedVoiceClone(prisma, { requested: generateVoiceClone, voiceOwnerUserIds: [userId] }),
          webhookUrl,
          priority,
          callbackMetadata
        });

        return sendSuccess(reply, {
          jobId: result.jobId,
          taskId: result.jobId,
          status: result.status,
          attachment: null
        }, { statusCode: 202 });
      }

      if (!translationService) {
        return sendInternalError(reply, 'SERVICE_UNAVAILABLE', { message: 'Translation service not available' });
      }

      if (!(await ensureVoiceAttachmentAccessible(reply, prisma, userId, attachmentId!, 'translate'))) {
        return;
      }

      if (!(await ensureVoiceAttachmentTranslatable(reply, prisma, userId, attachmentId!))) {
        return;
      }

      const result = await translationService.translateAttachment(attachmentId!, {
        targetLanguages,
        generateVoiceClone: generateVoiceClone ?? true
      });

      if (!result) {
        return sendInternalError(reply, 'TRANSLATION_FAILED', { message: 'Failed to start translation' });
      }

      return sendSuccess(reply, {
        jobId: result.taskId,
        taskId: result.taskId,
        status: 'processing',
        attachment: result.attachment
      }, { statusCode: 202 });
    } catch (error) {
      logger.error('[VoiceRoutes] Translate async error:', error);
      return errorResponse(reply, error);
    }
  });

  /**
   * GET /api/v1/voice/job/:jobId
   * Get job status
   */
  fastify.get(`${prefix}/job/:jobId`, {
    // SECURITY: authentification obligatoire — voir commentaire sur
    // POST /translate ci-dessus. Sans elle, un appelant anonyme pouvait
    // consulter le statut de n'importe quel job en usurpant l'identité de
    // son propriétaire via x-user-id.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    schema: {
      description: 'Check the status of an asynchronous translation job. Returns job metadata, current progress, and results if completed. Jobs can be in pending, processing, completed, failed, or cancelled status.',
      tags: ['voice'],
      summary: 'Get translation job status',
      params: {
        type: 'object',
        required: ['jobId'],
        properties: {
          jobId: {
            type: 'string',
            description: 'Unique job identifier returned from POST /translate/async'
          }
        }
      },
      response: {
        200: {
          description: 'Job status retrieved successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: translationJobSchema
          }
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        404: {
          description: 'Job not found or access denied',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
    const userId = getUserId(request);
    if (!userId) {
      return sendUnauthorized(reply, 'UNAUTHORIZED', { message: 'Authentication required' });
    }

    try {
      const { jobId } = request.params;
      const result = await audioTranslateService.getJobStatus(userId, jobId);
      return sendSuccess(reply, toServedJob(result, jobId));
    } catch (error) {
      logger.error('[VoiceRoutes] Get job status error:', error);
      return errorResponse(reply, error);
    }
  });

  /**
   * DELETE /api/v1/voice/job/:jobId
   * Cancel a pending job
   */
  fastify.delete(`${prefix}/job/:jobId`, {
    // SECURITY: authentification obligatoire — voir commentaire sur
    // POST /translate ci-dessus. Sans elle, un appelant anonyme pouvait
    // annuler le job de n'importe quel utilisateur en usurpant son identité
    // via x-user-id.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    schema: {
      description: 'Cancel a pending or processing translation job. Only jobs that have not completed can be cancelled. Returns the updated job status. Cancelled jobs cannot be resumed.',
      tags: ['voice'],
      summary: 'Cancel translation job',
      params: {
        type: 'object',
        required: ['jobId'],
        properties: {
          jobId: {
            type: 'string',
            description: 'Unique job identifier to cancel'
          }
        }
      },
      response: {
        200: {
          description: 'Job cancelled successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                jobId: { type: 'string', description: 'Cancelled job ID' },
                status: { type: 'string', enum: ['cancelled'], description: 'Updated job status' }
              }
            }
          }
        },
        400: {
          description: 'Job cannot be cancelled (already completed or failed)',
          ...errorResponseSchema
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        404: {
          description: 'Job not found or access denied',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
    const userId = getUserId(request);
    if (!userId) {
      return sendUnauthorized(reply, 'UNAUTHORIZED', { message: 'Authentication required' });
    }

    try {
      const { jobId } = request.params;
      const outcome = toCancelOutcome(await audioTranslateService.cancelJob(userId, jobId), jobId);
      if (outcome.kind === 'not-cancellable') {
        return sendBadRequest(reply, 'JOB_NOT_CANCELLABLE', { message: outcome.message });
      }
      return sendSuccess(reply, outcome.served);
    } catch (error) {
      logger.error('[VoiceRoutes] Cancel job error:', error);
      return errorResponse(reply, error);
    }
  });

  /**
   * POST /api/v1/voice/transcribe
   * Flexible transcription - accepts file upload, audioBase64, OR attachmentId
   */
  fastify.post(`${prefix}/transcribe`, {
    // SECURITY: authentification obligatoire — voir commentaire sur
    // POST /translate ci-dessus. Même faille, même correctif.
    preHandler: [(req: FastifyRequest, reply: FastifyReply) => fastify.authenticate(req, reply)],
    onResponse: creditAccepted,
    schema: {
      description: 'Transcribe audio to text using Whisper. Accepts file upload (multipart/form-data), direct audio (audioBase64), or existing attachment (attachmentId). Returns transcription with detected language, confidence score, and word-level timestamps. OpenAI-compatible when using file upload.',
      tags: ['voice'],
      summary: 'Transcribe audio (flexible input)',
      consumes: ['multipart/form-data', 'application/json'],
      body: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: 'Audio file (multipart/form-data) - OpenAI compatible'
          },
          audioBase64: {
            type: 'string',
            description: 'Audio data in base64 format (alternative to file/attachmentId)'
          },
          audioFormat: {
            type: 'string',
            description: 'Audio format when using audioBase64 (required with audioBase64)',
            enum: ['wav', 'mp3', 'ogg', 'webm', 'm4a', 'mp4', 'aac', 'flac'],
            example: 'webm'
          },
          attachmentId: {
            type: 'string',
            description: 'ID of an existing audio attachment (alternative to file/audioBase64)',
            example: '507f1f77bcf86cd799439011'
          },
          language: {
            type: 'string',
            description: 'Hint for source language (optional, auto-detected if not provided)',
            example: 'fr'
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
                taskId: { type: 'string', nullable: true, description: 'Task ID for tracking (null if completed)' },
                status: { type: 'string', description: 'Processing status', enum: ['completed', 'processing'] },
                attachment: voiceAttachmentSchema,
                transcription: voiceTranscriptionSchema,
                translatedAudios: { type: 'array', items: voiceTranslatedAudioSchema }
              }
            }
          }
        },
        400: {
          description: 'Bad request - must provide audioBase64 or attachmentId',
          ...errorResponseSchema
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'End-to-end encrypted attachment (E2EE_NOT_TRANSCRIBABLE), audio transcription consent missing (AUDIO_TRANSCRIPTION_NOT_ENABLED), or protected attachment (view-once, blurred or ephemeral) not opened yet by the caller (PROTECTED_NOT_TRANSCRIBABLE)',
          ...errorResponseSchema
        },
        404: {
          description: 'Attachment not found, or not readable by the caller (when using attachmentId)',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error or transcription service failure',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = getUserId(request);
    if (!userId) {
      return sendUnauthorized(reply, 'UNAUTHORIZED', { message: 'Authentication required' });
    }

    try {
      let audioBase64: string | undefined;
      let audioFormat: string | undefined;
      let attachmentId: string | undefined;
      let language: string | undefined;

      const contentType = request.headers['content-type'] || '';
      const isMultipart = contentType.includes('multipart/form-data');

      if (isMultipart) {
        const parts = request.parts();
        for await (const part of parts) {
          if (part.type === 'file' && part.fieldname === 'file') {
            const buffer = await part.toBuffer();
            audioBase64 = buffer.toString('base64');
            const filename = part.filename || '';
            const ext = filename.split('.').pop()?.toLowerCase();
            audioFormat = ext || part.mimetype?.split('/').pop() || 'wav';
            logger.info(`[VoiceRoutes] Transcribe file upload: ${filename}, format=${audioFormat}, size=${(buffer.length / 1024).toFixed(1)}KB`);
          } else if (part.type === 'field') {
            if (part.fieldname === 'language') language = part.value as string;
            if (part.fieldname === 'attachmentId') attachmentId = part.value as string;
            if (part.fieldname === 'audioFormat') audioFormat = part.value as string;
          }
        }
      } else {
        const body = request.body as {
          audioBase64?: string;
          audioFormat?: string;
          attachmentId?: string;
          language?: string;
        };
        audioBase64 = body.audioBase64;
        audioFormat = body.audioFormat;
        attachmentId = body.attachmentId;
        language = body.language;
      }

      if (!audioBase64 && !attachmentId) {
        return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'Must provide file, audioBase64, or attachmentId' });
      }

      if (audioBase64) {
        if (!audioFormat) {
          return sendBadRequest(reply, 'INVALID_REQUEST', { message: 'audioFormat is required when using audioBase64' });
        }

        if (!isMultipart) {
          logger.info(`[VoiceRoutes] Transcribe direct audio: format=${audioFormat}, size=${(audioBase64.length * 0.75 / 1024).toFixed(1)}KB`);
        }

        const result = await audioTranslateService.transcribeOnly(userId, {
          audioBase64,
          audioFormat,
          language,
          saveToDatabase: false
        });

        return sendSuccess(reply, {
          taskId: null,
          status: 'completed',
          attachment: null,
          transcription: {
            text: result.text,
            language: result.language,
            confidence: result.confidence,
            source: result.source,
            segments: result.segments,
            durationMs: result.durationMs
          },
          translatedAudios: []
        });
      }

      if (!translationService) {
        return sendInternalError(reply, 'SERVICE_UNAVAILABLE', { message: 'Translation service not available' });
      }

      if (!(await ensureVoiceAttachmentAccessible(reply, prisma, userId, attachmentId!, 'transcribe'))) {
        return;
      }

      if (!(await ensureVoiceAttachmentTranscribable(reply, prisma, userId, attachmentId!))) {
        return;
      }

      const existingData = await translationService.getAttachmentWithTranscription(attachmentId!);

      if (!existingData) {
        return sendNotFound(reply, 'NOT_FOUND', { message: 'Attachment not found' });
      }

      if (existingData.transcription) {
        return sendSuccess(reply, {
          taskId: null,
          status: 'completed',
          attachment: existingData.attachment,
          transcription: existingData.transcription,
          translatedAudios: existingData.translatedAudios
        });
      }

      const result = await translationService.transcribeAttachment(attachmentId!);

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
    } catch (error) {
      logger.error('[VoiceRoutes] Transcribe error:', error);
      return errorResponse(reply, error);
    }
  });
}
