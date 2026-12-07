/**
 * `GET /users/me/contents/summary` — les trois comptes de « Mes contenus »
 * (#19398) : messages favoris, publications enregistrées, packs possédés, en UN
 * appel plutôt qu'une pagination par liste à chaque ouverture de la fiche.
 *
 * De SOI seulement : l'identité vient du jeton, jamais de la requête, et la
 * route n'ajoute aucun champ à une fiche d'autrui. Chaque compte lit la source
 * même de sa liste (`StarredMessagesReader.count`, `PostFeedService.countBookmarks`,
 * `countOwnedPacks`) : un compte qui dérive de sa liste affiche 112 là où
 * l'écran en rend 109. Une lecture qui échoue rend 500 — jamais un zéro qui
 * ferait croire à une liste vide.
 *
 * Revalidée à chaque lecture (`private, no-cache` + ETag, 304).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import type { MeContentsSummary } from '@meeshy/shared/types/me-contents-summary';

import { isRegisteredUser, type UnifiedAuthRequest } from '../../middleware/auth';
import { PostFeedService } from '../../services/PostFeedService';
import { StarredMessagesReader } from '../../services/messaging/messageStars/StarredMessagesReader';
import { startupPackIndex, type PackIndex } from '../../services/packs/PackIndex';
import { countOwnedPacks } from '../../services/packs/ownedPackCount';
import { getCacheStore } from '../../services/CacheStore';
import { computeETag } from '../../utils/etag';
import { logError } from '../../utils/logger';
import { sendForbidden, sendInternalError, sendSuccess } from '../../utils/response.js';

export type ContentsSummaryReaders = {
  readonly starredMessages: (userId: string) => Promise<number>;
  readonly bookmarkedPosts: (userId: string) => Promise<number>;
  readonly ownedPacks: (userId: string) => Promise<number>;
};

export type MeContentsSummaryRoutesOptions = {
  readonly readers?: ContentsSummaryReaders;
  readonly index?: PackIndex;
  readonly now?: () => Date;
};

const count = { type: 'integer', minimum: 0 } as const;
const summaryResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: { starredMessages: count, bookmarkedPosts: count, ownedPacks: count },
      required: ['starredMessages', 'bookmarkedPosts', 'ownedPacks'],
    },
  },
} as const;

function defaultReaders(fastify: FastifyInstance, options: MeContentsSummaryRoutesOptions): ContentsSummaryReaders {
  const index = options.index ?? startupPackIndex();
  const starred = new StarredMessagesReader(fastify.prisma, options.now ?? (() => new Date()));
  const posts = new PostFeedService(fastify.prisma, getCacheStore());
  return {
    starredMessages: (userId) => starred.count(userId),
    bookmarkedPosts: (userId) => posts.countBookmarks(userId),
    ownedPacks: (userId) => countOwnedPacks({ prisma: fastify.prisma, index, userId }),
  };
}

function registeredReaderId(request: FastifyRequest): string | null {
  const authContext = (request as UnifiedAuthRequest).authContext;
  if (!authContext || !isRegisteredUser(authContext)) return null;
  return authContext.registeredUser?.id ?? null;
}

export async function meContentsSummaryRoutes(fastify: FastifyInstance, options: MeContentsSummaryRoutesOptions = {}) {
  const readers = options.readers ?? defaultReaders(fastify, options);

  fastify.get(
    '/me/contents/summary',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'Les trois comptes de « Mes contenus » du titulaire (#19398) : messages favoris, publications ' +
          'enregistrées, packs possédés — chacun égal au nombre d’éléments que sa liste rendrait au même instant. ' +
          'De soi seulement.',
        tags: ['me'],
        summary: 'My contents summary',
        response: { 200: summaryResponseSchema, 401: errorResponseSchema, 403: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userId = registeredReaderId(request);
      if (!userId) return sendForbidden(reply, 'Registered user required', { code: 'REGISTERED_USER_REQUIRED' });

      try {
        const [starredMessages, bookmarkedPosts, ownedPacks] = await Promise.all([
          readers.starredMessages(userId),
          readers.bookmarkedPosts(userId),
          readers.ownedPacks(userId),
        ]);
        const summary: MeContentsSummary = { starredMessages, bookmarkedPosts, ownedPacks };
        const etag = computeETag(summary);
        reply.header('Cache-Control', 'private, no-cache').header('ETag', etag);
        if (request.headers['if-none-match'] === etag) return reply.status(304).send();
        return sendSuccess(reply, summary);
      } catch (error) {
        logError(fastify.log, '[GET /users/me/contents/summary]', error);
        return sendInternalError(reply, 'Error reading contents summary');
      }
    },
  );
}
