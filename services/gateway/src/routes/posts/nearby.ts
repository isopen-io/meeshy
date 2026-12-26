import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient, Prisma } from '@meeshy/shared/prisma/client';
import { z } from 'zod';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { sendSuccess, sendUnauthorized, sendBadRequest, sendInternalError } from '../../utils/response';
import { NOT_DELETED } from '../../services/posts/postIncludes';
import { postListSelect, withTopComments } from '../../services/posts/topComments';
import { withoutAudienceList } from '../../services/posts/audienceList';
import { withMentions } from '../../services/posts/postReferences';
import { separatedIdsOf, snapshotAuthorNotSeparated } from '../../services/posts/separatedCompanions';
import { readerSeparatedFrom } from '../../services/posts/separatedReader';
import { wireReaderFromRequest, type WireReader } from '../../services/posts/storyEffectsV3';
import { hoistLocationDeep } from '../../services/location/sharedPlace';
import { resolveDensityGridStepDegrees } from '../../services/location/geoDiscoverability';
import { serveDensityCells, type RawDensityCell } from '../../services/location/nearbyDensityCell';
import { loadOwnPlacedPosts, ownPlacedGeoPoint, ownPlacedPostsWithin, withOwnPlacedPosts, type OwnPlacedPostWithin } from '../../services/location/ownPlacedPosts';
import { nearbySearchQuerySchema, nearbySearchRawClause, publicationContains, searchableAuthorIds } from '../../services/location/nearbyPublicationSearch';
import { NEARBY_DENSITY_COUNTED_TYPES, nearbyDensityResponseSchema } from '@meeshy/shared/types/nearby-density';
import { createSocialDiscoveryRateLimitConfig, checkSharedRateLimit, type SharedRateLimitVerdict } from './socialRateLimit';
import { getCacheStore } from '../../services/CacheStore';
import { depreciee } from '../../utils/deprecation';
import { rankedListingPage } from '../../services/social/listingContext';
import { apiPath } from '@meeshy/shared/api/prefix';
import { logError } from '../../utils/logger.js';
import { sendSurfaceSuccess } from '../identity-ref-surfaces';

/**
 * GET /posts/nearby + GET /posts/nearby/density — recherche géospatiale de
 * posts/reels/stories/status découvrables (`Post.geoPoint`/`geoPrecision`,
 * écrits par `PostService.createPost` via `quantizeCoordinate`).
 *
 * Design : docs/superpowers/specs/2026-08-02-post-geolocation-nearby-search-design.md §3
 *
 * INDÉPENDANT de `metadata.location` (badge d'affichage) : ces deux routes ne
 * élisent par `geoPoint`/`geoPrecision`, que toute publication portant un
 * lieu reçoit (au quartier à défaut de précision, #21576). Seules exceptions :
 * les publications du LECTEUR, qu'il retrouve sur SA carte au lieu de leur
 * badge même hors de la découverte (`ownPlacedPosts.ts`).
 */

const METERS_PER_KM = 1000;
// Antipode terrestre (~20 015 km) : au-delà, "à proximité" n'a plus de sens —
// borne haute pour éviter un $geoNear sans limite pratique de rayon.
const MAX_RADIUS_KM = 20000;
// #4147 critere 5 -- un cellSizeKm tres fin sur un grand rayon produit un nombre
// COMBINATOIRE de cellules : la reponse degrade le client (parsing, memoire,
// rendu) sans qu'aucun besoin produit ne le demande. La borne est posee sur ce
// qui est SERVI, la ou le cout devient celui du lecteur.
const MAX_DENSITY_CELLS = 2000;

/**
 * Exportée pour `routes/posts/feed.ts` (#4346, `scope=nearby`) : les bornes
 * (coordonnées, rayon, curseur, limite) sont ÉTENDUES par
 * `NearbyQuerySchema.extend({ scope: z.literal('nearby') })`, jamais
 * recopiées — sans ce partage, un correctif de l'une (ex. `MAX_RADIUS_KM`)
 * dérive silencieusement de l'autre (même leçon que `seed`, feed.ts).
 */
