/**
 * La page d'un son suit le blocage dans les deux sens, comme les autres listes, sur un MongoDB RÉEL
 * et par ses deux adresses : `GET /sounds/:id/posts` et `GET /social/posts?scope=sound`.
 *
 * @jest-environment node
 */
import { jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ getNativeClient: () => null }),
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { registerFeedRoutes } from '../../../../routes/posts/feed';
import { registerSoundRoutes } from '../../../../routes/posts/sounds';

jest.setTimeout(120_000);

const READER = 'a1'.repeat(12);
const NEUTRAL = 'a2'.repeat(12);
const BLOCKED = 'b1'.repeat(12);
const BLOCKER = 'b2'.repeat(12);
const AUTHOR = 'b3'.repeat(12);
const SOUND = 'd1'.repeat(12);

const BY_BLOCKED = 'e1'.repeat(12);
const BY_BLOCKER = 'e2'.repeat(12);
const COPY_OF_BLOCKED = 'e3'.repeat(12);
const COPY_OF_AUTHOR = 'e4'.repeat(12);
const BY_AUTHOR = 'e5'.repeat(12);
const NEWEST_FIRST = [BY_BLOCKED, BY_BLOCKER, COPY_OF_BLOCKED, COPY_OF_AUTHOR, BY_AUTHOR];

const DOORS = [
  ['GET /sounds/:id/posts', (query: string) => `/sounds/${SOUND}/posts?${query}`],
  ['GET /social/posts?scope=sound', (query: string) => `/social/posts?scope=sound&soundId=${SOUND}&${query}`],
] as const;

describeWithMongod('la page d’un son et le blocage, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('sound_page'));
    app = Fastify({ logger: false });
    const auth = async (request: FastifyRequest) => {
      const id = String(request.headers['x-account']);
      Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: id, registeredUser: { id, role: 'USER' } } });
    };
    registerFeedRoutes(app, prisma as never, auth, auth);
    registerSoundRoutes(app, prisma as never, auth);
    await app.ready();

    const account = (id: string, username: string, blockedUserIds: string[] = []) =>
      ({ id, username, email: `${username}@example.com`, password: 'x', firstName: 'A', lastName: 'B', blockedUserIds });
    await prisma.user.createMany({
      data: [account(READER, 'lectrice', [BLOCKED]), account(NEUTRAL, 'neutre'), account(BLOCKED, 'bloque'), account(BLOCKER, 'bloqueur', [READER]), account(AUTHOR, 'autrice')],
    });
    await prisma.sound.create({ data: { id: SOUND, uploaderId: AUTHOR, fileUrl: '/f.m4a', title: 'Son', duration: 3, isPublic: true } });
    const reel = (id: string, authorId: string, more: { snapshotAuthorId?: string } = {}) =>
      ({ id, authorId, type: 'REEL' as const, visibility: 'PUBLIC' as const, content: id, ...more });
    await prisma.post.createMany({
      data: [
        reel(BY_BLOCKED, BLOCKED), reel(BY_BLOCKER, BLOCKER),
        reel(COPY_OF_BLOCKED, AUTHOR, { snapshotAuthorId: BLOCKED }), reel(COPY_OF_AUTHOR, NEUTRAL, { snapshotAuthorId: AUTHOR }), reel(BY_AUTHOR, AUTHOR),
      ],
    });
    await prisma.soundUsage.createMany({
      data: NEWEST_FIRST.map((postId, rank) => ({ soundId: SOUND, postId, trackId: 'piste', createdAt: new Date(Date.now() - (rank + 1) * 60_000) })),
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const page = async (url: string, account: string) => {
    const reply = await app.inject({ method: 'GET', url, headers: { 'x-account': account } });
    expect(reply.statusCode).toBe(200);
    const { data, pagination } = reply.json() as { readonly data: readonly { readonly id: string }[]; readonly pagination: { readonly hasMore: boolean; readonly nextCursor: string | null } };
    return { ids: data.map((post) => post.id), pagination };
  };

  it.each(DOORS)('%s : ni l’auteur bloqué, ni celui qui bloque, ni la copie d’un contenu du premier', async (_name, url) => {
    expect(await page(url('limit=20'), READER)).toEqual({ ids: [COPY_OF_AUTHOR, BY_AUTHOR], pagination: { limit: 20, hasMore: false, nextCursor: null } });
  });

  it.each(DOORS)('%s : la page se remplit au-delà des contenus écartés, et la suivante aussi', async (_name, url) => {
    const first = await page(url('limit=1'), READER);
    expect([first.ids, first.pagination.hasMore]).toEqual([[COPY_OF_AUTHOR], true]);

    const second = await page(url(`limit=1&cursor=${encodeURIComponent(String(first.pagination.nextCursor))}`), READER);
    expect([second.ids, second.pagination.hasMore]).toEqual([[BY_AUTHOR], false]);
  });

  it.each(DOORS)('%s : qui n’a aucun blocage lit toute la page, dans l’ordre des utilisations', async (_name, url) => {
    expect((await page(url('limit=20'), NEUTRAL)).ids).toEqual(NEWEST_FIRST);
  });
});
