/**
 * LES ÉDITEURS DE PACKS — `/publishers` (#16274).
 *
 *   - `GET /publishers/me`     l'éditeur du compte connecté (`null` s'il n'en a pas encore) ;
 *   - `GET /publishers/admin`  tous les éditeurs AVEC leur compte propriétaire (BIGBOSS/ADMIN seulement) ;
 *   - `GET /publishers/:slug`  un éditeur tel que la boutique le montre : nom de boutique, jamais le compte ;
 *   - `GET /publishers/:slug/page`  la page éditeur (#16433) : l'identité de boutique ET le profil Meeshy qui l'édite ;
 *   - `GET /publishers/:slug/shops` ses boutiques (#24020) : stickers, décorations, achievements, avec leurs exemples.
 *
 * Le nom, le site et le logo s'écrivent toujours par `PUT /lens/partners/me`
 * (#11327), chemin gardé pour les clients publiés. Au montage, l'éditeur
 * « Meeshy » est lié au compte officiel configuré (`MEESHY_OFFICIAL_ACCOUNT_ID`).
 * La loi vit dans `services/packs/PackPublishers.ts`. Comptes INSCRITS seulement.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PACK_PUBLISHER_LIMITS } from '@meeshy/shared/types/pack-publisher';
import { PUBLISHER_SHOPS, PUBLISHER_SHOP_EXAMPLE_LIMITS, parsePublisherShopFilter } from '@meeshy/shared/types/publisher-shops';

import { type UnifiedAuthRequest } from '../middleware/auth';
import { requireAdminRank } from '../middleware/authorize';
import { publisherPagePublishers, type PackPublishers } from '../services/packs/PackPublishers';
import { startupPackIndex, startupStickerPackRevisions, resolvePackAssetsDir, type PackIndex } from '../services/packs/PackIndex';
import type { ShopCatalogs } from '../services/packs/myPacksCount';
import { defaultPackExamples, publisherShops, type PackExamplesSource } from '../services/packs/publisherShops';
import { PACK_ASSET_PATH } from '../services/packs/gloryFramePackSpec';
import { stickerPackItem } from '../services/packs/stickerPackSpec';
import { communityStickerPackRevisions, layeredStickerPackRevisions, storeManifestReader } from '../services/stickers/StickerPackRevisions';
import { aliasedPackSuccessors, startupStickerPackAliases } from '../services/stickers/stickerPackAliases';
import { defaultShopCatalogs, servedShopPacks } from './packs-shop';
import { logError, logWarn } from '../utils/logger';
import { sendNotFound, sendSuccess } from '../utils/response.js';
import { PACK_ERRORS, packEnvelope, packPublisherJsonSchema, packRouteGuard } from './pack-routes';

export const PACK_PUBLISHER_NOT_FOUND = 'PUBLISHER_NOT_FOUND';

/** Ce que lisent les boutiques d'un créateur (#24020) ; absent = la vitrine unique et les packs du dépôt, construits à la première lecture. */
export type PublisherShopsOptions = { readonly catalogs: ShopCatalogs; readonly index: PackIndex; readonly examples: PackExamplesSource };

export type PackPublisherRoutesOptions = { readonly publishers?: PackPublishers; readonly shops?: PublisherShopsOptions };

/** Les sources par défaut : la vitrine unique, les versions des packs de stickers (officielles puis tierces), les contrats du magasin. */
function defaultPublisherShops(fastify: FastifyInstance): PublisherShopsOptions {
  const index = startupPackIndex();
  const read = storeManifestReader(resolvePackAssetsDir());
  return {
    index,
    catalogs: defaultShopCatalogs(fastify, index),
    examples: defaultPackExamples({
      index,
      revisions: layeredStickerPackRevisions({ shelf: index, official: startupStickerPackRevisions(), community: communityStickerPackRevisions({ prisma: fastify.prisma }) }),
      successorsOf: aliasedPackSuccessors(() => startupStickerPackAliases().table),
      readStore: read,
      legacyStickerItems: async (slug) => {
        const row = await fastify.prisma.stickerPack.findUnique({
          where: { slug },
          include: { items: { orderBy: { position: 'asc' }, take: PUBLISHER_SHOP_EXAMPLE_LIMITS.max } },
        });
        if (row === null || row.status !== 'approved') return [];
        return row.items.map((item) => {
          const served = stickerPackItem(item, row.status);
          return { key: served.key, fileUrl: served.asset === undefined ? served.fileUrl : `${PACK_ASSET_PATH}/${served.asset.src}` };
        });
      },
      communityAppearance: async (domain, slug) => {
        if (domain !== 'banner' && domain !== 'avatar-ring' && domain !== 'banner-frame') return null;
        const row = await fastify.prisma.communityAppearancePack.findUnique({
          where: { domain_slug: { domain, slug } },
          select: { status: true, itemKeys: true, contractSrc: true, contractBytes: true, contractSha256: true },
        });
        if (row === null || row.status !== 'approved') return null;
        return { keys: row.itemKeys, contract: { src: row.contractSrc, bytes: row.contractBytes, sha256: row.contractSha256 } };
      },
    }),
  };
}

