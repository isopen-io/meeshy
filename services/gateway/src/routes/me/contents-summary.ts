/**
 * `GET /users/me/contents/summary` — les trois comptes de « Mes contenus »
 * (#19398) : messages favoris, publications enregistrées, packs de « Mes packs », en UN
 * appel plutôt qu'une pagination par liste à chaque ouverture de la fiche.
 *
 * De SOI seulement : l'identité vient du jeton, jamais de la requête, et la
 * route n'ajoute aucun champ à une fiche d'autrui. Chaque compte lit la source
 * même de sa liste (`StarredMessagesReader.count`, `PostFeedService.countBookmarks`,
 * `countMyPacks` sur les vitrines de `GET /packs/shop`) : un compte qui dérive de sa liste affiche 112 là où
 * l'écran en rend 109. Une lecture qui échoue rend 500 — jamais un zéro qui
 * ferait croire à une liste vide.
 *
 * Revalidée à chaque lecture (`private, no-cache` + ETag, 304).
 *
 * Les MÊMES lecteurs servent `GET /users/me/stats` (`starredMessagesCount`,
 * `bookmarksCount`, `packsCount`), les clés que l'iOS lit déjà (#19470) :
 * `defaultContentsSummaryReaders` et `readContentsSummary` sont le site unique.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import type { MeContentsSummary } from '@meeshy/shared/types/me-contents-summary';

import { isRegisteredUser, type UnifiedAuthRequest } from '../../middleware/auth';
import { PostFeedService } from '../../services/PostFeedService';
import { StarredMessagesReader } from '../../services/messaging/messageStars/StarredMessagesReader';
import { startupPackIndex, type PackIndex } from '../../services/packs/PackIndex';
import { countMyPacks } from '../../services/packs/myPacksCount';
import { defaultShopCatalogs } from '../packs-shop';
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

export function defaultContentsSummaryReaders(
  fastify: FastifyInstance,
  options: Pick<MeContentsSummaryRoutesOptions, 'index' | 'now'> = {},
): ContentsSummaryReaders {
  const catalogs = defaultShopCatalogs(fastify, options.index ?? startupPackIndex());
  const starred = new StarredMessagesReader(fastify.prisma, options.now ?? (() => new Date()));
  const posts = new PostFeedService(fastify.prisma, getCacheStore());
  return {
    starredMessages: (userId) => starred.count(userId),
    bookmarkedPosts: (userId) => posts.countBookmarks(userId),
    ownedPacks: (userId) => countMyPacks({ catalogs, userId }),
  };
}

export async function readContentsSummary(readers: ContentsSummaryReaders, userId: string): Promise<MeContentsSummary> {
  const [starredMessages, bookmarkedPosts, ownedPacks] = await Promise.all([
    readers.starredMessages(userId),
    readers.bookmarkedPosts(userId),
    readers.ownedPacks(userId),
  ]);
  return { starredMessages, bookmarkedPosts, ownedPacks };
}

function registeredReaderId(request: FastifyRequest): string | null {
  const authContext = (request as UnifiedAuthRequest).authContext;
  if (!authContext || !isRegisteredUser(authContext)) return null;
  return authContext.registeredUser?.id ?? null;
}

export async function meContentsSummaryRoutes(fastify: FastifyInstance, options: MeContentsSummaryRoutesOptions = {}) {
  const readers = options.readers ?? defaultContentsSummaryReaders(fastify, options);

  fastify.get(
    '/me/contents/summary',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'Les trois comptes de « Mes contenus » du titulaire (#19398) : messages favoris, publications ' +
          'enregistrées, packs installés (« Mes packs ») — chacun égal au nombre d’éléments que sa liste rendrait au même instant. ' +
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
        const summary = await readContentsSummary(readers, userId);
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
