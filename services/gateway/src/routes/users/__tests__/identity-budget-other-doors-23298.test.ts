/**
 * #23298 — les autres portes qui servent une personne lue par identifiant ou par pseudo
 * puisent dans le budget d'identités distinctes (`utils/identity-lookup-budget.ts`), par
 * le site des fiches (`profile-identity-budget.ts`) : statistiques d'un compte, stories à
 * la une, fil d'un auteur (cible et alias), et la carte `og` d'une fiche.
 *
 * Le chemin nominal ne paie qu'une fois : la fiche, ses chiffres, ses stories à la une et
 * ses publications désignent la même personne, donc le même identifiant de l'ensemble.
 * Soi ne paie rien ; un ami reste servi quand le budget refuse.
 *
 * La carte `og` est lue par des robots d'aperçu sans compte : elle puise dans le budget
 * des lecteurs sans compte de leur adresse, et au refus elle sert l'aperçu GÉNÉRIQUE
 * (la page) et l'image de marque (l'image) — jamais un 429, jamais un 404 qui dirait
 * qu'un pseudo existe.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

const VIEWER = '64c000000000000000000001';
const STRANGER = '64c0000000000000000000aa';
const FRIEND = '64c0000000000000000000bb';
const UNKNOWN = '64c0000000000000000000cc';

jest.mock('../../../services/friendship', () => ({
  ...(jest.requireActual('../../../services/friendship') as object),
  amitieAcceptee: async (_prisma: unknown, a: string, b: string) => [a, b].includes(VIEWER) && [a, b].includes(FRIEND),
}));
jest.mock('../../user-stats', () => ({
  ...(jest.requireActual('../../user-stats') as object),
  computeUserStats: async () => ({ totalConversations: 1 }),
  servedUserStats: (stats: unknown) => stats,
}));
jest.mock('../../../services/relations/profileFigures', () => ({ profileFiguresOpen: async () => false }));
jest.mock('../../../services/profile-addresses/address-link-gate', () => ({
  ...(jest.requireActual('../../../services/profile-addresses/address-link-gate') as object),
  ownerIsActive: async () => true,
}));
jest.mock('../profile-block-gate', () => ({
  ...(jest.requireActual('../profile-block-gate') as object),
  targetHasBlockedViewer: async () => false,
}));
jest.mock('../../../services/posts/storyHighlights', () => ({
  ...(jest.requireActual('../../../services/posts/storyHighlights') as object),
  readStoryHighlights: async () => [],
}));
const mockGetUserPosts = jest.fn(async () => ({ items: [], hasMore: false, nextCursor: null }));
jest.mock('../../../services/PostFeedService', () => ({
  PostFeedService: jest.fn().mockImplementation(() => ({ getUserPosts: () => mockGetUserPosts() })),
}));
jest.mock('../../../services/CacheStore', () => ({ getCacheStore: jest.fn(() => ({})) }));

import { getUserStats } from '../preferences';
import { storyHighlightRoutes } from '../story-highlights';
import { registerFeedRoutes } from '../../posts/feed';
import { registerLinkUnfurlRoute } from '../../links/unfurl';
import { createKeyedPngCache } from '../../../services/linkUnfurl/ogImage/cache';
import type { PersonOgCard } from '../../../services/linkUnfurl/person';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { admitIdentityLookup, IDENTITY_LOOKUP_BUDGET } from '../../../utils/identity-lookup-budget';

const ORIGIN = 'https://staging.meeshy.me';
const BRAND_IMAGE = `${ORIGIN}/og/invitation-v1.png`;

const people: Record<string, { id: string; username: string }> = {
  [VIEWER]: { id: VIEWER, username: 'moi' },
  [STRANGER]: { id: STRANGER, username: 'amani' },
  [FRIEND]: { id: FRIEND, username: 'ami' },
};

const personRow = (id: string) => ({
  ...people[id],
  createdAt: new Date('2025-01-01T00:00:00Z'),
  displayName: `Personne ${people[id].username}`,
  avatar: null,
  banner: null,
  bio: 'Bio publique.',
  city: null,
  cityCircle: null,
  profileAccentColor: '#FF6B6B',
  systemLanguage: 'fr',
  regionalLanguage: null,
  customDestinationLanguage: null,
  deviceLocale: null,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
});

const findFirst = jest.fn(async (args: { where: { id?: string; username?: { equals: string } } }) => {
  const id = args.where.id ?? Object.keys(people).find((key) => people[key].username === args.where.username?.equals.toLowerCase());
  return id && people[id] ? personRow(id) : null;
});

const prisma = {
  user: { findFirst },
  userPreferences: { findMany: async (args: { where: { userId: { in: string[] } } }) => args.where.userId.in.map((userId) => ({ userId, privacy: {} })) },
  userPreference: { findMany: async () => [] },
};

const authFromHeader = async (request: FastifyRequest) => {
  const who = request.headers['x-viewer'];
  (request as unknown as { authContext: unknown }).authContext = typeof who === 'string'
    ? { isAuthenticated: true, isAnonymous: false, type: 'user', userId: who, registeredUser: { id: who, role: 'USER' } }
    : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' };
};

const app = async (options: { readonly redis?: { eval: (...args: unknown[]) => Promise<unknown> } } = {}) => {
  const fastify = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  fastify.decorate('prisma', prisma as never);
  fastify.decorate('redis', (options.redis ?? undefined) as never);
  fastify.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    if (typeof request.headers['x-viewer'] !== 'string') return reply.code(401).send({ success: false, error: 'Unauthorized' });
    await authFromHeader(request);
  });
  await fastify.register(rateLimit, { global: false, skipOnError: true });
  await getUserStats(fastify);
  await storyHighlightRoutes(fastify);
  registerFeedRoutes(fastify, prisma as never, authFromHeader as never, authFromHeader as never);
  registerLinkUnfurlRoute(fastify, {
    prisma: prisma as never,
    origin: ORIGIN,
    namedPersonCard: true,
    personOgImages: () => createKeyedPngCache<PersonOgCard>({
      store: () => ({ head: async () => null, read: async () => null, write: async () => undefined, remove: async () => undefined }),
      compose: async () => Buffer.from('png'),
      keyOf: (card, version) => `og-images/people/${card.userId}/${version}.png`,
    }),
  });
  await fastify.ready();
  return fastify;
};

const drained = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i.toString(16).padStart(21, '0')}`);

/** Le budget du compte (ou, `viewerId` absent, celui des lecteurs sans compte de l'adresse) ne garde que `left` identifiants neufs. */
const spend = async (fastify: FastifyInstance, left: number, viewer: string | null = VIEWER) => {
  const viewerId = viewer ?? undefined;
  const max = viewerId ? IDENTITY_LOOKUP_BUDGET.distinctPerDay : IDENTITY_LOOKUP_BUDGET.distinctPerAddressPerDay;
  const verdict = await admitIdentityLookup(fastify, { viewerId, ip: '127.0.0.1' }, drained(max - left, viewerId ? '64d' : '64e'));
  expect(verdict.allowed).toBe(true);
};

