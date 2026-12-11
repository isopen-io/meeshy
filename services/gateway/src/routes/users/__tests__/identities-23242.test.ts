/**
 * #23242 — `GET /users/identities?ids=` sert, par lot et sous ETag, l'identité
 * des personnes qu'un client qui annonce `identity-ref` a reçues réduites à
 * `{ id, identityVersion }`. Mêmes portes que la fiche (`servirProfilPublic`) :
 * un invité sans compte ne lit rien, une personne qui a bloqué le lecteur est
 * ABSENTE (indiscernable d'un identifiant inconnu), la présence n'est jamais
 * servie. Mesuré sur le corps SÉRIALISÉ par le schéma réel de la route.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { identityVersion } from '@meeshy/shared/utils/person-identity';

import { getUserIdentities, MAX_IDENTITIES_PER_REQUEST } from '../identities';

const VIEWER = '64b000000000000000000001';
const BOB = '64b000000000000000000002';
const EVE = '64b000000000000000000003';
const UNKNOWN = '64b000000000000000000009';
const RING = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };

type Row = {
  id: string; username: string; displayName: string | null; avatar: string | null; equippedAvatarRing: string | null;
  blockedUserIds: string[]; isOnline: boolean; lastActiveAt: Date; email: string;
};
const rows: Row[] = [
  { id: BOB, username: 'bob', displayName: 'Bob B.', avatar: 'https://cdn/b.webp', equippedAvatarRing: 'contours-essentiels/filet', blockedUserIds: [], isOnline: true, lastActiveAt: new Date(), email: 'bob@x.io' },
  { id: EVE, username: 'eve', displayName: 'Eve', avatar: null, equippedAvatarRing: null, blockedUserIds: [VIEWER], isOnline: true, lastActiveAt: new Date(), email: 'eve@x.io' },
];

const project = (row: Row, select: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key as keyof Row]]));

const fakePrisma = () => ({
  user: {
    findMany: jest.fn(async ({ where, select }: { where: { id: { in: string[] }; blockedUserIds?: { has: string } }; select: Record<string, unknown> }) =>
      rows
        .filter((row) => where.id.in.includes(row.id))
        .filter((row) => !where.blockedUserIds || row.blockedUserIds.includes(where.blockedUserIds.has))
        .map((row) => project(row, select))),
  },
});

type Viewer = { isAuthenticated: boolean; isAnonymous: boolean; registeredUser?: { id: string } | null; type: string };
const registered: Viewer = { isAuthenticated: true, isAnonymous: false, registeredUser: { id: VIEWER }, type: 'user' };
const guest: Viewer = { isAuthenticated: true, isAnonymous: true, registeredUser: null, type: 'anonymous' };

const app = async (viewer: Viewer, prisma = fakePrisma()) => {
  const fastify = Fastify({ logger: false });
  fastify.decorate('prisma', prisma as never);
  fastify.decorate('authenticate', async (request: { authContext?: Viewer }) => {
    request.authContext = viewer;
  });
  await getUserIdentities(fastify as never);
  await fastify.ready();
  return { fastify, prisma };
};

const get = async (viewer: Viewer, query: string, headers: Record<string, string> = {}) => {
  const { fastify, prisma } = await app(viewer);
  const res = await fastify.inject({ method: 'GET', url: `/users/identities?${query}`, headers });
  await fastify.close();
  return { res, prisma };
};

describe('GET /users/identities — l’identité des personnes réduites, par lot (#23242)', () => {
  it('sert pseudo, nom, avatar, contour et version — la version que les listes ont servie', async () => {
    const { res } = await get(registered, `ids=${BOB}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.people).toEqual([{
      id: BOB, username: 'bob', displayName: 'Bob B.', avatar: 'https://cdn/b.webp',
      profileDecor: { avatarRing: RING },
      identityVersion: identityVersion({ username: 'bob', displayName: 'Bob B.', avatar: 'https://cdn/b.webp', profileDecor: { avatarRing: RING } }),
    }]);
  });

  it('ni présence, ni courriel, ni liste de blocage : rien d’autre que l’identité ne part', async () => {
    const { res, prisma } = await get(registered, `ids=${BOB}`);
    const [person] = res.json().data.people;
    expect(Object.keys(person).sort()).toEqual(['avatar', 'displayName', 'id', 'identityVersion', 'profileDecor', 'username']);
    const selects = prisma.user.findMany.mock.calls.map(([args]) => Object.keys((args as { select: object }).select));
    expect(selects.flat()).not.toEqual(expect.arrayContaining(['isOnline']));
    expect(selects.flat()).not.toEqual(expect.arrayContaining(['email']));
  });

  it('une personne qui a bloqué le lecteur est ABSENTE, comme un identifiant inconnu', async () => {
    const { res } = await get(registered, `ids=${BOB},${EVE},${UNKNOWN}`);
    expect(res.json().data.people.map((p: { id: string }) => p.id)).toEqual([BOB]);
  });

  it('un invité sans compte ne lit aucune identité', async () => {
    const { res, prisma } = await get(guest, `ids=${BOB}`);
    expect(res.statusCode).toBe(403);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('refuse un identifiant qui n’est pas un ObjectId, et un lot trop grand', async () => {
    expect((await get(registered, 'ids=bob')).res.statusCode).toBe(400);
    const tooMany = Array.from({ length: MAX_IDENTITIES_PER_REQUEST + 1 }, (_, i) => `64b0000000000000000${String(10000 + i)}`).join(',');
    expect((await get(registered, `ids=${tooMany}`)).res.statusCode).toBe(400);
  });

  it('sert sous ETag : une revalidation inchangée rend 304 sans corps', async () => {
    const first = (await get(registered, `ids=${BOB}`)).res;
    expect(first.headers['etag']).toBeTruthy();
    expect(first.headers['cache-control']).toContain('private');
    const second = (await get(registered, `ids=${BOB}`, { 'if-none-match': String(first.headers['etag']) })).res;
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
  });

  it('l’ordre et les doublons de la demande ne changent pas la réponse (même ETag)', async () => {
    const a = (await get(registered, `ids=${BOB},${UNKNOWN}`)).res;
    const b = (await get(registered, `ids=${UNKNOWN},${BOB},${BOB}`)).res;
    expect(b.headers['etag']).toBe(a.headers['etag']);
  });
});
