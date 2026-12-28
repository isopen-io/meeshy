/**
 * Les demandes de traduction et de transcription qui durent (#26312).
 *
 * - `POST /translation-requests` : demander un contenu dans une langue. Redemander
 *   la même chose rend la même demande, sans relancer de travail.
 * - `GET /translation-requests` : ce que la personne a demandé, à jour. C'est ce
 *   qu'une app lit à son retour ; entre-temps, `translation:request-updated` lui
 *   arrive à elle seule. Une liste inchangée se relit en 304 (#26647).
 *
 * Réservé aux comptes : un invité garde les anciennes routes, sans mémoire. Aucune
 * réponse ne porte de texte ; la traduction se lit là où se lit le contenu.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  TRANSLATION_FAILURE_CODES,
  TRANSLATION_REQUEST_STATES,
  TRANSLATION_STAGE_KINDS,
  TRANSLATION_STAGE_STATES,
  TRANSLATION_TARGET_KINDS,
  TranslationRequestInputSchema,
} from '@meeshy/shared/types/translation-request';
import { TRANSLATION_ENGINES } from '@meeshy/shared/utils/translation-display';
import { isRegisteredUser, type UnifiedAuthRequest } from '../middleware/auth';
import { creditTranslationRequest, lazyTranslationRequestEngagement } from '../services/messaging/translationRequestCredit';
import { TranslationRequestService } from '../services/translation-requests/TranslationRequestService';
import { TranslationQualityCounters } from '../services/translation-quality/TranslationQualityCounters';
import { translationLauncher } from '../services/translation-requests/launchTranslation';
import { listenToPipeline } from '../services/translation-requests/pipelineSignals';
import type { RequestRefusal } from '../services/translation-requests/requestedContent';
import { sendWithETag } from '../utils/etag';
import { guardedInterval } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendError, sendForbidden, sendInternalError, sendSuccess } from '../utils/response';
import { broadcastToUser } from '../utils/socket-broadcast';
import { createSocialTranslateRateLimitConfig, createTranslationRequestsReadRateLimitConfig } from './posts/socialRateLimit';

const logger = enhancedLogger.child({ module: 'routes/translation-requests' });

const SWEEP_EVERY_MS = 5 * 60 * 1000;

const requestSchema = {
  type: 'object',
  properties: {
    target: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...TRANSLATION_TARGET_KINDS] },
        id: { type: 'string' },
        part: { type: 'string' },
      },
      required: ['kind', 'id'],
    },
    sourceLanguage: { type: 'string', nullable: true },
    targetLanguage: { type: 'string' },
    contentVersion: { type: 'string' },
    engine: { type: 'string', enum: [...TRANSLATION_ENGINES] },
    stages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...TRANSLATION_STAGE_KINDS] },
          state: { type: 'string', enum: [...TRANSLATION_STAGE_STATES] },
          progress: { type: 'number' },
          failure: { type: 'string', enum: [...TRANSLATION_FAILURE_CODES] },
        },
        required: ['kind', 'state'],
      },
    },
    state: { type: 'string', enum: [...TRANSLATION_REQUEST_STATES] },
    failure: { type: 'string', nullable: true },
    requestedAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
  required: ['target', 'sourceLanguage', 'targetLanguage', 'contentVersion', 'engine', 'stages', 'state', 'failure', 'requestedAt', 'updatedAt'],
} as const;

const envelope = (data: object) => ({
  type: 'object',
  properties: { success: { type: 'boolean' }, data },
}) as const;

const refusals = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  422: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
} as const;

/** Un contenu retiré, inconnu ou hors d'atteinte rend la même réponse. */
const REFUSED: Readonly<Record<RequestRefusal, { readonly status: number; readonly error: string }>> = {
  gone: { status: 404, error: 'Contenu introuvable' },
  protected: { status: 403, error: 'Ce contenu est protégé, il ne se traduit pas' },
  encrypted: { status: 403, error: 'Ce contenu est chiffré de bout en bout, il se traduit sur votre appareil' },
  'nothing-to-translate': { status: 422, error: 'Il n’y a rien à traduire dans cette langue' },
  'unsupported-target': { status: 422, error: 'Ce contenu ne se traduit pas' },
  'unsupported-pair': { status: 422, error: 'Cette langue n’est pas encore disponible' },
  'requester-consent-required': { status: 403, error: 'Autorisez d’abord le traitement de la voix dans vos réglages' },
};

