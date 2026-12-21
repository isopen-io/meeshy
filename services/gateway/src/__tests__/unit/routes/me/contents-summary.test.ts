/**
 * `GET /users/me/contents/summary` — les trois comptes de « Mes contenus »
 * (#19398, planche `Moi-Actions.dc.html`) : messages favoris, publications
 * enregistrées, packs possédés. De SOI seulement.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { meContentsSummaryRoutes, type ContentsSummaryReaders } from '../../../../routes/me/contents-summary';

const USER = '68b000000000000000000001';
const OTHER = '68b000000000000000000002';

const REGISTERED = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: USER, registeredUser: { id: USER, role: 'USER' } };
const ANONYMOUS = { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: '68b0000000000000000000f1' };

function readersOf(counts: Readonly<Record<string, { starred: number; bookmarks: number; packs: number }>>): ContentsSummaryReaders {
  return {
    starredMessages: async (userId) => counts[userId]?.starred ?? 0,
    bookmarkedPosts: async (userId) => counts[userId]?.bookmarks ?? 0,
    ownedPacks: async (userId) => counts[userId]?.packs ?? 0,
  };
}

async function build(options: { readers: ContentsSummaryReaders; authContext?: Record<string, unknown> | null }): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', {} as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    if (options.authContext === null) return reply.status(401).send({ success: false, error: 'Unauthorized' });
    (request as unknown as Record<string, unknown>).authContext = options.authContext ?? REGISTERED;
    return undefined;
  });
  await app.register(meContentsSummaryRoutes, { readers: options.readers, prefix: '/users' });
  await app.ready();
  return app;
}

const URL = '/users/me/contents/summary';
const COUNTS = { [USER]: { starred: 48, bookmarks: 112, packs: 6 }, [OTHER]: { starred: 1, bookmarks: 2, packs: 3 } };

describe('GET /users/me/contents/summary', () => {
  it('sert les trois comptes du titulaire en un appel', async () => {
    const app = await build({ readers: readersOf(COUNTS) });
    const res = await app.inject({ method: 'GET', url: URL });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ starredMessages: 48, bookmarkedPosts: 112, ownedPacks: 6 });
    expect(res.headers['cache-control']).toBe('private, no-cache');
    await app.close();
  });

  it("ne lit jamais les comptes d'un autre : un `userId` passé en requête est ignoré", async () => {
    const app = await build({ readers: readersOf(COUNTS) });
    const res = await app.inject({ method: 'GET', url: `${URL}?userId=${OTHER}` });

    expect(res.json().data).toEqual({ starredMessages: 48, bookmarkedPosts: 112, ownedPacks: 6 });
    await app.close();
  });

  it('sans compte : 401', async () => {
    const app = await build({ readers: readersOf(COUNTS), authContext: null });
    const res = await app.inject({ method: 'GET', url: URL });

    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('un invité sans compte inscrit : 403, aucun compte', async () => {
    const app = await build({ readers: readersOf(COUNTS), authContext: ANONYMOUS });
    const res = await app.inject({ method: 'GET', url: URL });

    expect(res.statusCode).toBe(403);
    expect(res.payload).not.toContain('112');
    await app.close();
  });

  it('porte un ETag, et rend 304 quand rien n’a changé', async () => {
    const app = await build({ readers: readersOf(COUNTS) });
    const first = await app.inject({ method: 'GET', url: URL });
    const etag = String(first.headers.etag);
    const again = await app.inject({ method: 'GET', url: URL, headers: { 'if-none-match': etag } });

    expect(etag).toMatch(/^"[0-9a-f]+"$/);
    expect(again.statusCode).toBe(304);
    await app.close();
  });

  it("l'ETag change quand un compte change", async () => {
    const before = await build({ readers: readersOf(COUNTS) });
    const after = await build({ readers: readersOf({ ...COUNTS, [USER]: { starred: 49, bookmarks: 112, packs: 6 } }) });
    const a = await before.inject({ method: 'GET', url: URL });
    const b = await after.inject({ method: 'GET', url: URL });

    expect(a.headers.etag).not.toBe(b.headers.etag);
    await before.close();
    await after.close();
  });

  it("une lecture qui échoue rend 500, jamais un compte à zéro qui ferait croire à une liste vide", async () => {
    const app = await build({ readers: { ...readersOf(COUNTS), ownedPacks: async () => { throw new Error('boom'); } } });
    const res = await app.inject({ method: 'GET', url: URL });

    expect(res.statusCode).toBe(500);
    await app.close();
  });
});
