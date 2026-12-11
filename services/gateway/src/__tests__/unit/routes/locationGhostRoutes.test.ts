/**
 * LE FANTÔME GLOBAL SE RÈGLE HORS DU DRAPEAU SANG (#19203) : `PUT /me/location/ghost`
 * répond drapeau éteint, écrit `User.locationGhostAt` — le même champ que
 * `PUT /me/location/blood-settings` (inchangé, toujours derrière le drapeau) — et rend
 * l'état réglé. Un corps illisible est refusé sans rien écrire.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

let mockStoreDown = false;
jest.mock('../../../services/sharedLocation/sharedLocationLazyCache', () => {
  const { sharedLocationKvEnMemoire } = jest.requireActual<typeof import('../../helpers/shared-location-kv')>('../../helpers/shared-location-kv');
  const memory = sharedLocationKvEnMemoire();
  return {
    lazySharedLocationCache: new Proxy(memory, {
      get: (target, prop) => (mockStoreDown ? async () => { throw new Error('shared location store unavailable'); } : Reflect.get(target, prop)),
    }),
  };
});
import Fastify, { type FastifyInstance } from 'fastify';
import locationGhostMeRoutes from '../../../routes/me/location-ghost';
import bloodLocationMeRoutes from '../../../routes/me/blood-location';
import { RELATION_BLOOD_LOCKED_CODE } from '@meeshy/shared/types/relation-person-settings';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { AUTRE_SANG, MOI, SANG, T0, bloodLocationWorld } from '../../helpers/blood-location-world';

async function app(world: ReturnType<typeof bloodLocationWorld>, as: string): Promise<FastifyInstance> {
  const fastify = Fastify();
  fastify.decorateRequest('user', null);
  fastify.decorate('authenticate', async (request: { user: unknown }) => {
    request.user = { userId: as };
  });
  fastify.decorate('prisma', { ...world.prisma, notification: world.notifications.prisma.notification } as never);
  await fastify.register(locationGhostMeRoutes, { prefix: '/me' });
  await fastify.register(bloodLocationMeRoutes, { prefix: '/me' });
  await fastify.ready();
  return fastify;
}

const ghostOf = async (world: ReturnType<typeof bloodLocationWorld>, userId: string): Promise<unknown> => {
  const row = (await world.prisma.user.findUnique({ where: { id: userId }, select: { locationGhostAt: true } })) as { locationGhostAt?: unknown } | null;
  return row?.locationGhostAt ?? null;
};

let fastify: FastifyInstance | undefined;
const saved = { ...process.env };
beforeEach(() => {
  delete process.env.BLOOD_LOCATION_ENABLED;
  delete process.env.BLOOD_LOCATION_ALLOWLIST;
});
afterEach(async () => {
  mockStoreDown = false;
  await fastify?.close();
  fastify = undefined;
  process.env = { ...saved };
});

describe('PUT /me/location/ghost — le fantôme pour tous, drapeau Sang éteint', () => {
  it('active le fantôme : 200, l\'état réglé, et le champ du compte écrit', async () => {
    const world = bloodLocationWorld();
    fastify = await app(world, MOI);

    const response = await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.data.ghost).toBe(true);
    expect(typeof body.data.ghostAt).toBe('string');
    expect(Object.keys(body.data).sort()).toEqual(['ghost', 'ghostAt']);
    expect(await ghostOf(world, MOI)).toBeInstanceOf(Date);
  });

  it('le désactive : l\'état revient à « visible » et le champ est effacé', async () => {
    const world = bloodLocationWorld();
    fastify = await app(world, MOI);
    await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } });

    const response = await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: false } });

    expect(response.json().data).toEqual({ ghost: false, ghostAt: null });
    expect(await ghostOf(world, MOI)).toBeNull();
  });

  it('un fantôme réactivé garde sa date d\'entrée', async () => {
    const world = bloodLocationWorld();
    fastify = await app(world, MOI);
    const first = (await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } })).json().data.ghostAt;

    const again = (await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } })).json().data.ghostAt;

    expect(again).toBe(first);
  });

  it('un corps illisible est refusé et n\'écrit rien', async () => {
    const world = bloodLocationWorld();
    fastify = await app(world, MOI);

    const response = await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: 'oui' } });

    expect(response.statusCode).toBe(400);
    expect(await ghostOf(world, MOI)).toBeNull();
  });

  it('le magasin du partage injoignable : la sortie est refusée et le compte reste en fantôme (fail-closed)', async () => {
    const world = bloodLocationWorld();
    fastify = await app(world, MOI);
    await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } });
    mockStoreDown = true;

    const response = await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: false } });

    mockStoreDown = false;
    expect(response.statusCode).toBe(500);
    expect(await ghostOf(world, MOI)).toBeInstanceOf(Date);
  });

  it('#20697 — entrer en fantôme efface, chez chaque Sang masqué, l\'alerte de proximité qui me nommait', async () => {
    const alerte = (id: string, userId: string, acteur: string) => ({ id, userId, type: 'blood_proximity', actor: { id: acteur }, expiresAt: new Date(T0 + 3_600_000) });
    const world = bloodLocationWorld({
      consents: [[MOI, SANG, { proximityShared: true }]],
      notifications: [alerte('moi-chez-sang', SANG, MOI), alerte('sang-chez-moi', MOI, SANG)],
    });
    fastify = await app(world, MOI);

    expect((await fastify.inject({ method: 'PUT', url: '/me/location/ghost', payload: { ghost: true } })).statusCode).toBe(200);
    expect(world.notifications.rows().map((row) => row.id)).toEqual(['sang-chez-moi']);
  });

  it('blood-settings reste derrière le drapeau : 404 drapeau éteint, rétrocompatible', async () => {
    fastify = await app(bloodLocationWorld(), MOI);
    expect((await fastify.inject({ method: 'PUT', url: '/me/location/blood-settings', payload: { ghost: true } })).statusCode).toBe(404);
  });
});

describe('PUT /me/location/blood-settings — le fantôme ciblé d\'un Sang verrouillé (#20361)', () => {
  it('se cacher d\'un Sang pour qui j\'ai accepté la liste : 409 RELATION_BLOOD_LOCKED, rien d\'écrit ; sans accord, 200', async () => {
    process.env.BLOOD_LOCATION_ENABLED = 'true';
    process.env.BLOOD_LOCATION_ALLOWLIST = MOI;
    const world = bloodLocationWorld();
    world.consentir(MOI, SANG, { bloodBundleAcceptedAt: new Date(T0), bloodBundleVersion: BLOOD_BUNDLE_VERSION });
    fastify = await app(world, MOI);

    const verrou = await fastify.inject({ method: 'PUT', url: '/me/location/blood-settings', payload: { ghost: true, userId: SANG } });
    const libre = await fastify.inject({ method: 'PUT', url: '/me/location/blood-settings', payload: { ghost: true, userId: AUTRE_SANG } });

    expect([verrou.statusCode, verrou.json().code]).toEqual([409, RELATION_BLOOD_LOCKED_CODE]);
    expect(world.settings.rows.find((r) => r.ownerId === MOI && r.otherId === SANG)?.ghostAt ?? null).toBeNull();
    expect(libre.statusCode).toBe(200);
  });
});