export const NearbyQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(MAX_RADIUS_KM),
  // Offset numérique simple (pas le cursor opaque createdAt+id du feed) : un
  // tri par distance n'a pas de frontière naturelle autre que "combien déjà vus".
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // #24047 — restreint la page aux publications qui contiennent `q`. Facultatif :
  // sans lui, la requête est celle d'avant (`nearbyPublicationSearch.ts`).
  q: nearbySearchQuerySchema,
});

const NearbyDensityQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(MAX_RADIUS_KM),
  cellSizeKm: z.coerce.number().positive(),
});

type RawObjectId = string | { $oid: string };

function extractObjectId(value: RawObjectId): string {
  return typeof value === 'string' ? value : value.$oid;
}

/**
 * Filtre `$geoNear.query` (commande Mongo brute, Extended JSON) : PUBLIC
 * uniquement — une recherche par proximité n'étend jamais l'audience au-delà
 * de ce qu'un post PUBLIC autorise déjà, quel que soit le rayon demandé ni la
 * précision de découvrabilité du post. Exclut aussi le contenu éphémère expiré
 * (STORY/STATUS) et les posts soft-supprimés.
 */
function buildPublicDiscoverableRawQuery(now: Date): Record<string, unknown> {
  return {
    visibility: 'PUBLIC',
    deletedAt: { $exists: false },
    $or: [
      { expiresAt: { $exists: false } },
      { expiresAt: null },
      { expiresAt: { $gt: { $date: now.toISOString() } } },
    ],
  };
}

/** Même filtre que `buildPublicDiscoverableRawQuery`, forme Prisma standard —
 * réappliqué à la relecture (étape 2) en défense en profondeur : la
 * visibilité d'un post pourrait changer entre l'agrégation et la relecture. */
function buildPublicDiscoverablePrismaWhere(now: Date) {
  return {
    visibility: 'PUBLIC' as const,
    deletedAt: NOT_DELETED,
    OR: [
      { expiresAt: { isSet: false } },
      { expiresAt: { equals: null } },
      { expiresAt: { gt: now } },
    ],
  };
}

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

/**
 * Les auteurs qu'un blocage sépare du lecteur, écartés DANS `$geoNear` (#21321) : la
 * densité n'a pas de relecture Prisma où poser le filtre de la liste. `$nin` laisse
 * passer un champ absent ou nul. Un identifiant qui n'est pas un ObjectId n'écarte
 * personne et ferait refuser la commande entière : il ne part pas.
 */
function separatedAuthorsRawQuery(separatedIds: readonly string[]): Record<string, unknown> {
  const oids = separatedIds.filter((id) => OBJECT_ID_HEX.test(id)).map((id) => ({ $oid: id }));
  return oids.length > 0 ? { authorId: { $nin: oids }, snapshotAuthorId: { $nin: oids } } : {};
}

/**
 * `restriction` (#24047) se pose sous `$and`, À CÔTÉ des gardes : elle ne peut
 * que retirer des publications de ce que `$geoNear` élit déjà.
 */
function geoNearStage(
  lat: number,
  lng: number,
  radiusKm: number,
  now: Date,
  separatedIds: readonly string[] = [],
  restriction: Record<string, unknown> | null = null,
) {
  return {
    $geoNear: {
      near: { type: 'Point', coordinates: [lng, lat] },
      distanceField: 'distanceMeters',
      maxDistance: radiusKm * METERS_PER_KM,
      spherical: true,
      query: {
        ...buildPublicDiscoverableRawQuery(now),
        ...separatedAuthorsRawQuery(separatedIds),
        ...(restriction ? { $and: [restriction] } : {}),
      },
    },
  };
}

const typeCountExpr = (type: (typeof NEARBY_DENSITY_COUNTED_TYPES)[number]) => ({ $sum: { $cond: [{ $eq: ['$type', type] }, 1, 0] } });

/** `round(coord / step) * step` — même grille déterministe que
 * `quantizeCoordinate` (services/location/geoDiscoverability.ts). */
function gridCellExpr(coordIndex: 0 | 1, step: number) {
  return {
    $multiply: [
      { $round: [{ $divide: [{ $arrayElemAt: ['$geoPoint.coordinates', coordIndex] }, step] }, 0] },
      step,
    ],
  };
}

