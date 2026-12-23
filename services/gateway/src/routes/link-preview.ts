import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';

import { isRegisteredUser, type UnifiedAuthRequest } from '../middleware/auth';
import { getCacheStore } from '../services/CacheStore';
import { createLinkPreviewCache } from '../services/linkPreview/linkPreviewCache';
import { createLinkPreviewService, type LinkPreviewReader } from '../services/linkPreview/LinkPreviewService';
import { MAX_TARGET_URL_LENGTH, webUrlOf } from '../services/linkPreview/publicTarget';
import { loadLinkPreviewEnabled } from '../utils/link-preview-preference';
import { sendBadRequest, sendForbidden, sendSuccess } from '../utils/response';

const nullableString = { type: ['string', 'null'] } as const;

const linkPreviewResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: ['object', 'null'],
      properties: {
        title: nullableString,
        description: nullableString,
        siteName: nullableString,
        image: {
          type: ['object', 'null'],
          properties: { data: { type: 'string' }, width: { type: 'integer' }, height: { type: 'integer' } },
          required: ['data', 'width', 'height'],
        },
      },
      required: ['title', 'description', 'siteName', 'image'],
    },
  },
} as const;

const rateLimit = {
  max: 30,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => {
    const userId = (request as UnifiedAuthRequest).authContext?.userId;
    return userId ? `link-preview:${userId}` : `link-preview:ip:${request.ip}`;
  },
  errorResponseBuilder: () => ({ success: false, error: 'Trop de requêtes. Veuillez patienter.', statusCode: 429 }),
};

export type LinkPreviewRoutesOptions = { readonly service?: LinkPreviewReader };

const registeredUserIdOf = (request: FastifyRequest): string | null => {
  const authContext = (request as UnifiedAuthRequest).authContext;
  return authContext !== undefined && isRegisteredUser(authContext) ? authContext.userId : null;
};

/**
 * **L'APERÇU D'UN SITE EXTERNE** (#25968). La passerelle lit la page à la place du
 * lecteur, dont l'adresse et les cookies ne quittent pas Meeshy. `data: null`
 * couvre TOUT ce qui n'a pas donné d'aperçu, refus de sécurité compris : dire
 * pourquoi ferait de la route un sondeur du réseau interne.
 */
export async function linkPreviewRoutes(fastify: FastifyInstance, options: LinkPreviewRoutesOptions = {}) {
  const service = options.service ?? createLinkPreviewService({ cache: createLinkPreviewCache(getCacheStore()) });

  fastify.get<{ Querystring: { url: string } }>(
    '/link-preview',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit },
      schema: {
        description: "L'aperçu Open Graph d'un site externe, lu par la passerelle (#25968). `data: null` quand rien n'est lisible.",
        tags: ['app'],
        summary: 'External link preview',
        querystring: {
          type: 'object',
          properties: { url: { type: 'string', minLength: 1, maxLength: MAX_TARGET_URL_LENGTH } },
          required: ['url'],
        },
        response: {
          200: linkPreviewResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          429: errorResponseSchema,
        },
      },
    },
    async (request, reply: FastifyReply) => {
      const userId = registeredUserIdOf(request);
      if (userId === null) return sendForbidden(reply, 'Registered user required', { code: 'REGISTERED_USER_REQUIRED' });
      const url = webUrlOf(request.query.url);
      if (url === null) return sendBadRequest(reply, 'A web address (http or https) is required', { code: 'INVALID_URL' });
      reply.header('cache-control', 'private, no-store');
      const enabled = await loadLinkPreviewEnabled(fastify.prisma, userId).catch(() => false);
      return sendSuccess(reply, enabled ? await service.preview(userId, url) : null);
    },
  );
}
