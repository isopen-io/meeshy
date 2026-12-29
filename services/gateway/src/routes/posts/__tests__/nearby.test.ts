/**
 * GET /posts/nearby + GET /posts/nearby/density — recherche géospatiale.
 *
 * Design : docs/superpowers/specs/2026-08-02-post-geolocation-nearby-search-design.md §3
 *
 * Couvre :
 *  - rejet lat/lng/radius hors bornes (jamais de $runCommandRaw sur une entrée invalide)
 *  - filtrage visibility: PUBLIC uniquement, même avec un rayon énorme
 *  - filtrage expiresAt (contenu éphémère expiré exclu)
 *  - ordre par distance préservé après la relecture Prisma (le $in ne garantit rien)
 *  - forme de pagination (racine, pas sous meta)
 *  - forme du regroupement density ({cellLat, cellLng, count, byType?}) : compte par type
 *    au seuil d'effectif, présence seule en dessous, blocages écartés, coupe bornée (#21321)
 *  - cellSizeKm calé sur un des tiers de grille
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerNearbyRoutes } from '../nearby';
import { conditionalGetOnSend } from '../../../utils/etag';

function auth(userId = 'user-abc') {
  return async (request: unknown) => {
    (request as Record<string, unknown>)['authContext'] = {
      type: 'registered', registeredUser: { id: userId, username: 'tester' },
      userId, hasFullAccess: true,
    };
  };
}

async function buildApp(prisma: unknown, userId = 'user-abc', options: { conditionalGet?: boolean } = {}) {
  const app = Fastify();
  if (options.conditionalGet) app.addHook('onSend', conditionalGetOnSend);
  // #16894 — les deux lectures du blocage (`getBlockRelatedUserIds`) : personne ici.
  const user = withBlockRawRead({ findMany: jest.fn(async () => []), findUnique: jest.fn(async () => ({ blockedUserIds: [] })) });
  registerNearbyRoutes(app, { user, ...(prisma as object) } as unknown as import('@meeshy/shared/prisma/client').PrismaClient, auth(userId));
  await app.ready();
  return app;
}

const oid = (hex: string) => ({ $oid: hex });

const PARIS = { lat: 48.8566, lng: 2.3522 };

describe('GET /posts/nearby', () => {
  it('test_nearby_rejectsOutOfBoundsLat_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby?lat=999&lng=${PARIS.lng}&radiusKm=5`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  it('test_nearby_rejectsOutOfBoundsLng_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=-200&radiusKm=5`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  it('test_nearby_rejectsNonPositiveRadius_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=0`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  it('test_nearby_rejectsRadiusAboveTheBound_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=999999`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  it('test_nearby_unauthenticated_returns401', async () => {
    const app = Fastify();
    registerNearbyRoutes(app, { $runCommandRaw: jest.fn() } as unknown as import('@meeshy/shared/prisma/client').PrismaClient,
      async () => {});
    await app.ready();
    const res = await app.inject({ method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5` });
    expect(res.statusCode).toBe(401);
  });

  /**
   * Une recherche par proximité n'étend JAMAIS l'audience au-delà de ce qu'un
   * post PUBLIC autorise déjà — quel que soit le rayon demandé. On vérifie
   * ici la requête ENVOYÉE à Mongo (pas seulement la réponse) : c'est ce
   * filtre qui empêche un post COMMUNITY/PRIVATE geolocalisé d'apparaître.
   */
  it('test_nearby_queriesPublicVisibilityOnly_evenWithHugeRadius', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]);
    await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany, aggregateRaw: jest.fn(async () => []) } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=1000`,
    });

    expect(runCommandRaw).toHaveBeenCalledTimes(1);
    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const geoNear = cmd.pipeline[0].$geoNear as { query: { visibility: unknown } };
    expect(geoNear.query.visibility).toBe('PUBLIC');
  });

  it('test_nearby_excludesExpiredEphemeralContent', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany: jest.fn() } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const geoNear = cmd.pipeline[0].$geoNear as { query: Record<string, unknown> };
    const serialized = JSON.stringify(geoNear.query);
    expect(serialized).toContain('expiresAt');
    expect(serialized).toContain('$gt');
  });

  /**
   * `prisma.post.findMany({ where: { id: { in } } })` ne garantit AUCUN ordre
   * sur MongoDB — le tri par distance vient exclusivement du $geoNear de
   * l'étape 1. Un post plus loin renvoyé en premier par le findMany doit
   * quand même ressortir en second dans la réponse.
   */
  it('test_nearby_preservesDistanceOrderAfterPrismaRefetch', async () => {
    const near = oid('aaaaaaaaaaaaaaaaaaaaaaaa');
    const far = oid('bbbbbbbbbbbbbbbbbbbbbbbb');
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({
      cursor: {
        firstBatch: [
          { _id: near, distanceMeters: 50 },
          { _id: far, distanceMeters: 4000 },
        ],
      },
    });
    // Prisma renvoie l'ordre INVERSE de la distance — la route doit corriger.
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([
      { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', content: 'far post', type: 'POST' },
      { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', content: 'near post', type: 'POST' },
    ]);
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany, aggregateRaw: jest.fn(async () => []) } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data as Array<{ id: string; distanceMeters: number }>;
    expect(data.map((p) => p.id)).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbb']);
    expect(data[0].distanceMeters).toBe(50);
    expect(data[1].distanceMeters).toBe(4000);
  });

  it('test_nearby_returnsRootLevelPaginationShape', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      _id: oid(i.toString().padStart(24, '0')),
      distanceMeters: i * 10,
    }));
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: rows } });
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockImplementation(async (args: unknown) => {
      const ids = (args as { where: { id: { in: string[] } } }).where.id.in;
      return ids.map((id) => ({ id, content: 'x', type: 'POST' }));
    });
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany, aggregateRaw: jest.fn(async () => []) } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&limit=20`,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    // `sendSuccess` place la pagination À LA RACINE, pas sous `meta`.
    expect(body.pagination).toBeDefined();
    expect(body.pagination.limit).toBe(20);
    expect(body.pagination.hasMore).toBe(true);
    expect(typeof body.pagination.nextCursor).toBe('string');
    expect(body.data).toHaveLength(20);
  });

  it('test_nearby_noResults_returnsEmptyWithoutQueryingPosts', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    const findMany = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany, aggregateRaw: jest.fn(async () => []) } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
    expect(res.json().pagination.hasMore).toBe(false);
    expect(res.json().pagination.nextCursor).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  /**
   * Défense en profondeur : entre l'agrégation $geoNear (étape 1) et la
   * relecture Prisma (étape 2), la visibilité d'un post pourrait changer.
   * La relecture doit réappliquer le MÊME filtre PUBLIC/non-supprimé/non-expiré,
   * pas se fier aveuglément aux ids déjà filtrés à l'étape 1.
   */
  it('test_nearby_reappliesPublicVisibilityFilterOnPrismaRefetch', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({
      cursor: { firstBatch: [{ _id: oid('aaaaaaaaaaaaaaaaaaaaaaaa'), distanceMeters: 10 }] },
    });
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]);
    await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany, aggregateRaw: jest.fn(async () => []) } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });

    expect(findMany).toHaveBeenCalledTimes(1);
    const where = (findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where.visibility).toBe('PUBLIC');
    expect(where.deletedAt).toBeDefined();
    expect(JSON.stringify(where.OR ?? where.AND)).toContain('expiresAt');
  });

  it('test_nearby_cursorRoundTrips_toNextPageSkip', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    await (await buildApp({ $runCommandRaw: runCommandRaw, post: { findMany: jest.fn() } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cursor=20&limit=10`,
    });
    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const skipStage = cmd.pipeline.find((stage) => '$skip' in stage) as { $skip: number } | undefined;
    expect(skipStage?.$skip).toBe(20);
  });
});

const DENSITY_URL = `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cellSizeKm=1`;

async function densite(rows: unknown[], prisma: object = {}, options: { conditionalGet?: boolean } = {}) {
  const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: rows } });
  const app = await buildApp({ $runCommandRaw: runCommandRaw, ...prisma }, 'user-abc', options);
  return app.inject({ method: 'GET', url: DENSITY_URL });
}

async function densiteCommande(prisma: object = {}) {
  const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
  await (await buildApp({ $runCommandRaw: runCommandRaw, ...prisma })).inject({ method: 'GET', url: DENSITY_URL });
  return { runCommandRaw };
}

describe('GET /posts/nearby/density', () => {
  it('test_nearbyDensity_rejectsOutOfBoundsParams_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby/density?lat=999&lng=${PARIS.lng}&radiusKm=5&cellSizeKm=1`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  it('test_nearbyDensity_rejectsNonPositiveCellSize_returns400', async () => {
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cellSizeKm=0`,
    });
    expect(res.statusCode).toBe(400);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  /**
   * Volontairement plus léger que /nearby : jamais de contenu complet, pas de
   * second aller-retour Prisma. #21321 : au seuil et au-dessus, la cellule
   * porte son compte exact ET son compte par type.
   */
  it('test_nearbyDensity_cellAtThreshold_servesExactCountAndByType_withoutFetchingFullPosts', async () => {
    const findMany = jest.fn();
    const res = await densite([
      { cellLat: 48.86, cellLng: 2.35, count: 12, post: 7, reel: 4, story: 1 },
      { cellLat: 48.87, cellLng: 2.36, count: 3, post: 0, reel: 3, story: 0 },
    ], { post: { findMany, aggregateRaw: jest.fn(async () => []) } });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([
      { cellLat: 48.86, cellLng: 2.35, count: 12, byType: { POST: 7, REEL: 4, STORY: 1, STATUS: 0 } },
      { cellLat: 48.87, cellLng: 2.36, count: 3, byType: { POST: 0, REEL: 3, STORY: 0, STATUS: 0 } },
    ]);
    expect(findMany).not.toHaveBeenCalled();
  });

  /** #21598 : le seuil vaut 1, une zone de deux réels dit son nombre et son type. */
  it('test_nearbyDensity_smallCell_servesItsExactCountAndByType', async () => {
    const res = await densite([{ cellLat: 48.86, cellLng: 2.35, count: 2, post: 0, reel: 2, story: 0 }]);

    expect(res.json().data).toEqual([{ cellLat: 48.86, cellLng: 2.35, count: 2, byType: { POST: 0, REEL: 2, STORY: 0, STATUS: 0 } }]);
  });

  /** Un STATUS ne se peint pas : une cellule de STATUS seuls reste une présence, sans type. */
  it('test_nearbyDensity_statusOnlyCell_staysAPresenceWithoutType', async () => {
    const res = await densite([
      { cellLat: 48.86, cellLng: 2.35, count: 3, post: 0, reel: 1, story: 0 },
      { cellLat: 48.87, cellLng: 2.36, count: 3, post: 0, reel: 0, story: 0 },
    ]);

    expect(res.json().data).toEqual([
      { cellLat: 48.86, cellLng: 2.35, count: 3, byType: { POST: 0, REEL: 1, STORY: 0, STATUS: 0 } },
      { cellLat: 48.87, cellLng: 2.36, count: 1 },
    ]);
  });

  /**
   * L'agrégation trie sur le compte BRUT. Servi tel quel, le rang d'une cellule masquée
   * dirait son compte : les cellules masquées (STATUS seuls) partent après les autres,
   * dans l'ordre de la grille.
   */
  it('test_nearbyDensity_maskedCells_areOrderedByGridNotByTheirHiddenCount', async () => {
    const res = await densite([
      { cellLat: 48.90, cellLng: 2.40, count: 60, post: 60, reel: 0, story: 0 },
      { cellLat: 48.89, cellLng: 2.39, count: 52, post: 0, reel: 0, story: 0 },
      { cellLat: 48.88, cellLng: 2.38, count: 40, post: 0, reel: 40, story: 0 },
      { cellLat: 48.86, cellLng: 2.36, count: 4, post: 0, reel: 0, story: 0 },
    ]);

    expect(res.json().data).toEqual([
      { cellLat: 48.90, cellLng: 2.40, count: 60, byType: { POST: 60, REEL: 0, STORY: 0, STATUS: 0 } },
      { cellLat: 48.88, cellLng: 2.38, count: 40, byType: { POST: 0, REEL: 40, STORY: 0, STATUS: 0 } },
      { cellLat: 48.86, cellLng: 2.36, count: 1 },
      { cellLat: 48.89, cellLng: 2.39, count: 1 },
    ]);
  });

  /** L'en-tête est posé par la ROUTE : il ne dépend pas du crochet global qui le poserait par défaut. */
  it('test_nearbyDensity_withoutTheGlobalHook_stillAnswersPrivateNoCache', async () => {
    const res = await densite([{ cellLat: 48.86, cellLng: 2.35, count: 3, post: 3 }]);

    expect(res.headers['cache-control']).toBe('private, no-cache');
  });

  /** L'ancien client iOS décode `count: Int` non optionnel : chaque cellule le porte, entier ≥ 1. */
  it('test_nearbyDensity_legacyClient_everyCellKeepsNumericCellLatCellLngCount', async () => {
    const res = await densite([
      { cellLat: 48.86, cellLng: 2.35, count: 12, post: 12, reel: 0, story: 0 },
      { cellLat: 48.87, cellLng: 2.36, count: 1, post: 1, reel: 0, story: 0 },
      { cellLat: 48.88, cellLng: 2.37, count: 4 },
    ]);

    const cells = res.json().data as Array<Record<string, unknown>>;
    expect(cells).toHaveLength(3);
    cells.forEach((cell) => {
      expect(typeof cell.cellLat).toBe('number');
      expect(typeof cell.cellLng).toBe('number');
      expect(Number.isInteger(cell.count)).toBe(true);
      expect(cell.count as number).toBeGreaterThanOrEqual(1);
    });
  });

  /** Le VRAI sérialiseur de la route : rien de non déclaré ne part à côté d'une cellule. */
  it('test_nearbyDensity_undeclaredRowField_isStrippedByTheResponseSchema', async () => {
    const res = await densite([{ cellLat: 48.86, cellLng: 2.35, count: 3, post: 3, reel: 0, story: 0, authorIds: ['x'] }]);

    expect(res.json()).toEqual({
      success: true,
      data: [{ cellLat: 48.86, cellLng: 2.35, count: 3, byType: { POST: 3, REEL: 0, STORY: 0, STATUS: 0 } }],
    });
  });

  it('test_nearbyDensity_groupsCountsPerPostType', async () => {
    const { runCommandRaw } = await densiteCommande();

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const group = cmd.pipeline[1].$group as Record<string, unknown>;
    expect(group.count).toEqual({ $sum: 1 });
    expect(group.post).toEqual({ $sum: { $cond: [{ $eq: ['$type', 'POST'] }, 1, 0] } });
    expect(group.reel).toEqual({ $sum: { $cond: [{ $eq: ['$type', 'REEL'] }, 1, 0] } });
    expect(group.story).toEqual({ $sum: { $cond: [{ $eq: ['$type', 'STORY'] }, 1, 0] } });
    expect(group.status).toEqual({ $sum: { $cond: [{ $eq: ['$type', 'STATUS'] }, 1, 0] } });
    const project = cmd.pipeline.find((stage) => '$project' in stage)!.$project as Record<string, unknown>;
    expect(project.status).toBe(1);
  });

  /**
   * Sans `batchSize`, le premier lot d'un `aggregate` Mongo s'arrête à 101 documents et
   * la route ne lit que lui : la borne est donc posée DANS la commande, après un tri
   * total (les zones denses d'abord, puis la grille) pour que la coupe et l'ETag soient
   * les mêmes à données égales.
   */
  it('test_nearbyDensity_command_sortsDeterministicallyThenBoundsCellsAndBatch', async () => {
    const { runCommandRaw } = await densiteCommande();

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>>; cursor: { batchSize?: number } };
    const stages = cmd.pipeline.map((stage) => Object.keys(stage)[0]);
    expect(stages).toEqual(['$geoNear', '$group', '$project', '$sort', '$limit']);
    expect(Object.entries(cmd.pipeline[3].$sort as Record<string, number>)).toEqual([['count', -1], ['cellLat', 1], ['cellLng', 1]]);
    expect(cmd.pipeline[4].$limit).toBe(2000);
    expect(cmd.cursor.batchSize).toBe(2000);
  });

  it('test_nearbyDensity_readerWithBlockedAuthors_excludesThemInGeoNearQuery', async () => {
    const bloque = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const bloqueur = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const user = withBlockRawRead({
      findUnique: jest.fn(async () => ({ blockedUserIds: [bloque, 'pas-un-objectid'] })),
      findMany: jest.fn(async () => [{ id: bloqueur }]),
    });
    const { runCommandRaw } = await densiteCommande({ user });

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const query = (cmd.pipeline[0].$geoNear as { query: Record<string, { $nin: unknown[] }> }).query;
    const attendu = [{ $oid: bloque }, { $oid: bloqueur }];
    expect(query.authorId.$nin).toEqual(expect.arrayContaining(attendu));
    expect(query.authorId.$nin).toHaveLength(2);
    expect(query.snapshotAuthorId.$nin).toEqual(query.authorId.$nin);
    expect(query.visibility).toBe('PUBLIC');
  });

  it('test_nearbyDensity_noBlockedAuthors_addsNoAuthorFilter', async () => {
    const { runCommandRaw } = await densiteCommande();

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const query = (cmd.pipeline[0].$geoNear as { query: Record<string, unknown> }).query;
    expect(Object.keys(query)).not.toContain('authorId');
    expect(Object.keys(query)).not.toContain('snapshotAuthorId');
  });

  /** On ne sert pas une carte sans savoir ce qu'elle doit taire. */
  it('test_nearbyDensity_blockLookupFails_returns500WithoutQuerying', async () => {
    const user = withBlockRawRead({ findUnique: jest.fn(async () => { throw new Error('annuaire indisponible'); }), findMany: jest.fn(async () => []) });
    const runCommandRaw = jest.fn();
    const res = await (await buildApp({ $runCommandRaw: runCommandRaw, user })).inject({ method: 'GET', url: DENSITY_URL });

    expect(res.statusCode).toBe(500);
    expect(runCommandRaw).not.toHaveBeenCalled();
  });

  /**
   * La carte dépend désormais du lecteur (ses blocages) : elle se REVALIDE à chaque
   * lecture. `private` seul la laisserait au cache heuristique de l'appareil.
   */
  it('test_nearbyDensity_success_answersPrivateNoCacheWithAnETag', async () => {
    const res = await densite([{ cellLat: 48.86, cellLng: 2.35, count: 3, post: 3 }], {}, { conditionalGet: true });

    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers.etag).toBeDefined();
  });

  /**
   * Sans `q`, la liste écarte l'auteur séparé (et sa copie) DANS `$geoNear` :
   * filtrés à la seule relecture, après `$skip`/`$limit`, la page se
   * raccourcirait et `hasMore` dirait qu'ils ont publié.
   */
  it('test_nearby_listGeoNearQuery_excludesSeparatedAuthorsWithoutSearch', async () => {
    const bloque = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const user = withBlockRawRead({ findUnique: jest.fn(async () => ({ blockedUserIds: [bloque] })), findMany: jest.fn(async () => []) });
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    await (await buildApp({ $runCommandRaw: runCommandRaw, user, post: { findMany: jest.fn() } })).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const query = (cmd.pipeline[0].$geoNear as { query: Record<string, unknown> }).query;
    expect(query.authorId).toEqual({ $nin: [{ $oid: bloque }] });
    expect(query.snapshotAuthorId).toEqual({ $nin: [{ $oid: bloque }] });
  });

  it('test_nearbyDensity_queriesPublicVisibilityOnly_andExcludesExpired', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      method: 'GET', url: `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cellSizeKm=1`,
    });

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const geoNear = cmd.pipeline[0].$geoNear as { query: Record<string, unknown> };
    expect(geoNear.query.visibility).toBe('PUBLIC');
    expect(JSON.stringify(geoNear.query)).toContain('expiresAt');
  });

  it('test_nearbyDensity_snapsCellSizeKmToNearestGridTier', async () => {
    const runCommandRaw = jest.fn<(cmd: unknown) => Promise<unknown>>().mockResolvedValue({ cursor: { firstBatch: [] } });
    await (await buildApp({ $runCommandRaw: runCommandRaw })).inject({
      // 5km demandé → tier CITY (0.1°), pas un pas arbitraire de 5km.
      method: 'GET', url: `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=50&cellSizeKm=5`,
    });

    const cmd = runCommandRaw.mock.calls[0][0] as { pipeline: Array<Record<string, unknown>> };
    const group = cmd.pipeline[1].$group as { _id: { cellLat: { $multiply: unknown[] } } };
    const stepUsed = group._id.cellLat.$multiply[1];
    expect(stepUsed).toBe(0.1);
  });

  it('test_nearbyDensity_unauthenticated_returns401', async () => {
    const app = Fastify();
    registerNearbyRoutes(app, { $runCommandRaw: jest.fn() } as unknown as import('@meeshy/shared/prisma/client').PrismaClient,
      async () => {});
    await app.ready();
    const res = await app.inject({
      method: 'GET', url: `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cellSizeKm=1`,
    });
    expect(res.statusCode).toBe(401);
  });
});