type GeoNearRow = { _id: RawObjectId; distanceMeters: number };
type GeoNearAggregateResult = { cursor?: { firstBatch?: GeoNearRow[] } };

type DensityAggregateResult = { cursor?: { firstBatch?: RawDensityCell[] } };

export type NearbyFeedResult = {
  readonly data: unknown[];
  readonly pagination: { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
};

/**
 * Le NOYAU PARTAGÉ entre `GET /posts/nearby` (alias déprécié) et
 * `GET /social/posts?scope=nearby` (#4346, critère 6 de #4149 : « une
 * fusion qui recopie un handler recrée le doublon qu'elle prétend fermer »).
 * `reader` voyage en paramètre plutôt que recalculé ici — les DEUX adresses
 * en ont besoin, chacune depuis SA propre requête.
 */
export async function chargerPostsProches(
  prisma: PrismaClient,
  params: { lat: number; lng: number; radiusKm: number; cursor: number; limit: number; q?: string; viewerUserId: string | undefined },
  reader: WireReader,
): Promise<NearbyFeedResult> {
  const { lat, lng, radiusKm, cursor, limit, q } = params;
  const now = new Date();
  // #16894 — un blocage écarte l'auteur ET ce qui voyage avec ses posts.
  const served = await readerSeparatedFrom(prisma, params.viewerUserId, reader);
  const separatedIds = separatedIdsOf(served);
  // #24047 — sous une recherche, les auteurs séparés sont écartés DANS `$geoNear` :
  // filtrés à la seule relecture, `hasMore` dirait qu'un auteur bloqué a publié `q`.
  const restriction = q === undefined
    ? null
    : nearbySearchRawClause(q, await searchableAuthorIds(prisma, params.viewerUserId, q));

  const command = {
    aggregate: 'Post',
    pipeline: [
      geoNearStage(lat, lng, radiusKm, now, restriction ? separatedIds : [], restriction),
      { $skip: cursor },
      { $limit: limit + 1 },
      { $project: { _id: 1, distanceMeters: 1 } },
    ],
    cursor: {},
  };

  const raw = (await prisma.$runCommandRaw(
    command as unknown as Prisma.InputJsonObject
  )) as unknown as GeoNearAggregateResult;
  const rows = raw.cursor?.firstBatch ?? [];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const orderedIds = pageRows.map((row) => extractObjectId(row._id));
  const distanceById = new Map(pageRows.map((row) => [extractObjectId(row._id), row.distanceMeters]));
  const nextCursor = hasMore ? String(cursor + limit) : null;
  const own = cursor === 0
    ? ownPlacedPostsWithin(await loadOwnPlacedPosts(prisma, params.viewerUserId, now), { latitude: lat, longitude: lng }, radiusKm)
        .filter((post) => !distanceById.has(post.id))
    : [];

  if (orderedIds.length === 0 && own.length === 0) {
    return { data: [], pagination: { limit, hasMore: false, nextCursor: null } };
  }

  // Relecture Prisma standard, même enrichissement que le feed
  // (postListSelect + hoistLocationDeep — voir PostFeedService), réordonnée
  // selon la distance : `id: { in }` ne garantit AUCUN ordre sur MongoDB.
  const posts = await withTopComments(prisma, await prisma.post.findMany({
    where: {
      id: { in: orderedIds },
      ...buildPublicDiscoverablePrismaWhere(now),
      ...(separatedIds.length > 0 ? { authorId: { notIn: separatedIds }, AND: [snapshotAuthorNotSeparated(separatedIds)] } : {}),
    },
    select: postListSelect,
  }));
  const postsById = new Map(posts.map((post) => [post.id, post]));

  const data = orderedIds
    .map((id) => postsById.get(id))
    .filter((post): post is NonNullable<typeof post> => post !== undefined)
    .map((post) => ({
      // La découverte ne sert que du PUBLIC et ne connaît pas son lecteur ici :
      // une liste d'audience restée d'un ancien `EXCEPT` ne part pas (#7407).
      ...withMentions(hoistLocationDeep(withoutAudienceList(post)), served),
      distanceMeters: distanceById.get(post.id) ?? null,
    }));

  const ownData = await servedOwnPlacedPosts(prisma, params.viewerUserId, own, served, q);
  return { data: mergedByDistance(data, ownData), pagination: { limit, hasMore, nextCursor } };
}

/**
 * Les publications de l'auteur sur SA carte (#21576) : servies au lieu exact
 * du badge, qu'il a lui-même posé, et à lui seul — `geoPoint` y porte ce lieu
 * pour que les clients, qui plantent le pin sur `geoPoint`, les dessinent.
 */
async function servedOwnPlacedPosts(
  prisma: PrismaClient,
  viewerUserId: string | undefined,
  own: readonly OwnPlacedPostWithin[],
  served: Awaited<ReturnType<typeof readerSeparatedFrom>>,
  q?: string,
): Promise<Array<Record<string, unknown> & { distanceMeters: number | null }>> {
  if (!viewerUserId || own.length === 0) return [];
  const posts = await prisma.post.findMany({
    where: { id: { in: own.map((post) => post.id) }, authorId: viewerUserId, deletedAt: NOT_DELETED },
    select: postListSelect,
    take: own.length,
  });
  const wanted = q === undefined ? posts : posts.filter((post) => publicationContains(post, q));
  const postsById = new Map((await withTopComments(prisma, wanted)).map((post) => [post.id, post]));
  return own.flatMap((placed) => {
    const post = postsById.get(placed.id);
    if (!post) return [];
    return [{
      ...withMentions(hoistLocationDeep(post), served),
      geoPoint: ownPlacedGeoPoint(placed),
      geoPrecision: 'EXACT',
      distanceMeters: placed.distanceMeters,
    }];
  });
}

function mergedByDistance<T extends { distanceMeters: number | null }>(nearby: readonly T[], own: readonly T[]): T[] {
  if (own.length === 0) return [...nearby];
  return [...nearby, ...own].sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
}

// #4147 critère 5 : « chaque route porte SON PROPRE plafond, indépendant »
// (docstring de `createSocialDiscoveryRateLimitConfig`, socialRateLimit.ts) —
// `config.rateLimit` d'@fastify/rate-limit ne peut de toute façon PAS faire
// partager un compteur entre deux ROUTES différentes (child store namespacé
// par méthode+URL, cf. l'en-tête de socialRateLimit.ts). `GET /social/posts`
// est une route DIFFÉRENTE de `GET /posts/nearby` : `scope=nearby` reçoit
// donc son PROPRE seau de 30/min, de même taille, plutôt qu'un `config.rateLimit`
// impossible à poser sur UN SEUL membre d'une union discriminée (`max`/`allowList`
// dynamiques y feraient consommer le budget de `scope=nearby` par les AUTRES
// scopes de la même route). Sans lui, un appelant contournerait exactement le
// plafond que #4147 a fermé — il lui suffirait d'utiliser la nouvelle adresse.
const DECOUVERTE_SCOPE_MAX = 30;
const DECOUVERTE_SCOPE_WINDOW_MS = 60_000;

export async function verifierPlafondDecouverteScope(viewerId: string): Promise<SharedRateLimitVerdict> {
  return checkSharedRateLimit({
    redis: getCacheStore().getNativeClient(),
    key: `social:discovery:scope:${viewerId}`,
    max: DECOUVERTE_SCOPE_MAX,
    windowMs: DECOUVERTE_SCOPE_WINDOW_MS,
  });
}

// #4346 — `/posts/nearby` devient un ALIAS déprécié de `scope=nearby` ; sans
// `:id` ni query à reporter (lat/lng/radiusKm restent des query params des
// DEUX côtés), le successeur est STATIQUE — comme `home`/`stories`/etc. dans
// feed.ts. `/posts/nearby/density` (carte de densité, pas une page de posts)
// N'EST PAS concernée : hors périmètre de #4346.
const NEARBY_SCOPE_DEPUIS = '2026-08-30';

export function registerNearbyRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: any
) {
  // GET /posts/nearby — pins triés par distance, contenu complet.
  // ALIAS déprécié de GET /social/posts?scope=nearby (#4346) — même chemin,
  // même forme de réponse, lecture déléguée à `chargerPostsProches` (le noyau
  // partagé ci-dessus) : critère 6, « une fusion qui recopie un handler
  // recrée le doublon qu'elle prétend fermer ».
  fastify.get('/posts/nearby', {
    onRequest: depreciee({ depuis: NEARBY_SCOPE_DEPUIS, successeur: apiPath('/social/posts?scope=nearby') }),
    preValidation: [requiredAuth],
    config: { rateLimit: createSocialDiscoveryRateLimitConfig() },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const parsed = NearbyQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid query parameters', { code: 'VALIDATION_ERROR' });
      }

      const resultat = await chargerPostsProches(
        prisma,
        { ...parsed.data, viewerUserId: authContext.userId },
        wireReaderFromRequest(request as UnifiedAuthRequest),
      );

      const page = rankedListingPage(resultat, 'nearby');
      return await sendSurfaceSuccess(fastify, request, reply, 'feed', page.data, { pagination: page.pagination, meta: page.meta });
    } catch (error) {
      logError(fastify.log, '[GET /posts/nearby] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // GET /posts/nearby/density — carte de densité (comptage par cellule de
  // grille), volontairement plus léger : jamais de contenu complet, aucune
  // relecture Prisma. #21321 : compte par type (STATUS compris, #24047) au seuil d'effectif
  // (`serveDensityCell`), auteurs séparés du lecteur écartés dans `$geoNear`.
  // La réponse dépend du lecteur : `private, no-cache`, revalidée par ETag.
  fastify.get('/posts/nearby/density', {
    preValidation: [requiredAuth],
    config: { rateLimit: createSocialDiscoveryRateLimitConfig() },
    schema: { response: { 200: nearbyDensityResponseSchema } },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const parsed = NearbyDensityQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid query parameters', { code: 'VALIDATION_ERROR' });
      }
      const { lat, lng, radiusKm, cellSizeKm } = parsed.data;
      const step = resolveDensityGridStepDegrees(cellSizeKm);
      if (step === null) {
        return sendBadRequest(reply, 'Invalid cellSizeKm', { code: 'VALIDATION_ERROR' });
      }
      const now = new Date();
      const served = await readerSeparatedFrom(prisma, authContext.userId, wireReaderFromRequest(request as UnifiedAuthRequest));

      // Le premier lot d'un `aggregate` s'arrête à 101 documents sans `batchSize`,
      // et seul ce lot est lu : la borne vit donc DANS la commande, après un tri
      // total (zones denses d'abord, puis la grille) pour une coupe stable.
      const command = {
        aggregate: 'Post',
        pipeline: [
          geoNearStage(lat, lng, radiusKm, now, separatedIdsOf(served)),
          {
            $group: {
              _id: {
                cellLat: gridCellExpr(1, step),
                cellLng: gridCellExpr(0, step),
              },
              count: { $sum: 1 },
              post: typeCountExpr('POST'),
              reel: typeCountExpr('REEL'),
              story: typeCountExpr('STORY'),
              status: typeCountExpr('STATUS'),
            },
          },
          { $project: { _id: 0, cellLat: '$_id.cellLat', cellLng: '$_id.cellLng', count: 1, post: 1, reel: 1, story: 1, status: 1 } },
          { $sort: { count: -1, cellLat: 1, cellLng: 1 } },
          { $limit: MAX_DENSITY_CELLS },
        ],
        cursor: { batchSize: MAX_DENSITY_CELLS },
      };

      const raw = (await prisma.$runCommandRaw(
        command as unknown as Prisma.InputJsonObject
      )) as unknown as DensityAggregateResult;
      const rows = raw.cursor?.firstBatch ?? [];
      const own = ownPlacedPostsWithin(
        await loadOwnPlacedPosts(prisma, authContext.userId, now),
        { latitude: lat, longitude: lng },
        radiusKm,
      );
      const data = serveDensityCells(withOwnPlacedPosts(rows, own, step).slice(0, MAX_DENSITY_CELLS));

      reply.header('Cache-Control', 'private, no-cache');
      return sendSuccess(reply, data);
    } catch (error) {
      logError(fastify.log, '[GET /posts/nearby/density] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });
}