const codeOf = (refusal: RequestRefusal): string => `TRANSLATION_${refusal.replaceAll('-', '_').toUpperCase()}`;

/** Le compte qui appelle ; `null` pour un invité. */
const accountOf = (request: FastifyRequest): string | null => {
  const { authContext } = request as UnifiedAuthRequest;
  return authContext && isRegisteredUser(authContext) ? authContext.userId : null;
};

const refuseGuest = (reply: FastifyReply) => sendForbidden(reply, 'Un compte est nécessaire pour retrouver ses traductions');

export async function translationRequestRoutes(fastify: FastifyInstance): Promise<void> {
  const { prisma, translationService } = fastify;
  const onError = (error: unknown) => logger.error('translation request follow-up failed', error);
  const quality = new TranslationQualityCounters(prisma, onError);
  const requests = new TranslationRequestService({
    prisma,
    launch: translationLauncher(prisma, translationService),
    notify: (requesterId, request) => {
      broadcastToUser(fastify, requesterId, SERVER_EVENTS.TRANSLATION_REQUEST_UPDATED, request);
    },
    onError,
    onSettled: (request) => void quality.settled(request),
  });
  const engagement = lazyTranslationRequestEngagement(() => prisma);

  const running: { stop: () => void } = { stop: () => undefined };
  fastify.addHook('onReady', async () => {
    if (!translationService) return;
    const stopListening = listenToPipeline(
      { service: translationService, client: translationService.getZmqClient() },
      (signal) => requests.signal(signal),
      onError,
    );
    const sweep = guardedInterval({ name: 'translation-requests', everyMs: SWEEP_EVERY_MS, run: () => Promise.all([requests.sweep(), quality.forget()]), logger });
    sweep.unref();
    running.stop = () => {
      stopListening();
      clearInterval(sweep);
    };
    await requests.resume().catch(onError);
  });
  fastify.addHook('onClose', async () => running.stop());

  fastify.post('/translation-requests', {
    onRequest: [fastify.authenticate],
    config: { rateLimit: createSocialTranslateRateLimitConfig() },
    schema: {
      description: 'Demander un contenu dans une langue ; la demande survit à la fermeture de l’app',
      summary: 'Request a translation or a transcription',
      tags: ['translation'],
      body: {
        type: 'object',
        properties: {
          target: { type: 'object', additionalProperties: true },
          targetLanguage: { type: 'string' },
        },
        required: ['target', 'targetLanguage'],
      },
      response: { 200: envelope(requestSchema), ...refusals },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = accountOf(request);
    if (!userId) return refuseGuest(reply);
    const input = TranslationRequestInputSchema.safeParse(request.body);
    if (!input.success) return sendBadRequest(reply, 'Demande de traduction invalide');

    try {
      const outcome = await requests.request(userId, input.data);
      if (outcome.accepted === false) {
        const { status, error } = REFUSED[outcome.refusal];
        return sendError(reply, status, error, { code: codeOf(outcome.refusal) });
      }
      if (outcome.isNew) creditTranslationRequest({ engagement, requester: { userId }, onError });
      return sendSuccess(reply, outcome.request);
    } catch (error) {
      onError(error);
      return sendInternalError(reply, 'La demande de traduction n’a pas pu être enregistrée');
    }
  });

  fastify.get('/translation-requests', {
    onRequest: [fastify.authenticate],
    config: { rateLimit: createTranslationRequestsReadRateLimitConfig() },
    schema: {
      description: 'Les traductions demandées par la personne connectée, la plus récente d’abord',
      summary: 'List the translations you requested',
      tags: ['translation'],
      response: { 200: envelope({ type: 'array', items: requestSchema }), ...refusals },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = accountOf(request);
    if (!userId) return refuseGuest(reply);
    try {
      const asked = await requests.list(userId);
      if (sendWithETag(request, reply, asked)) return reply;
      return sendSuccess(reply, asked);
    } catch (error) {
      onError(error);
      return sendInternalError(reply, 'Vos traductions n’ont pas pu être relues');
    }
  });
}
