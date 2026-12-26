/**
 * L'auteur retrouve SES publications géolocalisées sur SA carte (#21576), qu'il
 * les ait rendues trouvables ou non — et elles seules : la découverte des
 * publications des autres reste gouvernée par leur consentement (`geoPoint`).
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerNearbyRoutes } from '../nearby';
import { ownPlacedPostsWithin, withOwnPlacedPosts } from '../../../services/location/ownPlacedPosts';

const VIEWER = '68f33afa8ae497b2054c84d7';
const PARIS = { lat: 48.8566, lng: 2.3522 };
const OWN_ID = 'cccccccccccccccccccccccc';
const NEARBY_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

type Command = { pipeline: Array<Record<string, unknown>> };

function auth(userId: string) {
  return async (request: unknown) => {
    (request as Record<string, unknown>)['authContext'] = {
      type: 'registered', registeredUser: { id: userId, username: 'tester' },
      userId, hasFullAccess: true,
    };
  };
}

function world(options: { ownRows: unknown[]; nearbyRows?: unknown[]; densityRows?: unknown[] }) {
  const runCommandRaw = jest.fn(async (command: unknown) => {
    const first = (command as Command).pipeline[0];
    if ('$match' in first) return { cursor: { firstBatch: options.ownRows } };
    if ((command as Command).pipeline.some((stage) => '$group' in stage)) {
      return { cursor: { firstBatch: options.densityRows ?? [] } };
    }
    return { cursor: { firstBatch: options.nearbyRows ?? [] } };
  });
  const findMany = jest.fn(async (args: unknown) => {
    const ids = (args as { where: { id: { in: string[] } } }).where.id.in;
    return ids.map((id) => ({ id, type: 'POST', content: `post ${id}`, authorId: VIEWER }));
  });
  return { runCommandRaw, findMany };
}

async function buildApp(prisma: { runCommandRaw: unknown; findMany: unknown }, userId = VIEWER) {
  const app = Fastify();
  const user = withBlockRawRead({ findMany: jest.fn(async () => []), findUnique: jest.fn(async () => ({ blockedUserIds: [] })) });
  registerNearbyRoutes(
    app,
    { user, $runCommandRaw: prisma.runCommandRaw, post: { findMany: prisma.findMany, aggregateRaw: jest.fn(async () => []) } } as unknown as import('@meeshy/shared/prisma/client').PrismaClient,
    auth(userId),
  );
  await app.ready();
  return app;
}

const ownRow = (latitude: number, longitude: number, id = OWN_ID, type = 'POST') => ({
  _id: { $oid: id }, type, metadata: { location: { latitude, longitude } },
});

describe('la carte de l\'auteur porte ses propres publications géolocalisées', () => {
  it('sert la publication de l\'auteur qui n\'est pas trouvable, au lieu exact de son badge', async () => {
    const prisma = world({ ownRows: [ownRow(48.858, 2.2945)] });
    const res = await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=10`,
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data as Array<{ id: string; geoPoint: unknown; geoPrecision: string; distanceMeters: number }>;
    expect(data.map((post) => post.id)).toEqual([OWN_ID]);
    expect(data[0].geoPoint).toEqual({ type: 'Point', coordinates: [2.2945, 48.858] });
    expect(data[0].geoPrecision).toBe('EXACT');
    expect(data[0].distanceMeters).toBeGreaterThan(4000);
    expect(data[0].distanceMeters).toBeLessThan(5000);
  });

  it('ne cherche que les publications du LECTEUR, sans y reprendre celles que la découverte élit déjà', async () => {
    const prisma = world({ ownRows: [] });
    await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=10`,
    });

    const own = prisma.runCommandRaw.mock.calls
      .map(([command]) => command as Command)
      .find((command) => '$match' in command.pipeline[0]);
    const match = own?.pipeline[0].$match as Record<string, unknown>;
    expect(match.authorId).toEqual({ $oid: VIEWER });
    expect(JSON.stringify(match)).toContain('"$nor":[{"visibility":"PUBLIC","geoPoint":{"$type":"object"}}]');
    expect(JSON.stringify(match)).toContain('expiresAt');
  });

  it('écarte les publications de l\'auteur hors du rayon demandé', async () => {
    const prisma = world({ ownRows: [ownRow(3.176, 10.766)] });
    const res = await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=10`,
    });

    expect(res.json().data).toEqual([]);
    expect(prisma.findMany).not.toHaveBeenCalled();
  });

  it('range la publication de l\'auteur parmi les autres, par distance', async () => {
    const prisma = world({
      ownRows: [ownRow(48.8566, 2.3523)],
      nearbyRows: [{ _id: { $oid: NEARBY_ID }, distanceMeters: 900 }],
    });
    const res = await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5`,
    });

    expect((res.json().data as Array<{ id: string }>).map((post) => post.id)).toEqual([OWN_ID, NEARBY_ID]);
  });

  it('n\'ajoute rien aux pages suivantes, que la découverte seule pagine', async () => {
    const prisma = world({ ownRows: [ownRow(48.8566, 2.3523)] });
    await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=5&cursor=20`,
    });

    const commands = prisma.runCommandRaw.mock.calls.map(([command]) => command as Command);
    expect(commands.some((command) => '$match' in command.pipeline[0])).toBe(false);
  });

  it('compte la publication de l\'auteur dans la densité de SA carte', async () => {
    const prisma = world({ ownRows: [ownRow(48.858, 2.2945)], densityRows: [] });
    const res = await (await buildApp(prisma)).inject({
      method: 'GET', url: `/posts/nearby/density?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=50&cellSizeKm=1`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([{ cellLat: 48.86, cellLng: 2.29, count: 1, byType: { POST: 1, REEL: 0, STORY: 0, STATUS: 0 } }]);
  });
});

describe('ownPlacedPostsWithin / withOwnPlacedPosts', () => {
  it('trie par distance et borne au rayon', () => {
    const within = ownPlacedPostsWithin(
      [
        { id: 'far', type: 'POST', latitude: 48.9, longitude: 2.35 },
        { id: 'near', type: 'POST', latitude: 48.857, longitude: 2.352 },
        { id: 'out', type: 'POST', latitude: 51.5, longitude: 0 },
      ],
      { latitude: PARIS.lat, longitude: PARIS.lng },
      10,
    );
    expect(within.map((post) => post.id)).toEqual(['near', 'far']);
  });

  it('ajoute à la cellule existante au même pas de grille, et compte le type', () => {
    const cells = withOwnPlacedPosts(
      [{ cellLat: 48.86, cellLng: 2.29, count: 2, post: 1, reel: 1, story: 0 }],
      [{ id: 'mine', type: 'REEL', latitude: 48.858, longitude: 2.2945 }],
      0.01,
    );
    expect(cells).toEqual([{ cellLat: 48.86, cellLng: 2.29, count: 3, post: 1, reel: 2, story: 0 }]);
  });

  it('compte un STATUS posé sous sa propre clé (#24047)', () => {
    const cells = withOwnPlacedPosts(
      [{ cellLat: 48.86, cellLng: 2.29, count: 2, post: 1, status: 1 }],
      [{ id: 'mine', type: 'STATUS', latitude: 48.858, longitude: 2.2945 }],
      0.01,
    );
    expect(cells).toEqual([{ cellLat: 48.86, cellLng: 2.29, count: 3, post: 1, status: 2 }]);
  });
});
