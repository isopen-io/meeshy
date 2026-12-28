import { FastifyInstance, FastifyRequest, FastifyReply, preValidationHookHandler } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { z } from 'zod';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { PostAudioService } from '../../services/posts/PostAudioService';
import { admitCommentThread } from '../../services/posts/commentThreadGate';
import { voiceCloningAllowedFor } from '../../services/voice-cloning-gate';
import { voiceConsentOfSender } from '../../services/message-translation/voiceConsentOfSender';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { sendSuccess, sendUnauthorized, sendForbidden, sendBadRequest, sendNotFound, sendInternalError } from '../../utils/response';
import { createSocialTranslateRateLimitConfig } from './socialRateLimit';
import type { CommentParams, MobileTranscription } from './types';

const TranscribeCommentVoiceSchema = z.object({ force: z.boolean().optional() }).strict();

const PENDING_TTL_MS = 5 * 60_000;

type StoredSegment = { readonly text?: unknown; readonly startMs?: unknown; readonly endMs?: unknown };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function millisecondsToSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value / 1000 : undefined;
}

/**
 * La transcription déjà gravée, remise au pipeline sous la graphie du fil
 * (secondes) : le traducteur saute alors Whisper et ne refait que les pistes.
 */
function storedTranscriptionAsMobile(stored: unknown): MobileTranscription | null {
  const transcription = record(stored);
  const text = typeof transcription?.text === 'string' ? transcription.text.trim() : '';
  const language = typeof transcription?.language === 'string' ? transcription.language : '';
  if (!transcription || text.length === 0 || language.length === 0) return null;
  const segments = Array.isArray(transcription.segments) ? transcription.segments as StoredSegment[] : [];
  return {
    text,
    language,
    ...(typeof transcription.confidence === 'number' ? { confidence: transcription.confidence } : {}),
    segments: segments
      .filter((segment) => typeof segment?.text === 'string')
      .map((segment) => ({
        text: segment.text as string,
        start: millisecondsToSeconds(segment.startMs),
        end: millisecondsToSeconds(segment.endMs),
      })),
  };
}

function audioService(): PostAudioService | null {
  try {
    return PostAudioService.shared;
  } catch {
    return null;
  }
}

type CommentTracks = { readonly any: boolean; readonly cloned: boolean };

function translatedTracks(translations: unknown): CommentTracks {
  const tracks = Object.values(record(translations) ?? {}).map(record);
  return { any: tracks.length > 0, cloned: tracks.some((track) => track?.cloned === true) };
}

/**
 * #24200 — le vocal d'un commentaire se fait transcrire À LA DEMANDE, comme
 * celui d'un message (`POST /attachments/:id/transcribe`). Le pipeline ne
 * partait qu'à la création : un vocal publié avant #24137, ou dont le
 * traitement avait échoué, restait sans transcription — donc sans drapeau de
 * langue ni lecture par segment. Le résultat arrive par `comment:media-updated`.
 *
 * La voix clonée est celle de l'AUTEUR du commentaire (garde d'âge #17309),
 * jamais celle du lecteur qui demande.
 */
export function registerCommentVoiceRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: preValidationHookHandler,
  pending: Map<string, number> = new Map(),
): void {
  fastify.post('/posts/:postId/comments/:commentId/transcribe', {
    preValidation: [requiredAuth],
    config: { rateLimit: createSocialTranslateRateLimitConfig() },
  }, async (request: FastifyRequest<{ Params: CommentParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const parsed = TranscribeCommentVoiceSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid request', { code: 'VALIDATION_ERROR' });
      }

      const { commentId } = request.params;
      const thread = await admitCommentThread(prisma, commentId, authContext.registeredUser.id, 'read');
      if (!thread) {
        return sendNotFound(reply, 'Comment not found', { code: 'COMMENT_NOT_FOUND' });
      }

      const voice = await prisma.postMedia.findFirst({
        where: { commentId, mimeType: { startsWith: 'audio/' } },
        select: { id: true, fileUrl: true, duration: true, transcription: true, translations: true },
        orderBy: { order: 'asc' },
      });
      if (!voice) {
        return sendNotFound(reply, 'This comment has no voice', { code: 'COMMENT_VOICE_NOT_FOUND' });
      }

      const transcribed = storedTranscriptionAsMobile(voice.transcription);
      const tracks = translatedTracks(voice.translations);
      // #26323 — une piste clonée ne se ressert plus dès que l'auteur a retiré son accord.
      const servable = tracks.any && (!tracks.cloned || await voiceCloningAllowedFor(prisma, [thread.authorId]));
      if (transcribed && servable && !parsed.data.force) {
        return sendSuccess(reply, { status: 'completed', mediaId: voice.id });
      }

      // Sans l'accord de l'auteur, le service n'enverrait rien : répondre « en cours » ferait attendre pour toujours.
      const { authorId } = thread;
      const consent = authorId ? await voiceConsentOfSender(prisma, { id: authorId, isGuest: false }) : null;
      if (!authorId || consent === null) {
        return sendForbidden(reply, 'The author has not allowed voice transcription', { code: 'AUDIO_TRANSCRIPTION_NOT_ENABLED' });
      }
      // Même attente sans fin quand l'auteur a coupé les voix traduites : la transcription est tout ce qui viendra.
      if (transcribed && !consent.translatedAudio && !parsed.data.force) {
        return sendSuccess(reply, { status: 'completed', mediaId: voice.id });
      }

      const now = Date.now();
      const since = pending.get(voice.id);
      if (since !== undefined && now - since < PENDING_TTL_MS) {
        return sendSuccess(reply, { status: 'processing', mediaId: voice.id });
      }
      pending.set(voice.id, now);

      const service = audioService();
      if (!service) {
        pending.delete(voice.id);
        return sendInternalError(reply, 'Audio pipeline unavailable', { code: 'AUDIO_PIPELINE_UNAVAILABLE' });
      }
      service.processPostAudio({
        postId: thread.postId,
        postMediaId: voice.id,
        fileUrl: voice.fileUrl,
        authorId,
        ...(voice.duration === null || voice.duration === undefined ? {} : { durationMs: voice.duration }),
        ...(transcribed ? { mobileTranscription: transcribed } : {}),
      }).catch((err: unknown) => {
        pending.delete(voice.id);
        enhancedLogger.warn('[POST comments/:commentId/transcribe]: pipeline enqueue failed', { err });
      });

      return sendSuccess(reply, { status: 'processing', mediaId: voice.id });
    } catch (error) {
      enhancedLogger.error('[POST comments/:commentId/transcribe]', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });
}
