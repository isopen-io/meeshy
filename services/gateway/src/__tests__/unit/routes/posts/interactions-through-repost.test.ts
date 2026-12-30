/**
 * #9584 — `POST /posts/:postId/like` depuis la carte d'une REPUBLICATION
 * SIMPLE : le like atterrit sur l'original (`resolveReactionTarget`, vrai
 * module) et la route fait descendre la republication traversée — identifiant
 * et auteur, déjà lus et vérifiés par la résolution — pour qu'elle reçoive son
 * PROPRE crédit.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyRequest } from 'fastify';

const mockLikePost = jest.fn<any>();
const mockUnlikePost = jest.fn<any>();

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    likePost: (...args: any[]) => mockLikePost(...args),
    unlikePost: (...args: any[]) => mockUnlikePost(...args),
    getPostById: jest.fn<any>(),
  })),
}));
jest.mock('../../../../services/MediaService', () => ({ MediaService: jest.fn().mockImplementation(() => ({})) }));
jest.mock('../../../../services/MentionService', () => ({ resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]) }));
jest.mock('../../../../services/TrackingLinkService', () => ({
  resolveFrontendBaseUrl: jest.fn<any>().mockReturnValue('https://app.example.com'),
  TrackingLinkService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('../../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}) }));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ getNativeClient: () => ({ incr: async () => 1, pexpire: async () => 1, pttl: async () => -1 }) }),
}));

import { registerInteractionRoutes } from '../../../../routes/posts/interactions';
import { directContactOnly } from '../../../helpers/direct-contact-double';
import { DailyGestureLimitReached } from '../../../../services/engagement/DailyGestureGate';

const READER = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd799439044';
const REPOSTER = '507f1f77bcf86cd799439066';
const REPOST = '507f1f77bcf86cd799439022';
const ORIGINAL = '507f1f77bcf86cd799439077';

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  authorId: AUTHOR,
  visibility: 'PUBLIC',
  visibilityUserIds: [] as string[],
  type: 'POST',
  expiresAt: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  deletedAt: null,
  ...extra,
});

async function like(posts: Record<string, ReturnType<typeof row>>, url: string, over: Record<string, unknown> = {}, method: 'POST' | 'DELETE' = 'POST') {
  const prisma = {
    post: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) => Promise.resolve(posts[where.id] ?? null)),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    ...over,
  };
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  const auth = async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, registeredUser: { id: READER, role: 'USER', username: 'alice' } };
  };
  registerInteractionRoutes(app, prisma as never, auth);
  await app.ready();
  const res = await app.inject({ method, url, payload: { emoji: '👍' } });
  await app.close();
  return res;
}

beforeEach(() => {
  mockLikePost.mockReset().mockImplementation(async (postId: string) => ({
    ...row(postId),
    likeCount: 1,
    reactionSummary: { '👍': 1 },
    postMentions: [],
  }));
});

describe('POST /posts/:postId/like — par où le like est passé (#9584)', () => {
  it('depuis une republication simple : like posé sur l’original, la republication traversée descend avec son auteur', async () => {
    const res = await like(
      { [REPOST]: row(REPOST, { authorId: REPOSTER, repostOfId: ORIGINAL, originalRepostOfId: ORIGINAL }), [ORIGINAL]: row(ORIGINAL) },
      `/posts/${REPOST}/like`,
    );

    expect(res.statusCode).toBe(200);
    expect(mockLikePost).toHaveBeenCalledWith(ORIGINAL, READER, '👍', { through: expect.objectContaining({ id: REPOST, authorId: REPOSTER, type: 'POST' }) });
  });

  it('sur un post ordinaire : aucune republication traversée', async () => {
    await like({ [ORIGINAL]: row(ORIGINAL) }, `/posts/${ORIGINAL}/like`);

    expect(mockLikePost.mock.calls[0]?.[3]).toEqual({ through: undefined });
  });

  it('sur une citation : le like reste sur la citation, aucune republication nommée', async () => {
    await like(
      { [REPOST]: row(REPOST, { isQuote: true, repostOfId: ORIGINAL, originalRepostOfId: ORIGINAL }), [ORIGINAL]: row(ORIGINAL) },
      `/posts/${REPOST}/like`,
    );

    expect(mockLikePost.mock.calls[0]?.[0]).toBe(REPOST);
    expect(mockLikePost.mock.calls[0]?.[3]).toEqual({ through: undefined });
  });
});

describe('POST /posts/:postId/like au-delà de la limite quotidienne (#9584)', () => {
  it('429 DAILY_REACTION_LIMIT avec l’instant de la remise à zéro, les secondes qui y mènent et la limite', async () => {
    const resetAt = new Date(Date.now() + 7_200_000);
    mockLikePost.mockRejectedValue(new DailyGestureLimitReached('reaction', 'original', 100, resetAt));

    const res = await like({ [ORIGINAL]: row(ORIGINAL) }, `/posts/${ORIGINAL}/like`);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({
      success: false,
      code: 'DAILY_REACTION_LIMIT',
      resetAt: resetAt.toISOString(),
      limit: 100,
      path: 'original',
    });
    expect(Number(res.headers['retry-after'])).toBe(res.json().retryAfter);
    expect(res.json().retryAfter).toBeGreaterThan(7190);
  });
});

describe('une story « Amis » vue par un contact direct (#26885)', () => {
  const story = { [ORIGINAL]: row(ORIGINAL, { type: 'STORY', visibility: 'FRIENDS' }) };

  it('sa réaction est acceptée, et se retire', async () => {
    mockUnlikePost.mockResolvedValue({ post: { ...row(ORIGINAL), likeCount: 0, reactionSummary: {}, postMentions: [] }, removedEmoji: '👍' });

    expect((await like(story, `/posts/${ORIGINAL}/like`, directContactOnly())).statusCode).toBe(200);
    expect(mockLikePost.mock.calls[0]?.slice(0, 3)).toEqual([ORIGINAL, READER, '👍']);
    await like(story, `/posts/${ORIGINAL}/like`, directContactOnly(), 'DELETE');
    expect(mockUnlikePost.mock.calls[0]?.slice(0, 2)).toEqual([ORIGINAL, READER]);
  });

  it('une publication « Amis » lui reste fermée', async () => {
    const post = { [ORIGINAL]: row(ORIGINAL, { visibility: 'FRIENDS' }) };
    expect((await like(post, `/posts/${ORIGINAL}/like`, directContactOnly())).statusCode).toBe(404);
  });
});