const nullableString = { type: 'string', nullable: true } as const;

const adminViewJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    slug: nullableString,
    displayName: { type: 'string' },
    verified: { type: 'boolean' },
    verifiedAt: nullableString,
    official: { type: 'boolean' },
    createdAt: nullableString,
    nameDisputedAt: nullableString,
    owner: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' }, username: nullableString } },
  },
} as const;

const publisherPageJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['publisher', 'owner', 'website'],
  properties: {
    publisher: packPublisherJsonSchema,
    owner: {
      type: 'object',
      nullable: true,
      additionalProperties: false,
      required: ['id', 'username', 'displayName', 'avatar'],
      properties: { id: { type: 'string' }, username: { type: 'string' }, displayName: nullableString, avatar: nullableString },
    },
    website: nullableString,
  },
} as const;

/** La page nomme un compte : 30 lectures par minute et par lecteur, de quoi parcourir une boutique, pas la moissonner. */
const pageRateLimit = {
  max: 30,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => {
    const viewer = (request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`;
    return `publishers:page:${viewer}`;
  },
  errorResponseBuilder: () => ({ success: false, error: 'Trop de pages éditeur demandées. Patientez avant de réessayer.', code: 'RATE_LIMITED', statusCode: 429 }),
};

const shopExampleJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'image'],
  properties: { key: { type: 'string' }, image: { type: 'string', nullable: true } },
} as const;

const packAssetRefJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['src', 'bytes', 'sha256'],
  properties: { src: { type: 'string' }, bytes: { type: 'number' }, sha256: { type: 'string' } },
} as const;

/** Un pack garde le résumé que sert la vitrine unique (`GET /packs/shop`), plus ses exemples. */
const publisherShopsJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['publisher', 'shops'],
  properties: {
    publisher: packPublisherJsonSchema,
    shops: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['shop', 'packs'],
        properties: {
          shop: { type: 'string', enum: [...PUBLISHER_SHOPS] },
          packs: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: true,
              required: ['domain', 'slug', 'installed', 'examples'],
              properties: {
                domain: { type: 'string' },
                slug: { type: 'string' },
                installed: { type: 'boolean' },
                removable: { type: 'boolean' },
                examples: { type: 'array', maxItems: PUBLISHER_SHOP_EXAMPLE_LIMITS.max, items: shopExampleJsonSchema },
                contract: packAssetRefJsonSchema,
              },
            },
          },
        },
      },
    },
  },
} as const;

/** Les boutiques relisent toute la vitrine : 60 lectures par minute et par lecteur. */
const shopsRateLimit = {
  ...pageRateLimit,
  max: 60,
  keyGenerator: (request: FastifyRequest) => {
    const viewer = (request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`;
    return `publishers:shops:${viewer}`;
  },
  errorResponseBuilder: () => ({ success: false, error: 'Trop de boutiques demandées. Patientez avant de réessayer.', code: 'RATE_LIMITED', statusCode: 429 }),
};

const slugParamsJsonSchema = {
  type: 'object',
  required: ['slug'],
  properties: { slug: { type: 'string', pattern: '^[a-z0-9-]+$', maxLength: PACK_PUBLISHER_LIMITS.maxSlugLength } },
} as const;

export async function packPublisherRoutes(fastify: FastifyInstance, options: PackPublisherRoutesOptions = {}) {
  const publishers = options.publishers ?? publisherPagePublishers(fastify.prisma);
  const guard = packRouteGuard(fastify, { internalErrorMessage: 'Error handling pack publishers' });
  let shopSources: PublisherShopsOptions | undefined = options.shops;
  const shops = (): PublisherShopsOptions => (shopSources ??= defaultPublisherShops(fastify));
  const tags = ['packs'];

  if (options.publishers === undefined) {
    publishers
      .ensureOfficial()
      .then((outcome) => {
        if (outcome !== 'linked') logWarn(fastify.log, `[publishers] l'éditeur Meeshy n'est lié à aucun compte officiel : ${outcome}`);
      })
      .catch((error: unknown) => logError(fastify.log, '[publishers] liaison de l’éditeur Meeshy impossible', error));
  }

  fastify.get(
    '/me',
    {
      onRequest: [fastify.authenticate],
      schema: { description: 'L’éditeur du compte connecté (#16274), `null` s’il n’a encore rien proposé.', tags, summary: 'Get my publisher', response: { 200: packEnvelope({ ...packPublisherJsonSchema, nullable: true }), ...PACK_ERRORS } },
    },
    guard('[GET /publishers/me]', async (_request, reply, viewer) => sendSuccess(reply, await publishers.own(viewer.userId))),
  );

  fastify.get(
    '/admin',
    {
      onRequest: [fastify.authenticate, requireAdminRank()],
      schema: {
        description: 'Tous les éditeurs avec leur compte propriétaire et son nom d’utilisateur (#16274, BIGBOSS/ADMIN) — ce que la boutique ne montre jamais.',
        tags: [...tags, 'admin'],
        summary: 'List pack publishers with their owner account',
        response: { 200: packEnvelope({ type: 'array', items: adminViewJsonSchema }), ...PACK_ERRORS },
      },
    },
    guard('[GET /publishers/admin]', async (_request, reply) => sendSuccess(reply, await publishers.adminList())),
  );

  fastify.get<{ Params: { slug: string } }>(
    '/:slug',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Un éditeur tel que la boutique le montre (#16274) : son adresse et son nom de boutique, jamais le compte qui le possède.',
        tags,
        summary: 'Get a pack publisher',
        params: slugParamsJsonSchema,
        response: { 200: packEnvelope(packPublisherJsonSchema), ...PACK_ERRORS },
      },
    },
    guard('[GET /publishers/:slug]', async (request, reply) => {
      const publisher = await publishers.bySlug((request.params as { slug: string }).slug);
      if (publisher === null) return sendNotFound(reply, 'No publisher under this address', { code: PACK_PUBLISHER_NOT_FOUND });
      return sendSuccess(reply, publisher);
    }),
  );

  fastify.get<{ Params: { slug: string } }>(
    '/:slug/page',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: pageRateLimit },
      schema: {
        description: 'La page d’un éditeur (#16433) : son identité de boutique, son site et le profil Meeshy qui l’édite — `owner` nul tant que l’éditeur n’a pas choisi de l’afficher (#16440, masqué par défaut, compte officiel exempté), si ce compte n’est plus actif, ou si lui et le lecteur se sont bloqués.',
        tags,
        summary: 'Get a pack publisher page',
        params: slugParamsJsonSchema,
        response: { 200: packEnvelope(publisherPageJsonSchema), ...PACK_ERRORS },
      },
    },
    guard('[GET /publishers/:slug/page]', async (request, reply, viewer) => {
      const page = await publishers.page((request.params as { slug: string }).slug, viewer.userId);
      if (page === null) return sendNotFound(reply, 'No publisher under this address', { code: PACK_PUBLISHER_NOT_FOUND });
      return sendSuccess(reply, page);
    }),
  );

  fastify.get<{ Params: { slug: string }; Querystring: { shops?: string } }>(
    '/:slug/shops',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: shopsRateLimit },
      schema: {
        description:
          'Les boutiques d’un créateur (#24020) : `stickers`, `decorations` (bannière et avatar) et `achievements` (cadres de gloire), présentes SEULEMENT s’il y a des créations ; chaque pack garde le résumé de la vitrine unique (dont `installed` pour le lecteur) et porte de 3 à 7 `examples`. `?shops=` réduit ; une boutique inconnue est ignorée.',
        tags,
        summary: 'Get the shops of a pack publisher',
        params: slugParamsJsonSchema,
        querystring: { type: 'object', properties: { shops: { type: 'string', maxLength: 100 } } },
        response: { 200: packEnvelope(publisherShopsJsonSchema), ...PACK_ERRORS },
      },
    },
    guard('[GET /publishers/:slug/shops]', async (request, reply, viewer) => {
      const publisher = await publishers.bySlug((request.params as { slug: string }).slug);
      if (publisher === null) return sendNotFound(reply, 'No publisher under this address', { code: PACK_PUBLISHER_NOT_FOUND });
      const { catalogs, index, examples } = shops();
      const wanted = parsePublisherShopFilter((request.query as { shops?: string }).shops);
      const served = await publisherShops({ shopPacks: servedShopPacks(catalogs, index), examples }, { publisher, userId: viewer.userId, wanted });
      reply.header('Cache-Control', 'private, no-cache');
      return sendSuccess(reply, served);
    }),
  );
}
