/**
 * Voice Analysis Routes
 *
 * API endpoints for voice quality analysis with MongoDB persistence:
 * - POST /api/voice-analysis/attachment/:id - Analyze single attachment
 * - POST /api/voice-analysis/attachments/batch - Analyze multiple attachments
 * - POST /api/voice-analysis/profile - Analyze user voice profile
 * - GET /api/voice-analysis/attachment/:id - Get attachment analysis
 * - GET /api/voice-analysis/profile - Get voice profile analysis
 *
 * Features:
 * - Automatic persistence in MessageAudioTranscription and UserVoiceModel
 * - Batch processing, a few attachments at a time
 * - Rich voice metrics (pitch, timbre, MFCC, prosody, quality)
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { VoiceAnalysisService } from '../services/VoiceAnalysisService';
import { createUnifiedAuthMiddleware, UnifiedAuthContext } from '../middleware/auth';
import { ZMQSingleton } from '../services/ZmqSingleton';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { denyAttachmentRead, resolveAttachmentReadVerdict, type AttachmentReadVerdict } from '../services/attachments/attachmentReadVerdict';
import { attachmentSideContentIsProducible } from '../services/attachments/attachmentSideContentAdmission';
import { attachmentAudio } from '../services/attachments/attachmentAudio';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { voiceQualityAnalysisSchema } from './voice/types';
import type { VoiceAnalysisType } from '@meeshy/shared/types/voice-api';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { logError } from '../utils/logger.js';
import { sendSuccess, sendUnauthorized, sendNotFound, sendBadRequest, sendInternalError } from '../utils/response.js';
import { dateDeRetrait, depreciee } from '../utils/deprecation';
import { apiPath } from '@meeshy/shared/api/prefix';

const DEPUIS_VOICE_LEGACY = '2026-08-29';

const logger = enhancedLogger.child({ module: 'VoiceAnalysis' });

// Extend FastifyRequest to include auth
declare module 'fastify' {
  interface FastifyRequest {
    auth?: UnifiedAuthContext;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// REQUEST TYPES
// ═══════════════════════════════════════════════════════════════════════════

interface AnalyzeAttachmentBody {
  audioBase64?: string;
  audioPath?: string;
  analysisTypes?: VoiceAnalysisType[];
  persist?: boolean;
}

interface AnalyzeAttachmentsBatchBody {
  attachments: Array<{
    attachmentId: string;
    messageId: string;
    audioBase64?: string;
    audioPath?: string;
    analysisTypes?: VoiceAnalysisType[];
  }>;
  persist?: boolean;
}

interface AnalyzeVoiceProfileBody {
  audioBase64?: string;
  audioPath?: string;
  analysisTypes?: VoiceAnalysisType[];
  persist?: boolean;
}

type ReadableVoice = { readonly attachmentId: string; readonly messageId: string | null };
type VoiceLookup = { readonly verdict: AttachmentReadVerdict | 'unknown'; readonly voice?: ReadableVoice; readonly audio?: () => Promise<string | null> };

/** Les pièces d'un lot dont l'audio est en mémoire en même temps. */
const BATCH_WIDTH = 5;

/** La pièce demandée, sous le droit de lecture du message qui la porte ; sans `voice`, elle répond comme une pièce inconnue. */
async function lookupVoice(request: FastifyRequest, prisma: PrismaClient, attachmentId: string): Promise<VoiceLookup> {
  const attachment = await prisma.messageAttachment.findUnique({
    where: { id: attachmentId },
    select: { messageId: true, uploadedBy: true, isViewOnce: true, filePath: true, mimeType: true }
  });
  if (!attachment) return { verdict: 'unknown' };
  const verdict = await resolveAttachmentReadVerdict(request, attachment, prisma);
  if (verdict !== 'allow' || !(await attachmentSideContentIsProducible(prisma, attachmentId))) return { verdict };
  return { verdict, voice: { attachmentId, messageId: attachment.messageId }, audio: () => attachmentAudio(prisma, attachment) };
}

// ═══════════════════════════════════════════════════════════════════════════
// ROUTES
// ═══════════════════════════════════════════════════════════════════════════