const get = (fastify: FastifyInstance, url: string, viewer: string | null = VIEWER) =>
  fastify.inject({ method: 'GET', url, headers: viewer ? { 'x-viewer': viewer } : {} });

const ogTitle = (html: string) => html.match(/<meta property="og:title" content="([^"]*)"/)?.[1];

beforeEach(() => {
  clearPrivacyPreferencesCache();
  findFirst.mockClear();
  mockGetUserPosts.mockClear();
});

const doorsOf = (id: string) => [
  ['GET /users/:userId/stats', `/users/${id}/stats`],
  ['GET /users/:id/highlights', `/users/${id}/highlights`],
  ['GET /social/posts?scope=author', `/social/posts?scope=author&authorId=${id}`],
  ['GET /posts/user/:userId', `/posts/user/${id}`],
] as const;

describe('les portes d’une personne lue par identifiant paient le budget d’identités distinctes (#23298)', () => {
  it.each(doorsOf(STRANGER))('%s : budget épuisé ⇒ 429 IDENTITY_LOOKUP_BUDGET_EXCEEDED et Retry-After', async (_name, url) => {
    const fastify = await app();
    await spend(fastify, 0);

    const res = await get(fastify, url);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    await fastify.close();
  });

  it.each(doorsOf(VIEWER))('%s : soi ne paie rien, budget épuisé', async (_name, url) => {
    const fastify = await app();
    await spend(fastify, 0);

    expect((await get(fastify, url)).statusCode).toBe(200);
    await fastify.close();
  });

  it.each(doorsOf(FRIEND))('%s : un ami reste servi, budget épuisé', async (_name, url) => {
    const fastify = await app();
    await spend(fastify, 0);

    expect((await get(fastify, url)).statusCode).toBe(200);
    await fastify.close();
  });

  it('la personne d’une fiche ne coûte qu’une fois : chiffres, stories à la une et publications la relisent gratuitement', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    for (const [, url] of doorsOf(STRANGER)) expect((await get(fastify, url)).statusCode).toBe(200);
    expect((await get(fastify, `/users/amani/stats`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${UNKNOWN}/highlights`)).statusCode).toBe(429);
    await fastify.close();
  });

  it('un ObjectId en majuscules désigne la même personne : il ne coûte pas une seconde fois', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    expect((await get(fastify, `/users/${STRANGER}/highlights`)).statusCode).toBe(200);
    expect((await get(fastify, `/users/${STRANGER.toUpperCase()}/highlights`)).statusCode).toBe(200);
    expect((await get(fastify, `/social/posts?scope=author&authorId=${STRANGER.toUpperCase()}`)).statusCode).toBe(200);
    await fastify.close();
  });

  it('un pseudo inconnu coûte sur les chiffres : le 404 n’est pas un oracle gratuit', async () => {
    const fastify = await app();
    await spend(fastify, 1);

    expect((await get(fastify, `/users/personne/stats`)).statusCode).toBe(404);
    expect((await get(fastify, `/users/autre-personne/stats`)).statusCode).toBe(429);
    await fastify.close();
  });

  it('un lecteur sans compte du fil d’un auteur puise dans le budget des lecteurs sans compte de son adresse', async () => {
    const fastify = await app();
    await spend(fastify, 0, null);

    expect((await get(fastify, `/social/posts?scope=author&authorId=${STRANGER}`, null)).statusCode).toBe(429);
    expect((await get(fastify, `/social/posts?scope=author&authorId=${STRANGER}`)).statusCode).toBe(200);
    await fastify.close();
  });

  it('Redis muet : la porte d’un inconnu rend 503, la sienne reste servie', async () => {
    const fastify = await app({ redis: { eval: async () => { throw new Error('ECONNREFUSED'); } } });

    const stranger = await get(fastify, `/users/${STRANGER}/highlights`);

    expect(stranger.statusCode).toBe(503);
    expect(stranger.json()).toMatchObject({ code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' });
    expect((await get(fastify, `/users/${VIEWER}/highlights`)).statusCode).toBe(200);
    await fastify.close();
  });
});

describe('la carte og d’une fiche paie le budget des lecteurs sans compte, et dégrade vers le générique (#23298)', () => {
  it('dans le budget : la page et son image nomment la personne, et ne coûtent qu’une fois ensemble', async () => {
    const fastify = await app();
    await spend(fastify, 1, null);

    const page = await get(fastify, '/people/amani/og', null);
    const image = await get(fastify, '/people/amani/og.png', null);
    const other = await get(fastify, '/people/ami/og', null);

    expect(page.statusCode).toBe(200);
    expect(ogTitle(page.body)).toContain('@amani');
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(other.statusCode).toBe(200);
    expect(ogTitle(other.body)).not.toContain('@ami');
    await fastify.close();
  });

  it('budget épuisé : la page sert l’aperçu générique, jamais un 429 ni le nom', async () => {
    const fastify = await app();
    await spend(fastify, 0, null);

    const page = await get(fastify, '/people/amani/og', null);

    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain('amani');
    expect(page.headers['cache-control']).toBe('no-store');
    await fastify.close();
  });

  it('une carte lue puis gardée par la passerelle ne se sert pas à une autre adresse dont le budget est épuisé', async () => {
    const fastify = await app();
    expect(ogTitle((await fastify.inject({ method: 'GET', url: '/people/amani/og', remoteAddress: '10.0.0.9' })).body)).toContain('@amani');
    await spend(fastify, 0, null);

    const page = await get(fastify, '/people/amani/og', null);

    expect(page.body).not.toContain('amani');
    await fastify.close();
  });

  it('budget épuisé : l’image redirige vers l’image de marque, pour un pseudo connu comme inconnu', async () => {
    const fastify = await app();
    await spend(fastify, 0, null);

    const known = await get(fastify, '/people/amani/og.png', null);
    const unknown = await get(fastify, '/people/personne/og.png', null);

    expect([known.statusCode, known.headers.location]).toEqual([302, BRAND_IMAGE]);
    expect([unknown.statusCode, unknown.headers.location]).toEqual([302, BRAND_IMAGE]);
    expect(String(known.headers['cache-control'])).toContain('no-store');
    await fastify.close();
  });

  it('un pseudo inconnu coûte autant qu’un connu : le 404 de l’image n’est pas un oracle gratuit', async () => {
    const fastify = await app();
    await spend(fastify, 1, null);

    expect((await get(fastify, '/people/personne/og.png', null)).statusCode).toBe(404);
    expect((await get(fastify, '/people/amani/og.png', null)).statusCode).toBe(302);
    await fastify.close();
  });

  it('Redis muet : la page sert le générique et l’image la marque', async () => {
    const fastify = await app({ redis: { eval: async () => { throw new Error('ECONNREFUSED'); } } });

    const page = await get(fastify, '/people/amani/og', null);
    const image = await get(fastify, '/people/amani/og.png', null);

    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain('amani');
    expect([image.statusCode, image.headers.location]).toEqual([302, BRAND_IMAGE]);
    await fastify.close();
  });
});
