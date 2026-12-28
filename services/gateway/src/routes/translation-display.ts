/**
 * Les paires de langues traduites par défaut (#26312).
 *
 * - `GET /translation-display` : ce que lit chaque app à son lancement et à son
 *   retour au premier plan. Une app qui n'obtient pas de réponse garde l'original ; une
 *   liste inchangée se relit en 304 (#26646).
 * - `GET|PUT /admin/translation-display` : ADMIN et BIGBOSS. L'écriture remplace la
 *   liste ENTIÈRE, refuse une liste à moitié lisible, et laisse sa trace.
 *
 * Aucune paire ne se passe en automatique sans l'accord du porteur (#26321).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  MAX_TRANSLATION_DEFAULT_RULES,
  parseTranslationDefaultRules,
} from '@meeshy/shared/types/translation-display-config';
import {
  TRANSLATABLE_CONTENT_KINDS,
  TRANSLATION_ENGINES,
  type TranslationDefaultRule,
} from '@meeshy/shared/utils/translation-display';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { requireAdminRank, withAudit } from '../middleware/authorize';
import {
  TRANSLATION_DISPLAY_CONFIG_KEY,
  translationDisplayRulesFor,
} from '../services/translation-display/translationDisplayRules';
import { sendWithETag } from '../utils/etag';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendInternalError, sendSuccess, sendUnauthorized } from '../utils/response';

const logger = enhancedLogger.child({ module: 'routes/translation-display' });

const ruleSchema = {
  type: 'object',
  properties: {
    source: { type: 'string' },
    target: { type: 'string' },
    kind: { type: 'string', enum: [...TRANSLATABLE_CONTENT_KINDS, '*'] },
    engine: { type: 'string', enum: [...TRANSLATION_ENGINES, '*'] },
  },
  required: ['source', 'target', 'kind', 'engine'],
} as const;

/** Le `data` de `GET /translation-display` — partagé avec `GET /me/preferences?include=translation-display` (C20). */
export const translationDisplayDocumentSchema = {
  type: 'object',
  properties: {
    defaultRules: { type: 'array', items: ruleSchema },
    updatedAt: { type: 'string', nullable: true },
  },
  required: ['defaultRules', 'updatedAt'],
} as const;

const documentResponseSchema = {
  type: 'object',
  properties: { success: { type: 'boolean' }, data: translationDisplayDocumentSchema },
} as const;

export async function translationDisplayRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get('/translation-display', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Les paires de langues traduites par défaut ; une liste vide montre partout l’original',
      summary: 'Get the language pairs translated by default',
      tags: ['translation'],
      response: { 200: documentResponseSchema, 401: errorResponseSchema },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const document = await translationDisplayRulesFor(fastify.prisma).document();
    if (sendWithETag(request, reply, document)) return reply;
    return sendSuccess(reply, document);
  });
}

const refusals = { 401: errorResponseSchema, 403: errorResponseSchema, 500: errorResponseSchema } as const;

const spelled = (rules: readonly TranslationDefaultRule[]): string =>
  rules.map((rule) => `${rule.source}>${rule.target}:${rule.kind}:${rule.engine}`).join(', ');

export async function translationDisplayAdminRoutes(fastify: FastifyInstance): Promise<void> {
  const rules = () => translationDisplayRulesFor(fastify.prisma);

  fastify.get('/translation-display', {
    onRequest: [fastify.authenticate, requireAdminRank()],
    schema: {
      description: 'Les paires de langues traduites par défaut, relues en base',
      summary: 'Get the language pairs translated by default (admin)',
      tags: ['admin', 'translation'],
      response: { 200: documentResponseSchema, ...refusals },
    },
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    rules().invalidate();
    return sendSuccess(reply, await rules().document());
  });

  fastify.put<{ Body: { defaultRules?: unknown } }>('/translation-display', {
    onRequest: [fastify.authenticate, requireAdminRank()],
    schema: {
      description: 'Remplace la liste des paires traduites par défaut. Une règle illisible refuse la liste entière (400).',
      summary: 'Replace the language pairs translated by default',
      tags: ['admin', 'translation'],
      body: {
        type: 'object',
        required: ['defaultRules'],
        additionalProperties: false,
        properties: {
          defaultRules: { type: 'array', maxItems: MAX_TRANSLATION_DEFAULT_RULES, items: { type: 'object', additionalProperties: true } },
        },
      },
      response: { 200: documentResponseSchema, 400: errorResponseSchema, ...refusals },
    },
  }, async (request, reply) => {
    const adminId = (request as UnifiedAuthRequest).authContext?.userId;
    if (!adminId) return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });

    const wanted = parseTranslationDefaultRules(request.body?.defaultRules);
    if (!wanted) return sendBadRequest(reply, 'Invalid translation rules', { code: 'INVALID_TRANSLATION_RULES' });

    try {
      rules().invalidate();
      const before = await rules().document();
      const document = await rules().write(wanted, adminId);
      await withAudit(request, {
        action: 'UPDATE_TRANSLATION_DISPLAY',
        entity: 'TranslationDisplayConfig',
        entityId: TRANSLATION_DISPLAY_CONFIG_KEY,
        userId: adminId,
        changes: { defaultRules: { before: spelled(before.defaultRules), after: spelled(document.defaultRules) } },
      });
      return sendSuccess(reply, document);
    } catch (error) {
      logger.error('translation display write failed', { error });
      return sendInternalError(reply, 'Error updating translation rules');
    }
  });
}
