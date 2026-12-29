/**
 * Les demandes de traduction et de transcription qui durent (#26312).
 *
 * - `POST /translation-requests` : demander un contenu dans une langue. Redemander
 *   la même chose rend la même demande, sans relancer de travail.
 *   `targets` à la place de `target` demande jusqu'à vingt contenus à la fois (C19) :
 *   chacun garde son idempotence, son crédit, son refus et son jeton de débit.
 * - `GET /translation-requests` : ce que la personne a demandé, à jour. C'est ce
 *   qu'une app lit à son retour ; entre-temps, `translation:request-updated` lui
 *   arrive à elle seule. Une liste inchangée se relit en 304 (#26647) : la route ne
 *   pose ni `ETag` ni `Cache-Control`, `conditionalGetOnSend` valide les octets servis.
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
  TRANSLATION_REQUEST_BATCH_MAX,
  TranslationRequestBatchInputSchema,
  TranslationRequestInputSchema,
  type TranslationRequestBatchEntry,
  type TranslationRequest,
  type TranslationTarget,
} from '@meeshy/shared/types/translation-request';
import { TRANSLATION_ENGINES } from '@meeshy/shared/utils/translation-display';
import { isRegisteredUser, type UnifiedAuthRequest } from '../middleware/auth';
import { creditTranslationRequest, lazyTranslationRequestEngagement } from '../services/messaging/translationRequestCredit';
import { TranslationRequestService } from '../services/translation-requests/TranslationRequestService';
import { TranslationQualityCounters } from '../services/translation-quality/TranslationQualityCounters';
import { translationLauncher } from '../services/translation-requests/launchTranslation';
import { listenToPipeline } from '../services/translation-requests/pipelineSignals';
import type { RequestRefusal } from '../services/translation-requests/requestedContent';
import { guardedInterval } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendError, sendForbidden, sendInternalError, sendSuccess } from '../utils/response';
import { broadcastToUser } from '../utils/socket-broadcast';
import { createTranslationRequestsReadRateLimitConfig } from './posts/socialRateLimit';
import { translationTargetTokens } from './translation-request-tokens';

const logger = enhancedLogger.child({ module: 'routes/translation-requests' });

const SWEEP_EVERY_MS = 5 * 60 * 1000;

const targetSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: [...TRANSLATION_TARGET_KINDS] },
    id: { type: 'string' },
    part: { type: 'string' },
  },
  required: ['kind', 'id'],
} as const;

const requestSchema = {
  type: 'object',
  properties: {
    target: targetSchema,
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

const batchEntrySchema = {
  type: 'object',
  properties: {
    target: targetSchema,
    request: requestSchema,
    refusal: {
      type: 'object',
      properties: { status: { type: 'integer' }, code: { type: 'string' } },
      required: ['status', 'code'],
    },
  },
  required: ['target'],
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

type Answer =
  | { readonly request: TranslationRequest }
  | { readonly refusal: { readonly status: number; readonly code: string }; readonly error: string };

const TOO_MANY_REQUESTS = 'Trop de demandes de traduction (social/translate). Veuillez patienter.';
const NOT_SAVED = 'La demande de traduction n’a pas pu être enregistrée';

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

  const tokens = translationTargetTokens(fastify);

  const answerFor = async (userId: string, target: TranslationTarget, targetLanguage: string): Promise<Answer> => {
    try {
      const outcome = await requests.request(userId, { target, targetLanguage });
      if (outcome.accepted === false) {
        const { status, error } = REFUSED[outcome.refusal];
        return { refusal: { status, code: codeOf(outcome.refusal) }, error };
      }
      if (outcome.isNew) creditTranslationRequest({ engagement, requester: { userId }, onError });
      return { request: outcome.request };
    } catch (error) {
      onError(error);
      return { refusal: { status: 500, code: 'INTERNAL_ERROR' }, error: NOT_SAVED };
    }
  };

  fastify.post('/translation-requests', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Demander un contenu (`target`), ou jusqu’à vingt (`targets`), dans une langue ; la demande survit à la fermeture de l’app. Un lot rend, dans l’ordre, la demande ou le refus de chaque contenu.',
      summary: 'Request a translation or a transcription',
      tags: ['translation'],
      body: {
        type: 'object',
        properties: {
          target: { type: 'object', additionalProperties: true },
          targets: { type: 'array', minItems: 1, maxItems: TRANSLATION_REQUEST_BATCH_MAX, items: { type: 'object', additionalProperties: true } },
          targetLanguage: { type: 'string' },
        },
        required: ['targetLanguage'],
      },
      response: { 200: envelope({ anyOf: [requestSchema, { type: 'array', items: batchEntrySchema }] }), ...refusals },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = accountOf(request);
    if (!userId) return refuseGuest(reply);
    const single = TranslationRequestInputSchema.safeParse(request.body);
    const batch = TranslationRequestBatchInputSchema.safeParse(request.body);
    if (!single.success && !batch.success) return sendBadRequest(reply, 'Demande de traduction invalide');

    const targets = batch.success ? batch.data.targets : single.success ? [single.data.target] : [];
    const { admitted, retryAfter } = await tokens.take(userId, targets.length);
    if (retryAfter !== null) reply.header('retry-after', String(retryAfter));
    if (admitted === 0) return sendError(reply, 429, TOO_MANY_REQUESTS, { code: 'RATE_LIMITED' });

    if (single.success) {
      const answer = await answerFor(userId, single.data.target, single.data.targetLanguage);
      if ('request' in answer) return sendSuccess(reply, answer.request);
      if (answer.refusal.status === 500) return sendInternalError(reply, NOT_SAVED);
      return sendError(reply, answer.refusal.status, answer.error, { code: answer.refusal.code });
    }

    const { targetLanguage } = batch.data!;
    const entries = await Promise.all(targets.map(async (target, index): Promise<TranslationRequestBatchEntry> => {
      if (index >= admitted) return { target, refusal: { status: 429, code: 'RATE_LIMITED' } };
      const answer = await answerFor(userId, target, targetLanguage);
      return 'request' in answer ? { target, request: answer.request } : { target, refusal: answer.refusal };
    }));
    return sendSuccess(reply, entries);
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
      return sendSuccess(reply, await requests.list(userId));
    } catch (error) {
      onError(error);
      return sendInternalError(reply, 'Vos traductions n’ont pas pu être relues');
    }
  });
}
