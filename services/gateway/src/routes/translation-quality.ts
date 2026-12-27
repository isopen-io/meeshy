/**
 * La qualité des traductions, sans contenu (#26319).
 *
 * - `POST /translation-quality` : un geste d'une personne sur une traduction. Le corps
 *   porte la paire de langues, le moteur et le type de contenu, rien d'autre : un champ
 *   en plus est refusé, et personne n'est noté comme auteur du signalement.
 * - `GET /admin/translation-quality` : les nombres par paire, pour l'administration.
 */
import { createHmac } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  TRANSLATION_PAIR_COUNTERS,
  TRANSLATION_QUALITY_SIGNALS,
  TranslationQualityReportSchema,
  type TranslationQualityReport,
} from '@meeshy/shared/types/translation-quality';
import { TRANSLATABLE_CONTENT_KINDS, TRANSLATION_ENGINES } from '@meeshy/shared/utils/translation-display';
import { requireAdminRank } from '../middleware/authorize';
import { TranslationQualityCounters } from '../services/translation-quality/TranslationQualityCounters';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendInternalError, sendSuccess } from '../utils/response';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { getCacheStore } from '../services/CacheStore';
import { readerKeySecret } from '../services/posts/readerKey';
import { checkSharedRateLimit, createTranslationQualityRateLimitConfig } from './posts/socialRateLimit';

const logger = enhancedLogger.child({ module: 'routes/translation-quality' });
const onError = (error: unknown) => logger.error('translation quality counters failed', error);

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_SHARE = 30;

/**
 * Une personne ne pèse que `DAILY_SHARE` fois par jour, par signal et par paire : au-delà, le
 * geste est reçu mais ne compte plus. La clé est une empreinte secrète qui s'efface en un jour,
 * hors de la base ; sans Redis, la limite par minute reste seule.
 */
async function withinDailyShare(userId: string, { signal, sourceLanguage, targetLanguage, engine }: TranslationQualityReport): Promise<boolean> {
  const redis = getCacheStore().getNativeClient();
  if (!redis) return true;
  const share = createHmac('sha256', readerKeySecret()).update(['translation-quality', userId, signal, sourceLanguage ?? '', targetLanguage, engine].join(':')).digest('hex');
  return (await checkSharedRateLimit({ redis, key: `translation-quality:day:${share}`, max: DAILY_SHARE, windowMs: DAY_MS })).allowed;
}

const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;

const pairProperties = {
  sourceLanguage: { type: 'string' },
  targetLanguage: { type: 'string' },
  engine: { type: 'string', enum: [...TRANSLATION_ENGINES] },
  kind: { type: 'string', enum: [...TRANSLATABLE_CONTENT_KINDS] },
} as const;
const pairSchema = {
  type: 'object',
  properties: {
    ...pairProperties,
    ...Object.fromEntries(TRANSLATION_PAIR_COUNTERS.map((counter) => [counter, { type: 'integer' }])),
  },
  required: ['sourceLanguage', 'targetLanguage', 'engine', 'kind', ...TRANSLATION_PAIR_COUNTERS],
} as const;

const measuresSchema = {
  type: 'object',
  properties: {
    pairs: { type: 'array', items: pairSchema },
    automaticAccounts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { targetLanguage: { type: 'string' }, accounts: { type: 'integer' } },
        required: ['targetLanguage', 'accounts'],
      },
    },
  },
  required: ['pairs', 'automaticAccounts'],
} as const;

const refusals = { 401: errorResponseSchema, 403: errorResponseSchema, 500: errorResponseSchema } as const;

export async function translationQualityRoutes(fastify: FastifyInstance): Promise<void> {
  const counters = new TranslationQualityCounters(fastify.prisma, onError);

  fastify.post('/translation-quality', {
    onRequest: [fastify.authenticate],
    config: { rateLimit: createTranslationQualityRateLimitConfig() },
    schema: {
      description: 'Signaler une traduction incorrecte, affichée ou quittée : la paire de langues, le moteur et le type de contenu, jamais le texte',
      summary: 'Report how a translation was received, without its content',
      tags: ['translation'],
      body: {
        type: 'object',
        properties: {
          signal: { type: 'string', enum: [...TRANSLATION_QUALITY_SIGNALS] },
          ...pairProperties,
          sourceLanguage: { type: 'string', nullable: true },
        },
        required: ['signal', 'targetLanguage', 'engine', 'kind'],
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: { type: 'object', properties: { counted: { type: 'boolean' } }, required: ['counted'] },
          },
        },
        400: errorResponseSchema,
        429: errorResponseSchema,
        ...refusals,
      },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const report = TranslationQualityReportSchema.safeParse(request.body);
    if (!report.success) return sendBadRequest(reply, 'Signalement de traduction invalide');
    const counted = await withinDailyShare((request as UnifiedAuthRequest).authContext?.userId ?? '', report.data);
    if (counted) await counters.reported(report.data);
    return sendSuccess(reply, { counted });
  });
}

export async function translationQualityAdminRoutes(fastify: FastifyInstance): Promise<void> {
  const counters = new TranslationQualityCounters(fastify.prisma, onError);

  fastify.get<{ Querystring: { days?: number } }>('/translation-quality', {
    onRequest: [fastify.authenticate, requireAdminRank()],
    schema: {
      description: 'Demandes, réussites, échecs, délais, affichages, retours à l’original et signalements par paire de langues ; comptes en traduction automatique par langue',
      summary: 'Get the translation quality counters per language pair',
      tags: ['admin', 'translation'],
      querystring: {
        type: 'object',
        properties: { days: { type: 'integer', minimum: 1, maximum: MAX_DAYS, default: DEFAULT_DAYS } },
      },
      response: {
        200: { type: 'object', properties: { success: { type: 'boolean' }, data: measuresSchema } },
        400: errorResponseSchema,
        ...refusals,
      },
    },
  }, async (request, reply) => {
    try {
      const [pairs, automaticAccounts] = await Promise.all([
        counters.pairs(request.query.days ?? DEFAULT_DAYS),
        counters.automaticAccounts(),
      ]);
      return sendSuccess(reply, { pairs, automaticAccounts });
    } catch (error) {
      onError(error);
      return sendInternalError(reply, 'Les mesures de traduction n’ont pas pu être lues');
    }
  });
}
