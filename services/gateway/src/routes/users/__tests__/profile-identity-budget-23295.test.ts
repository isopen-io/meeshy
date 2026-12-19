/**
 * #23295 — une fiche lue par identifiant ou par pseudo ne contourne plus le
 * budget d'identités distinctes.
 *
 * `GET /users/:id`, `/users/id/:id`, `/u/:username` et `/directory/people/:handle`
 * partagent `servirProfilPublic`, qui servait pseudo, nom et avatar par ObjectId
 * sous le seul plafond de débit par adresse (~432 000 identités par jour). Elles
 * puisent désormais dans le MÊME budget que `GET /users/identities`
 * (`utils/identity-lookup-budget.ts`) : 5 000 distincts par compte et 25 000 par
 * adresse sur 24 heures, fail-closed.
 *
 * Exemptés : sa propre fiche, et celle d'un ami quand le budget refuse (un ami
 * ne se balaye pas : le lien exige son accord). Un identifiant déjà demandé ne
 * coûte rien, comme sur la route par lot.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

const VIEWER = '64c000000000000000000001';

jest.mock('../presence-gate', () => ({
  ...(jest.requireActual('../presence-gate') as object),
  getOptionalAuth: () => async (req: { headers: Record<string, unknown>; authContext?: unknown }) => {
    const who = req.headers['x-viewer'];
    req.authContext = typeof who === 'string'
      ? { isAuthenticated: true, isAnonymous: false, type: 'user', userId: who, registeredUser: { id: who, role: 'USER' } }
      : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' };
  },
}));

import { getUserById, getUserByIdDedicated, getUserByUsername } from '../profile-lookups';
import { admitIdentityLookup, IDENTITY_LOOKUP_BUDGET } from '../../../utils/identity-lookup-budget';

const STRANGER = '64c0000000000000000000aa';
const FRIEND = '64c0000000000000000000bb';
const UNKNOWN = '64c0000000000000000000cc';

const row = (id: string) => ({
  id,
  username: `user_${id.slice(-2)}`,
  firstName: null,
  lastName: null,
  displayName: `User ${id.slice(-2)}`,
  avatar: null,
  banner: null,
  bio: null,
  role: 'USER',
  isOnline: false,
  lastActiveAt: null,
  deactivatedAt: null,
  createdAt: new Date('2025-01-01T00:00:00Z'),
  voiceModel: null,
});

const KNOWN = new Set([VIEWER, STRANGER, FRIEND]);

const prismaDouble = () => ({
  profileAddress: { findMany: async () => [] },
  communityMember: { findMany: async () => [] },
  userRelation: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
  friendRequest: {
    findFirst: jest.fn(async (args?: { where?: { status?: string; OR?: Array<Record<string, string>> } }) => {
      const pair = args?.where?.OR?.[0];
      const ids = pair ? [pair['senderId'], pair['receiverId']] : [];
      return args?.where?.status === 'accepted' && ids.includes(VIEWER) && ids.includes(FRIEND)
        ? { senderId: VIEWER, receiverId: FRIEND, respondedAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') }
        : null;
    }),
    findMany: jest.fn(async () => []),
  },
  user: {
    findMany: jest.fn(async (args?: { where?: { id?: { in?: string[] } } }) =>
      (args?.where?.id?.in ?? []).map((id) => ({ id, isActive: true, deletedAt: null, deactivatedAt: null }))),
    findFirst: jest.fn(async (args?: { where?: { id?: string; blockedUserIds?: unknown; username?: { equals: string } } }) => {
      if (args?.where?.blockedUserIds) return null;
      const id = args?.where?.id ?? [...KNOWN].find((candidate) => row(candidate).username === args?.where?.username?.equals);
      return id && KNOWN.has(id) ? row(id) : null;
    }),
  },
});

type Redis = { eval: (...args: unknown[]) => Promise<unknown> };

const app = async (options: { redis?: Redis } = {}) => {
  const fastify = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  fastify.decorate('prisma', prismaDouble() as never);
  fastify.decorate('redis', (options.redis ?? undefined) as never);
  await fastify.register(async (scope: FastifyInstance) => {
    await getUserById(scope);
    await getUserByIdDedicated(scope);
    await getUserByUsername(scope);
  }, { prefix: '/api/v1' });
  await fastify.ready();
  return fastify;
};

const drained = (n: number) => Array.from({ length: n }, (_, i) => `64d${i.toString(16).padStart(21, '0')}`);

/** Dépense le budget du compte jusqu'à `left` identifiants neufs. */
const spend = async (fastify: FastifyInstance, left: number, viewerId: string = VIEWER) => {
  const verdict = await admitIdentityLookup(fastify, { viewerId, ip: '127.0.0.1' }, drained(IDENTITY_LOOKUP_BUDGET.distinctPerDay - left));
  expect(verdict.allowed).toBe(true);
};

