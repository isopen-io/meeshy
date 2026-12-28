import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  RELATION_FEATURE_MIN_LEVEL,
  RELATION_LABEL_LANGUAGES,
  RELATION_LEVEL_LABELS,
  RELATION_LEVEL_PRESENTATION,
} from '@meeshy/shared/utils/relation-levels';
import { RELATION_LEVELS } from '@meeshy/shared/types/relation';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { sendSuccess, sendInternalError } from '../../utils/response';
import { logError } from '../../utils/logger';
import { readRelationLinks } from '../../services/relations/relationLinks';
import { summarizeRelationCircles } from '../../services/relations/circlesSummary';
import { parseTokenSet } from '../../utils/sparse-fieldset';
import { sendWithETag } from '../../utils/etag';
import { thresholdsNow } from '../../services/relations/relationRequestGate';
import { bringServiceEnabled } from '../../services/bring/bringPush';
import { bloodLocationEnabledFor } from '../../services/bloodLocation/bloodLocationFlag';
import { withRelationIdentities } from '../../services/relations/relationIdentities';
import { errorResponses, relationLimiter, relationListLinkSchema } from './shared';

const configView = (viewerId: string) => ({
  levels: RELATION_LEVELS.map((level) => ({
    level,
    labelKey: RELATION_LEVEL_PRESENTATION[level].labelKey,
    icon: RELATION_LEVEL_PRESENTATION[level].icon,
    labels: Object.fromEntries(RELATION_LABEL_LANGUAGES.map((lang) => [lang, RELATION_LEVEL_LABELS[lang][level]])),
  })),
  thresholds: thresholdsNow(),
  features: RELATION_FEATURE_MIN_LEVEL,
  // Le service du Bring est-il allumé sur cette passerelle (#13936) ? Éteint ⇒ aucun bouton Bring.
  // La position du Sang est-elle ouverte à CE compte (#13937 : drapeau ET liste blanche) ? Faux ⇒ aucun écran.
  services: { bring: bringServiceEnabled(), bloodLocation: bloodLocationEnabledFor(viewerId) },
});

const EXPANDABLE = ['identity'] as const;

const countSchema = { type: 'integer', minimum: 0 } as const;

const summarySchema = {
  type: 'object',
  properties: {
    counts: {
      type: 'object',
      properties: { COMMUNITY: countSchema, ACQUAINTANCE: countSchema, FRIEND: countSchema, CLOSE: countSchema, BLOOD: countSchema },
    },
    pendingRequests: countSchema,
  },
} as const;

const configSchema = {
  type: 'object',
  properties: {
    levels: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          level: { type: 'string' },
          labelKey: { type: 'string' },
          icon: { type: 'string' },
          labels: { type: 'object', additionalProperties: { type: 'string' } },
        },
      },
    },
    thresholds: { type: 'object', additionalProperties: true },
    features: { type: 'object', additionalProperties: { type: 'string' } },
    services: { type: 'object', properties: { bring: { type: 'boolean' }, bloodLocation: { type: 'boolean' } } },
  },
} as const;

/**
 * La LECTURE des cercles (#13933) : `GET /relations`, `/relations/config`, `/relations/summary` (#19375) ; `/relations/:userId` est servi par `level.ts` (#13998). Aucune route ne lisait un lien, son niveau ni sa
 * progression — les routes de demande n'exposent que l'état d'une DEMANDE.
 */
export function registerRelationReads(fastify: FastifyInstance): void {
  const reads = relationLimiter(fastify, 'rel:read:u', 120);

  fastify.get('/config', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'Circle levels, their labels in the seven languages, the thresholds and the feature matrix.',
      tags: ['relations'],
      summary: 'Circles config',
      response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: configSchema } }, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => sendSuccess(reply, configView(request.user!.userId)));

  fastify.get('/', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'My circles: every link of at least Acquaintance, with the effective level, what I grant, the progress and the eligibility. `?expand=identity` adds, to each link, the public identity (username, displayName, avatar, avatarRing) — never presence. Beyond 500 links, the closest circles come first and the `X-Relations-Truncated: true` header says the list is cut.',
      tags: ['relations'],
      summary: 'My circles',
      querystring: { type: 'object', properties: { expand: { type: 'string', maxLength: 64 } } },
      response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: relationListLinkSchema } } }, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Querystring: { expand?: string } }>, reply: FastifyReply) => {
    try {
      const { links, truncated } = await readRelationLinks(fastify.prisma, { viewerId: request.user!.userId, now: new Date() });
      if (truncated) reply.header('X-Relations-Truncated', 'true');
      const served = parseTokenSet(request.query.expand, EXPANDABLE).has('identity') ? await withRelationIdentities(fastify.prisma, links) : links;
      if (sendWithETag(request, reply, served)) return reply;
      return sendSuccess(reply, served);
    } catch (error) {
      logError(fastify.log, 'List relations error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/summary', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'How many people I reach in each circle (Community included) and how many received requests await me. An aggregate: no identity, no presence.',
      tags: ['relations'],
      summary: 'My circles, counted',
      response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: summarySchema } }, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const summary = await summarizeRelationCircles(fastify.prisma, { viewerId: request.user!.userId, now: new Date() });
      if (sendWithETag(request, reply, summary)) return reply;
      return sendSuccess(reply, summary);
    } catch (error) {
      logError(fastify.log, 'Summarize relations error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