export async function voiceAnalysisRoutes(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  if (!prisma) {
    logger.error('missing required service: prisma');
    return;
  }

  // Get ZMQ client from singleton
  const zmqClient = await ZMQSingleton.getInstance();
  const voiceAnalysisService = new VoiceAnalysisService(prisma, zmqClient);

  const authMiddleware = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: false
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ATTACHMENT ANALYSIS ENDPOINTS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * POST /attachments/:attachmentId/analysis
   * Analyze single attachment and persist in MessageAudioTranscription
   */
  fastify.post('/attachments/:attachmentId/analysis', {
    preHandler: authMiddleware,
    schema: {
      description:
        'Analyze voice quality of an audio attachment. Extracts pitch, timbre, MFCC, energy, prosody, and classification. Automatically persists results in MessageAudioTranscription.voiceQualityAnalysis for future retrieval.',
      tags: ['voice-analysis'],
      summary: 'Analyze attachment voice quality',
      params: {
        type: 'object',
        required: ['attachmentId'],
        properties: {
          attachmentId: {
            type: 'string',
            description: 'Attachment ID (MongoDB ObjectId)'
          }
        }
      },
      body: {
        type: 'object',
        properties: {
          audioBase64: {
            type: 'string',
            description: 'Accepted for installed clients, not used: the analysis runs on the attachment file'
          },
          audioPath: {
            type: 'string',
            description: 'Accepted for installed clients, not used: the analysis runs on the attachment file'
          },
          analysisTypes: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['pitch', 'timbre', 'mfcc', 'spectral', 'classification']
            },
            description: 'Specific analysis types (all if not specified)'
          },
          persist: {
            type: 'boolean',
            description: 'Whether to persist results in DB (default: true)',
            default: true
          }
        }
      },
      response: {
        200: {
          description: 'Analysis completed and persisted',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                attachmentId: { type: 'string' },
                messageId: { type: 'string' },
                analysis: voiceQualityAnalysisSchema,
                persisted: { type: 'boolean' }
              }
            }
          }
        },
        401: errorResponseSchema,
        403: errorResponseSchema,
        404: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (
    request: FastifyRequest<{
      Params: { attachmentId: string };
      Body: AnalyzeAttachmentBody;
    }>,
    reply: FastifyReply
  ) => {
    const userId = request.auth?.userId;
    if (!userId) {
      return sendUnauthorized(reply, 'Authentication required');
    }

    const { attachmentId } = request.params;
    const { analysisTypes, persist = true } = request.body;

    try {
      const { verdict, voice, audio } = await lookupVoice(request, prisma, attachmentId);
      if (verdict === 'forbidden') return denyAttachmentRead(reply, verdict, 'Attachment not found');
      if (!voice) return sendNotFound(reply, 'Attachment not found');
      const audioBase64 = await audio?.();
      if (!audioBase64) return sendNotFound(reply, 'Attachment audio not found');

      const result = await voiceAnalysisService.analyzeAttachment({
        ...voice,
        audioBase64,
        userId,
        analysisTypes,
        persist
      });

      return sendSuccess(reply, result);
    } catch (error: any) {
      logError(fastify.log, '[VoiceAnalysis] Attachment analysis error', error);
      return sendInternalError(reply, 'Voice analysis failed');
    }
  });

  /**
   * POST /attachments/batch/analysis
   * Analyze multiple attachments
   */
  fastify.post('/attachments/batch/analysis', {
    preHandler: authMiddleware,
    schema: {
      description:
        'Batch analyze multiple audio attachments, a few at a time. Results are persisted in MessageAudioTranscription.voiceQualityAnalysis. Returns both successful analyses and failures with error details.',
      tags: ['voice-analysis'],
      summary: 'Batch analyze attachments',
      body: {
        type: 'object',
        required: ['attachments'],
        properties: {
          attachments: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: {
              type: 'object',
              required: ['attachmentId', 'messageId'],
              properties: {
                attachmentId: { type: 'string' },
                messageId: { type: 'string' },
                audioBase64: { type: 'string' },
                audioPath: { type: 'string' },
                analysisTypes: {
                  type: 'array',
                  items: {
                    type: 'string',
                    enum: ['pitch', 'timbre', 'mfcc', 'spectral', 'classification']
                  }
                }
              }
            }
          },
          persist: {
            type: 'boolean',
            description: 'Whether to persist results in DB (default: true)',
            default: true
          }
        }
      },
      response: {
        200: {
          description: 'Batch analysis completed',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                success: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      attachmentId: { type: 'string' },
                      messageId: { type: 'string' },
                      analysis: voiceQualityAnalysisSchema,
                      persisted: { type: 'boolean' }
                    }
                  }
                },
                failures: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      error: { type: 'string' }
                    }
                  }
                },
                total: { type: 'number' },
                successCount: { type: 'number' },
                failureCount: { type: 'number' }
              }
            }
          }
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (
    request: FastifyRequest<{ Body: AnalyzeAttachmentsBatchBody }>,
    reply: FastifyReply
  ) => {
    const userId = request.auth?.userId;
    if (!userId) {
      return sendUnauthorized(reply, 'Authentication required');
    }

    const { attachments, persist = true } = request.body;

    /* istanbul ignore if -- schema minItems:1 makes this unreachable in validated requests */
    if (!attachments || attachments.length === 0) {
      return sendBadRequest(reply, 'attachments array is required and must not be empty');
    }

    /* istanbul ignore if -- schema maxItems:50 makes this unreachable in validated requests */
    if (attachments.length > 50) {
      return sendBadRequest(reply, 'Maximum 50 attachments per batch');
    }

    try {
      const analyzeSlice = async (slice: typeof attachments) => {
        const lookups = await Promise.all(slice.map(async ({ attachmentId, analysisTypes }) => {
          try {
            const { voice, audio } = await lookupVoice(request, prisma, attachmentId);
            const audioBase64 = await audio?.();
            if (voice && audioBase64) return { option: { ...voice, audioBase64, userId, analysisTypes, persist } };
            return { failure: { id: attachmentId, error: voice ? 'Attachment audio not found' : 'Attachment not found' } };
          } catch (error: unknown) {
            logError(fastify.log, '[VoiceAnalysis] Batch attachment lookup error', error);
            return { failure: { id: attachmentId, error: 'Attachment not found' } };
          }
        }));
        const result = await voiceAnalysisService.analyzeAttachmentsBatch(lookups.flatMap(({ option }) => (option ? [option] : [])));
        return { success: result.success, failures: [...result.failures, ...lookups.flatMap(({ failure }) => (failure ? [failure] : []))] };
      };

      const slices: Awaited<ReturnType<typeof analyzeSlice>>[] = [];
      for (let start = 0; start < attachments.length; start += BATCH_WIDTH) {
        slices.push(await analyzeSlice(attachments.slice(start, start + BATCH_WIDTH)));
      }
      const success = slices.flatMap((slice) => slice.success);
      const failures = slices.flatMap((slice) => slice.failures);

      return sendSuccess(reply, {
        success,
        failures,
        total: attachments.length,
        successCount: success.length,
        failureCount: failures.length
      });
    } catch (error: any) {
      logError(fastify.log, '[VoiceAnalysis] Batch analysis error', error);
      return sendInternalError(reply, 'Batch voice analysis failed');
    }
  });

  /**
   * GET /attachments/:attachmentId/analysis
   * Get persisted analysis for an attachment
   */
  fastify.get('/attachments/:attachmentId/analysis', {
    preHandler: authMiddleware,
    schema: {
      description: 'Retrieve persisted voice analysis for an attachment from MessageAudioTranscription.voiceQualityAnalysis. Returns null if no analysis exists.',
      tags: ['voice-analysis'],
      summary: 'Get attachment analysis',
      params: {
        type: 'object',
        required: ['attachmentId'],
        properties: {
          attachmentId: { type: 'string', description: 'Attachment ID' }
        }
      },
      response: {
        200: {
          description: 'Analysis retrieved',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              nullable: true,
              properties: {
                analysis: voiceQualityAnalysisSchema
              }
            }
          }
        },
        401: errorResponseSchema,
        403: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (
    request: FastifyRequest<{ Params: { attachmentId: string } }>,
    reply: FastifyReply
  ) => {
    const userId = request.auth?.userId;
    if (!userId) {
      return sendUnauthorized(reply, 'Authentication required');
    }

    const { attachmentId } = request.params;

    try {
      const { verdict, voice } = await lookupVoice(request, prisma, attachmentId);
      if (verdict === 'forbidden') return denyAttachmentRead(reply, verdict, 'Attachment not found');

      const analysis = voice ? await voiceAnalysisService.getAttachmentAnalysis(attachmentId) : null;

      return sendSuccess(reply, analysis ? { analysis } : null);
    } catch (error: any) {
      logError(fastify.log, '[VoiceAnalysis] Get attachment analysis error', error);
      return sendInternalError(reply, 'Failed to retrieve analysis');
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // VOICE PROFILE ANALYSIS ENDPOINTS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * POST /voice/analysis
   * Analyze user voice profile and persist in UserVoiceModel
   */
  fastify.post('/voice/analysis', {
    preHandler: authMiddleware,
    schema: {
      description:
        'Analyze voice quality for user voice profile. Extracts comprehensive voice characteristics and persists in UserVoiceModel.voiceCharacteristics. Used for voice cloning quality assessment.',
      tags: ['voice-analysis'],
      summary: 'Analyze voice profile',
      body: {
        type: 'object',
        properties: {
          audioBase64: { type: 'string' },
          audioPath: { type: 'string', description: 'Accepted for installed clients, not used: send audioBase64' },
          analysisTypes: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['pitch', 'timbre', 'mfcc', 'spectral', 'classification']
            }
          },
          persist: { type: 'boolean', default: true }
        }
      },
      response: {
        200: {
          description: 'Profile analysis completed',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                userId: { type: 'string' },
                analysis: voiceQualityAnalysisSchema,
                persisted: { type: 'boolean' }
              }
            }
          }
        },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (
    request: FastifyRequest<{ Body: AnalyzeVoiceProfileBody }>,
    reply: FastifyReply
  ) => {
    const userId = request.auth?.userId;
    if (!userId) {
      return sendUnauthorized(reply, 'Authentication required');
    }

    const { audioBase64, analysisTypes, persist = true } = request.body;

    try {
      const result = await voiceAnalysisService.analyzeVoiceProfile({
        userId,
        audioBase64,
        analysisTypes,
        persist
      });

      return sendSuccess(reply, result);
    } catch (error: any) {
      logError(fastify.log, '[VoiceAnalysis] Profile analysis error', error);
      return sendInternalError(reply, 'Voice profile analysis failed');
    }
  });

  /**
   * GET /voice/analysis
   * Get persisted analysis for user voice profile
   */
  fastify.get('/voice/analysis', {
    preHandler: authMiddleware,
    schema: {
      description: 'Retrieve persisted voice analysis for user voice profile from UserVoiceModel.voiceCharacteristics. Returns null if no analysis exists.',
      tags: ['voice-analysis'],
      summary: 'Get voice profile analysis',
      response: {
        200: {
          description: 'Profile analysis retrieved',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              nullable: true,
              properties: {
                analysis: voiceQualityAnalysisSchema
              }
            }
          }
        },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = request.auth?.userId;
    if (!userId) {
      return sendUnauthorized(reply, 'Authentication required');
    }

    try {
      const analysis = await voiceAnalysisService.getVoiceProfileAnalysis(userId);

      return sendSuccess(reply, analysis ? { analysis } : null);
    } catch (error: any) {
      logError(fastify.log, '[VoiceAnalysis] Get profile analysis error', error);
      return sendInternalError(reply, 'Failed to retrieve profile analysis');
    }
  });
}

/**
 * Alias RACINE déprécié des cinq routes ci-dessus (#4277, critère 1).
 *
 * Avant ce lot, `voiceAnalysisRoutes` était monté SANS préfixe
 * (`server.register(voiceAnalysisRoutes)`) : ses cinq routes vivaient à la
 * racine (`/attachments/:id/analysis`, `/attachments/batch/analysis`,
 * `/voice/analysis`), hors `/api/v1` — un défaut d'adressage, pas une
 * décision. La cible du critère 1 est `/api/v1` ; mais retirer purement et
 * simplement l'ancienne adresse romprait tout appelant qui la connaît déjà,
 * et un `grep` sur les clients ne voit pas une version déjà installée (voir
 * l'issue). Mesuré au 2026-08-29 (`apps/web`, `apps/ios`, `packages/MeeshySDK`,
 * `apps/android`) : `apps/web/hooks/use-voice-analysis.ts` appelle
 * `/api/voice/analysis` et `/api/attachments/:id/analysis` via `apiService`
 * — dont `buildApiUrl()` (`apps/web/lib/config.ts`) résout DÉJÀ ces deux
 * chemins vers `/api/v1/...` (elle réécrit tout `/api/xxx` non versionné en
 * `/api/v1/xxx`). Cette page de réglages vocaux (`voice-profile-settings.tsx`,
 * montée en production) appelait donc, avant ce lot, une adresse que le
 * serveur ne servait PAS DU TOUT (bare `/voice/analysis`, sans AUCUN préfixe
 * `/api`) : ce n'est pas seulement une adresse à préserver par précaution,
 * c'est un défaut ACTIF que la migration vers `/api/v1` corrige. Aucun appel
 * mesuré vers la forme bare-root exacte (`/voice/analysis` sans `/api`) —
 * elle reçoit quand même son alias, par symétrie avec les quatre autres.
 *
 * MÊME implémentation que sous `/api/v1` — ce plugin ne réécrit RIEN, il pose
 * les trois en-têtes de dépréciation (`depreciee`, #4274) puis
 * délègue à `voiceAnalysisRoutes`. Le succeseur annoncé est calculé depuis
 * `request.url` (déjà résolu, params compris) plutôt qu'un gabarit `:param` —
 * l'ancienne adresse n'a AUCUN segment `/api` : `/api/v1` + le chemin brut
 * suffit, sans retrait à faire (contrairement à l'alias de `user-deletions.ts`,
 * dont l'ancienne adresse porte déjà un `/api`).
 *
 * @deprecated Chemin de compatibilité, fenêtre de retrait par défaut
 * (`FENETRE_DE_RETRAIT_JOURS`, #4274), ancrée sur `depuis`. Le retrait RÉEL
 * reste gouverné par le compteur d'accès nul (#4275).
 */
export async function voiceAnalysisLegacyAliasRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.addHook(
    'onRequest',
    depreciee({
      depuis: DEPUIS_VOICE_LEGACY,
      successeur: (request) => apiPath(`${request.url}`),
      retraitLe: dateDeRetrait(DEPUIS_VOICE_LEGACY),
    })
  );
  await voiceAnalysisRoutes(fastify);
}
