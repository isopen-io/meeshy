/**
 * #7416 — les sites qui changent l'accès à une publication réévaluent ses
 * salles : l'édition de l'audience ou des références (`PUT /posts/:postId`,
 * APRÈS la réconciliation des mentions), les écrivains de lien qui passent par
 * `forgetFriends` (acceptation, rupture, baisse, rituel) et le blocage.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    updatePost: async () => ({ id: '507f1f77bcf86cd799439022', content: 'Updated', type: 'POST', visibility: 'PRIVATE' }),
  })),
}));
jest.mock('../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translatePost: jest.fn<any>().mockResolvedValue(undefined), translateOnDemand: jest.fn<any>().mockResolvedValue(undefined) } },
}));
jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]),
  MentionService: jest.fn().mockImplementation(() => ({ extractMentions: () => [], resolveUsernames: async () => new Map(), createPostMentions: async () => undefined })),
}));
jest.mock('../../../services/HashtagService', () => ({
  HashtagService: jest.fn().mockImplementation(() => ({ extractHashtags: () => [], createPostHashtags: async () => undefined, reconcileRemovedHashtags: async () => undefined })),
}));
jest.mock('../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}) }));
jest.mock('../../../utils/sanitize.js', () => ({ SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) } }));
const order: string[] = [];
jest.mock('../../../services/posts/postMentions', () => ({
  ...(jest.requireActual('../../../services/posts/postMentions') as object),
  reconcilePostMentions: jest.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    order.push('reconcile');
    return { reconciled: false, mentionedUserIds: [] };
  }),
}));
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => ({ del: async () => undefined, getNativeClient: () => ({ incr: async () => 1, pexpire: async () => 1, pttl: async () => -1 }) }),
}));

import { registerCoreRoutes } from '../../../routes/posts/core';
import { registerClientMutationIdHook } from '../../../middleware/clientMutationId';
import { forgetFriends } from '../../../services/relations/relationCaches';

const AUTHOR = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const POST = '507f1f77bcf86cd799439022';

const privatePost = {
  id: POST, authorId: AUTHOR, visibility: 'PRIVATE', visibilityUserIds: [], expiresAt: null, communityId: null,
  type: 'POST', isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false,
};

function readerSocket() {
  const rooms = new Set([ROOMS.user(READER), ROOMS.post(POST)]);
  const leave = jest.fn((room: string) => { order.push('leave'); rooms.delete(room); });
  return { rooms, leave };
}

const socketIOHandlerOver = (sockets: ReadonlyArray<ReturnType<typeof readerSocket>>) => ({
  getManager: () => ({ getIO: () => ({ in: (room: string) => ({ fetchSockets: async () => sockets.filter((s) => s.rooms.has(room)) }) }) }),
});

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

const findFirst = async (args: any) => (args?.select?.commentsDisabled && args.where.id === POST ? privatePost : null);

async function buildApp(socket: ReturnType<typeof readerSocket>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const prisma = { post: { findUnique: async () => ({ type: 'POST' }), findFirst, updateMany: async () => ({ count: 0 }) } } as any;
  app.decorate('notificationService', { createPostMentionNotificationsBatch: async () => undefined } as any);
  app.decorate('socketIOHandler', socketIOHandlerOver([socket]) as any);
  registerClientMutationIdHook(app);
  const requiredAuth = async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, registeredUser: { emailVerifiedAt: new Date(), id: AUTHOR, role: 'USER' } };
  };
  registerCoreRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

describe('PUT /posts/:postId — l’audience change', () => {
  it('fait sortir de la salle le lecteur que la nouvelle audience exclut', async () => {
    const socket = readerSocket();
    const app = await buildApp(socket);
    const res = await app.inject({ method: 'PUT', url: `/posts/${POST}`, payload: { visibility: 'PRIVATE' } });
    await settle();
    expect(res.statusCode).toBe(200);
    expect(socket.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('réévalue APRÈS la réconciliation des mentions : le verdict lit les références d’après l’édition', async () => {
    order.length = 0;
    const socket = readerSocket();
    const app = await buildApp(socket);
    const res = await app.inject({ method: 'PUT', url: `/posts/${POST}`, payload: { visibility: 'PRIVATE' } });
    await settle();
    expect(res.statusCode).toBe(200);
    expect(order).toEqual(['reconcile', 'leave']);
    await app.close();
  });

  it('une édition du texte (une mention retirée) réévalue la salle', async () => {
    const socket = readerSocket();
    const app = await buildApp(socket);
    const res = await app.inject({ method: 'PUT', url: `/posts/${POST}`, payload: { content: 'Autre texte' } });
    await settle();
    expect(res.statusCode).toBe(200);
    expect(socket.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('des références déclarées retirées (`mentions: []`) réévaluent la salle', async () => {
    const socket = readerSocket();
    const app = await buildApp(socket);
    const res = await app.inject({ method: 'PUT', url: `/posts/${POST}`, payload: { mentions: [] } });
    await settle();
    expect(res.statusCode).toBe(200);
    expect(socket.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    await app.close();
  });

  it('une édition qui ne touche ni l’audience ni les références ne réévalue rien', async () => {
    const socket = readerSocket();
    const app = await buildApp(socket);
    const res = await app.inject({ method: 'PUT', url: `/posts/${POST}`, payload: { moodEmoji: '🙂' } });
    await settle();
    expect(res.statusCode).toBe(200);
    expect(socket.leave).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('forgetFriends — un lien change', () => {
  it('fait sortir le lecteur des salles que le lien ne lui ouvre plus', async () => {
    const socket = readerSocket();
    const fastify = {
      prisma: { post: { findFirst } },
      socialEvents: { invalidateFriendsCache: jest.fn() },
      socketIOHandler: socketIOHandlerOver([socket]),
      log: { error: jest.fn(), warn: jest.fn() },
    };
    await forgetFriends(fastify as never, [READER, AUTHOR]);
    await settle();
    expect(socket.leave).toHaveBeenCalledWith(ROOMS.post(POST));
  });
});
