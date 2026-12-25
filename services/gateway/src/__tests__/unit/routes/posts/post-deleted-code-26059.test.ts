/**
 * #26059 — `GET /posts/:postId` dit `POST_DELETED` à qui pourrait lire la
 * publication si elle n'était pas supprimée, et à personne d'autre.
 *
 * La route, `PostService` et le filtre d'audience sont les vrais ; le `where`
 * est réellement évalué.
 *
 * @jest-environment node
 */
import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { findFirstIn, type MongoDocument } from '../../../helpers/mongo-where';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../services/posts/communityVisibility', () => ({
  getCommunityCoMemberIds: jest.fn<any>(async () => []),
  getReadableCommunityIds: jest.fn<any>(async () => []),
}));
jest.mock('../../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstanceSync: jest.fn<any>().mockReturnValue(null) } }));
jest.mock('../../../../services/posts/PostTranslationService', () => ({ PostTranslationService: { shared: {} } }));
jest.mock('../../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn().mockReturnValue({}) }));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async () => null, set: async () => undefined, setex: async () => undefined, del: async () => 0,
    getNativeClient: () => null, isAvailable: () => false,
  }),
}));

import { registerCoreRoutes } from '../../../../routes/posts/core';

const POST_ID = '507f1f77bcf86cd799439022';
const READER = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd799439033';
const DELETED_AT = new Date('2026-12-20T10:00:00.000Z');
const BEFORE = new Date('2026-12-20T09:00:00.000Z');
const AFTER = new Date('2026-12-20T11:00:00.000Z');

const publication = (over: MongoDocument = {}): MongoDocument => ({
  id: POST_ID, authorId: AUTHOR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [], snapshotAuthorId: null,
  deletedAt: DELETED_AT, expiresAt: null, repostOfId: null, originalRepostOfId: null, repostOf: null, isQuote: false,
  postMentions: [], author: { isActive: true, deletedAt: null, deactivatedAt: null }, ...over,
});

type World = {
  readonly rows?: readonly MongoDocument[];
  readonly viewer?: string | null;
  readonly blocked?: 'by-author' | 'by-reader';
  readonly mentioned?: boolean;
  readonly postReads?: (arg: any) => Promise<unknown>;
};

const apps: FastifyInstance[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

async function read({ rows = [publication()], viewer = READER, blocked, mentioned = false, postReads }: World) {
  const pair = blocked === 'by-author' ? [AUTHOR, READER] : [READER, AUTHOR];
  const findFirst = jest.fn<any>(postReads ?? findFirstIn([...rows]));
  const prisma = {
    user: withBlockRawRead({
      findMany: jest.fn<any>(async () => (blocked === 'by-author' ? [{ id: AUTHOR }] : [])),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: blocked === 'by-reader' ? [AUTHOR] : [] })),
      findFirst: jest.fn<any>(async ({ where }: any) =>
        blocked && (where?.OR ?? []).some((c: any) => c?.id === pair[0] && c?.blockedUserIds?.has === pair[1]) ? { id: 'x' } : null),
    }),
    participant: { findMany: jest.fn<any>(async () => []) },
    friendRequest: { findMany: jest.fn<any>(async () => []) },
    communityMember: { findMany: jest.fn<any>(async () => []) },
    post: { findFirst },
    postMention: { findUnique: jest.fn<any>(async () => (mentioned ? { expiredViewAt: null } : null)) },
  } as any;
  const app = Fastify({ logger: false });
  apps.push(app);
  const optionalAuth = async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = viewer === null
      ? { isAuthenticated: false, type: 'anonymous', registeredUser: undefined }
      : { isAuthenticated: true, type: 'jwt', registeredUser: { id: viewer, role: 'USER', emailVerifiedAt: new Date() } };
  };
  app.decorate('notificationService', {} as never);
  registerCoreRoutes(app, prisma, optionalAuth as never, optionalAuth);
  await app.ready();
  const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}` });
  return { status: res.statusCode, body: res.body, code: res.json().code as string | undefined };
}

describe('GET /posts/:postId — une publication supprimée le dit à qui pouvait la lire (#26059)', () => {
  it.each([
    ['publique', publication()],
    ['la sienne, privée', publication({ authorId: READER, visibility: 'PRIVATE' })],
    ['réservée à une liste où il figure', publication({ visibility: 'ONLY', visibilityUserIds: [READER] })],
    ['une humeur supprimée avant son échéance', publication({ type: 'STATUS', expiresAt: AFTER })],
  ])('%s', async (_label, row) => {
    expect(await read({ rows: [row] })).toMatchObject({ status: 404, code: 'POST_DELETED' });
  });

  it.each([
    ['inconnue', { rows: [] }],
    ['vivante mais réservée à d’autres', { rows: [(({ deletedAt: _gone, ...alive }) => ({ ...alive, visibility: 'PRIVATE' }))(publication())] }],
    ['supprimée, réservée à d’autres', { rows: [publication({ visibility: 'PRIVATE' })] }],
    ['supprimée, d’un auteur qui l’a bloqué', { blocked: 'by-author' as const }],
    ['supprimée, d’un auteur qu’il a bloqué', { blocked: 'by-reader' as const }],
    ['supprimée, ouverte par la seule mention', { rows: [publication({ visibility: 'FRIENDS' })], mentioned: true }],
    ['une humeur balayée après son échéance', { rows: [publication({ type: 'STATUS', expiresAt: BEFORE })] }],
    ['une humeur balayée à l’instant de son échéance', { rows: [publication({ type: 'STATUS', expiresAt: DELETED_AT })] }],
    ['supprimée, lue sans compte', { viewer: null }],
  ] as readonly (readonly [string, World])[])('%s : la même réponse, à l’octet près', async (_label, world) => {
    const unknown = await read({ rows: [] });
    expect(unknown).toMatchObject({ status: 404, code: 'POST_NOT_FOUND' });
    expect(await read(world)).toEqual(unknown);
  });

  it('une base en panne ne se lit ni comme une suppression ni comme une absence', async () => {
    let calls = 0;
    const answer = await read({ postReads: async (arg) => {
      calls += 1;
      if (arg.where.deletedAt?.isSet === false) return null;
      throw new Error('base injoignable');
    } });
    expect(calls).toBeGreaterThan(1);
    expect(answer).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });
});