const get = (fastify: FastifyInstance, url: string, viewer: string | null = VIEWER) =>
  fastify.inject({ method: 'GET', url: `/api/v1${url}`, headers: viewer ? { 'x-viewer': viewer } : {} });

describe('les fiches comptent dans le budget d’identités distinctes (#23295)', () => {
  it.each([
    ['GET /users/:id', `/users/${STRANGER}`],
    ['GET /users/id/:id', `/users/id/${STRANGER}`],
    ['GET /u/:username', `/u/user_aa`],
    ['GET /users/:id (pseudo)', `/users/user_aa`],
  ])('%s : budget épuisé ⇒ 429 IDENTITY_LOOKUP_BUDGET_EXCEEDED et Retry-After', async (_name, url) => {
    const fastify = await app();
    await spend(fastify, 0);

    const res = await get(fastify, url);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    await fastify.close();
  });

  it('une fiche lue coûte un identifiant distinct ; la relire ne coûte rien, par identifiant comme par pseudo', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(200);
    expect((await get(fastify, `/u/user_aa`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/id/${FRIEND}`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${UNKNOWN}`)).statusCode).toBe(429);
    await fastify.close();
  });

  it('un identifiant inconnu coûte autant qu’un connu : le 404 n’est pas un oracle gratuit', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    expect((await get(fastify, `/users/${UNKNOWN}`)).statusCode).toBe(404);
    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(429);
    await fastify.close();
  });

  it('sa propre fiche ne coûte rien et reste servie, budget épuisé', async () => {
    const fastify = await app();
    await spend(fastify, 0);

    expect((await get(fastify, `/users/${VIEWER}`)).statusCode).toBe(200);
    await fastify.close();
  });

  it('la fiche d’un ami reste servie, budget épuisé ; celle d’un inconnu non', async () => {
    const fastify = await app();
    await spend(fastify, 0);

    expect((await get(fastify, `/users/${FRIEND}`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(429);
    await fastify.close();
  });

  it('un lecteur sans compte est refusé AVANT le budget : il ne consomme rien de celui de l’inscrit de son adresse', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    expect((await get(fastify, `/users/${UNKNOWN}`, null)).statusCode).toBe(403);
    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(200);
    await fastify.close();
  });

  it('un lecteur sans compte puise dans un budget d’adresse DISTINCT de celui des inscrits', async () => {
    const fastify = await app();
    const ids = Array.from({ length: IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay }, (_, i) => `64e${i.toString(16).padStart(21, '0')}`);
    expect((await admitIdentityLookup(fastify, { viewerId: undefined, ip: '127.0.0.1' }, ids)).allowed).toBe(true);

    expect((await admitIdentityLookup(fastify, { viewerId: undefined, ip: '127.0.0.1' }, [STRANGER])).allowed).toBe(false);
    expect((await get(fastify, `/users/${STRANGER}`)).statusCode).toBe(200);
    await fastify.close();
  });

  it('Redis muet : la fiche d’un inconnu est refusée (503), la sienne et celle d’un ami restent servies', async () => {
    const fastify = await app({ redis: { eval: async () => { throw new Error('ECONNREFUSED'); } } });

    const stranger = await get(fastify, `/users/${STRANGER}`);

    expect(stranger.statusCode).toBe(503);
    expect(stranger.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' });
    expect((await get(fastify, `/users/${VIEWER}`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${FRIEND}`)).statusCode).toBe(200);
    await fastify.close();
  });
});
