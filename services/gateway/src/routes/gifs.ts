import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';

import { isRegisteredUser, type UnifiedAuthRequest } from '../middleware/auth';
import { clientIntegrationsFor } from './integrations';
import { GifProviderError, klipyGifProvider, type GifPage, type GifProvider, type GifQuery } from '../services/gifs/klipyGifs';
import { logWarn } from '../utils/logger';
import { sendBadRequest, sendError, sendForbidden, sendSuccess } from '../utils/response.js';

/**
 * **LA RECHERCHE DE GIF** (#22996) — `GET /gifs/trending` et
 * `GET /gifs/search?q=`, relayées vers KLIPY. Réservées aux comptes inscrits.
 * Le web étant son seul client, le relais lit la clé KLIPY de la plateforme
 * web dans `CLIENT_INTEGRATIONS` (`KLIPY_WEB_API_KEY`) : il n'existe aucune clé
 * sans plateforme. Sans elle, la route répond 503 `GIFS_UNAVAILABLE` : le
 * client dessine un état, jamais une erreur brute. Relais déprécié (#23011).
 */

export const GIF_ERROR_CODES = {
  unavailable: 'GIFS_UNAVAILABLE',
  upstream: 'GIFS_UPSTREAM',
} as const;

const mediaJsonSchema = {
  type: 'object',
  properties: { url: { type: 'string' }, width: { type: 'integer' }, height: { type: 'integer' } },
} as const;

const gifPageResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, title: { type: 'string' }, preview: mediaJsonSchema, full: mediaJsonSchema },
          },
        },
        page: { type: 'integer' },
        hasNext: { type: 'boolean' },
      },
    },
  },
} as const;

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(50).catch(1),
  locale: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).optional().catch(undefined),
});
const searchQuery = pageQuery.extend({ q: z.string().trim().min(1).max(80) });

const gifQueryOf = (parsed: { readonly page?: number | undefined; readonly locale?: string | undefined }): GifQuery => ({
  page: parsed.page ?? 1,
  ...(parsed.locale === undefined ? {} : { locale: parsed.locale }),
});

const rateLimit = {
  max: 60,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  keyGenerator: (request: FastifyRequest) => {
    const userId = request.auth?.userId;
    return userId ? `gifs:${userId}` : `gifs:ip:${request.ip}`;
  },
  errorResponseBuilder: () => ({ success: false, error: 'Trop de requêtes. Veuillez patienter.', statusCode: 429 }),
};

export type GifsRoutesOptions = {
  /** `null` : aucun fournisseur configuré. Défaut : KLIPY si la clé web est posée. */
  readonly provider?: GifProvider | null;
};

export const gifProviderFromEnv = (env: Readonly<Record<string, string | undefined>> = process.env): GifProvider | null => {
  const klipy = clientIntegrationsFor('web', env).klipy;
  return klipy === null ? null : klipyGifProvider({ apiKey: klipy.key });
};

const isRegistered = (request: FastifyRequest): boolean => {
  const authContext = (request as UnifiedAuthRequest).authContext;
  return authContext !== undefined && isRegisteredUser(authContext);
};

export async function gifsRoutes(fastify: FastifyInstance, options: GifsRoutesOptions = {}) {
  const provider = options.provider === undefined ? gifProviderFromEnv() : options.provider;

  const serve = async (request: FastifyRequest, reply: FastifyReply, load: (provider: GifProvider) => Promise<GifPage>) => {
    if (!isRegistered(request)) return sendForbidden(reply, 'Registered user required', { code: 'REGISTERED_USER_REQUIRED' });
    if (provider === null) return sendError(reply, 503, 'GIF search is not configured', { code: GIF_ERROR_CODES.unavailable });
    try {
      const page = await load(provider);
      reply.header('Cache-Control', 'private, max-age=300');
      return sendSuccess(reply, page);
    } catch (error) {
      const reason = error instanceof GifProviderError ? error.reason : 'unknown';
      logWarn(fastify.log, `[GET /gifs] provider failed: ${reason}`);
      return sendError(reply, 502, 'GIF provider unavailable', { code: GIF_ERROR_CODES.upstream });
    }
  };

  fastify.get(
    '/trending',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit },
      schema: {
        description: 'Les GIF en tendance, relayés depuis KLIPY (#22996).',
        tags: ['gifs'],
        summary: 'Trending GIFs',
        response: { 200: gifPageResponseSchema, 400: errorResponseSchema, 401: errorResponseSchema, 403: errorResponseSchema, 429: errorResponseSchema, 502: errorResponseSchema, 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const query = gifQueryOf(pageQuery.parse(request.query ?? {}));
      return serve(request, reply, (gifs) => gifs.trending(query));
    },
  );

  fastify.get(
    '/search',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit },
      schema: {
        description: 'Recherche de GIF, relayée vers KLIPY (#22996).',
        tags: ['gifs'],
        summary: 'Search GIFs',
        response: { 200: gifPageResponseSchema, 400: errorResponseSchema, 401: errorResponseSchema, 403: errorResponseSchema, 429: errorResponseSchema, 502: errorResponseSchema, 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const query = searchQuery.safeParse(request.query ?? {});
      if (!query.success) return sendBadRequest(reply, 'A search term of 1 to 80 characters is required', { code: 'INVALID_QUERY' });
      const search = { ...gifQueryOf(query.data), q: query.data.q };
      return serve(request, reply, (gifs) => gifs.search(search));
    },
  );
}
