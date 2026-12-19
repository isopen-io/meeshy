/**
 * Integration test — comment notification dedup (priority: user_mentioned wins).
 *
 * Replying to a comment WHILE mentioning that comment's author must send the
 * recipient ONLY the higher-priority `user_mentioned` notification, never the
 * lower-priority `comment_reply` on top of it. Same rule for a top-level
 * comment that mentions the post author (post_comment is suppressed).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const mockAddComment = jest.fn<() => Promise<unknown>>();
const mockExtractMentions = jest.fn<(content: string) => string[]>();
const mockResolveUsernames = jest.fn<() => Promise<Map<string, { id: string }>>>();
const mockCreateCommentMentions = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockResolveMentionedUsers = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([]);

jest.mock('../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: jest.fn<() => Promise<unknown>>().mockResolvedValue({ items: [], hasMore: false }),
    getReplies: jest.fn<() => Promise<unknown>>().mockResolvedValue({ items: [], hasMore: false }),
    addComment: (...args: unknown[]) => mockAddComment(...(args as [])),
    likeComment: jest.fn(),
    unlikeComment: jest.fn(),
    deleteComment: jest.fn(),
  })),
}));

// La loi de portée des mentions (#24762) a ses témoins propres
// (`commentMentionReach-24762.test.ts`) ; ici elle admet tout candidat, pour que
// ces cas éprouvent ce qu'ils nomment — priorité et audience des notifications.
jest.mock('../../../services/posts/postMentionReach', () => ({
  reachablePostMentions: async (_prisma: unknown, params: { candidateIds: readonly string[] }) =>
    new Set(params.candidateIds),
}));

jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: (...args: unknown[]) => mockResolveMentionedUsers(...(args as [])),
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: (...args: unknown[]) => mockExtractMentions(...(args as [string])),
    resolveUsernames: (...args: unknown[]) => mockResolveUsernames(...(args as [])),
    createCommentMentions: (...args: unknown[]) => mockCreateCommentMentions(...(args as [])),
  })),
}));

jest.mock('../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: {
    shared: { translateComment: jest.fn<() => Promise<void>>().mockResolvedValue(undefined) },
  },
}));

jest.mock('../../../services/posts/PostAudioService', () => ({
  PostAudioService: {
    shared: { processPostAudio: jest.fn<() => Promise<void>>().mockResolvedValue(undefined) },
  },
}));

jest.mock('../../../middleware/rate-limiter', () => ({
  createPostRouteRateLimitConfig: jest.fn<() => Record<string, unknown>>().mockReturnValue({}),
}));

jest.mock('../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn().mockImplementation(({ op }: any) => op()),
}));

const notif = {
  createCommentReplyNotification: jest.fn<() => Promise<unknown>>().mockResolvedValue(null),
  // Typé avec ses arguments : l'audience transmise (auteur + visibilité du post)
  // fait partie de ce que ces cas vérifient.
  createCommentMentionNotificationsBatch: jest.fn<(params: Record<string, unknown>) => Promise<void>>().mockResolvedValue(undefined),
  createPostCommentNotification: jest.fn<() => Promise<unknown>>().mockResolvedValue(null),
  createStoryCommentNotificationsBatch: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
};

const prismaPostFindUnique = jest.fn<() => Promise<unknown>>();
const prismaCommentFindUnique = jest.fn<() => Promise<unknown>>();

/**
 * Audience déclarée PUBLIC : les routes du fil consultent désormais
 * `Post.visibility` avant d'écrire (`loadPostAcl`). Ce fichier porte sur la
 * PRIORITÉ entre notifications (user_mentioned > comment_reply > post_comment),
 * pas sur le droit de voir — couvert par `unit/routes/posts/comments-audience`.
 */
const PUBLIC_ACL = { authorId: 'user-bob', visibility: 'PUBLIC', visibilityUserIds: [] };

/** ObjectId Mongo valide (24 hex) — l'id d'URL, désormais gardé par `isValidObjectId`
 *  avant d'atteindre Prisma (`resolveInteractionTarget`, #6557). */
const POST_ID = '507f191e810c19729de860ea';

const prisma = {
  user: { findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue(null) },
  post: {
    findUnique: prismaPostFindUnique,
    findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue(PUBLIC_ACL),
  },
  postComment: {
    findUnique: prismaCommentFindUnique,
    findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue({ postId: POST_ID, post: PUBLIC_ACL }),
  },
} as unknown as PrismaClient;

const COMMENTER_ID = 'user-commenter';

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  (app as any).prisma = prisma;
  (app as any).socialEvents = null;
  (app as any).notificationService = notif;

  const auth = (req: any, _reply: unknown, done: () => void) => {
    req.authContext = { isAuthenticated: true, registeredUser: { id: COMMENTER_ID, username: 'commenter' } };
    done();
  };

  const { registerCommentRoutes } = await import('../comments');
  app.register(async (instance) => {
    instance.addHook('preValidation', auth as any);
    registerCommentRoutes(instance, prisma, auth);
  });

  await app.ready();
  return app;
}

const post = (type: string, authorId: string) => ({
  authorId,
  commentCount: 1,
  type,
  content: 'post body',
  createdAt: new Date('2026-06-20T10:00:00Z'),
  expiresAt: null,
  visibility: 'PUBLIC',
  visibilityUserIds: [],
});

describe('comment notifications — user_mentioned wins over comment_reply/post_comment', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    notif.createCommentReplyNotification.mockClear();
    notif.createCommentMentionNotificationsBatch.mockClear();
    notif.createPostCommentNotification.mockClear();
    notif.createStoryCommentNotificationsBatch.mockClear();
    mockExtractMentions.mockReset().mockReturnValue([]);
    mockResolveUsernames.mockReset().mockResolvedValue(new Map());
    mockResolveMentionedUsers.mockReset().mockResolvedValue([]);
    mockAddComment.mockReset().mockResolvedValue({ id: 'comment-1', content: '', originalLanguage: 'fr' });
    prismaPostFindUnique.mockReset();
    prismaCommentFindUnique.mockReset();
  });

  it('suppresses comment_reply when the reply mentions the parent comment author', async () => {
    mockAddComment.mockResolvedValue({ id: 'reply-1', content: '@bob bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('STORY', 'story-owner'));
    prismaCommentFindUnique.mockResolvedValue({ authorId: 'user-bob', content: 'parent text' });
    mockExtractMentions.mockReturnValue(['bob']);
    mockResolveUsernames.mockResolvedValue(new Map([['bob', { id: 'user-bob' }]]));

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: '@bob bravo', parentId: 'parent-1' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledTimes(1);
    expect(notif.createCommentReplyNotification).not.toHaveBeenCalled();
  });

  it('still sends comment_reply when the reply mentions someone other than the parent author', async () => {
    mockAddComment.mockResolvedValue({ id: 'reply-2', content: '@carol bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('STORY', 'story-owner'));
    prismaCommentFindUnique.mockResolvedValue({ authorId: 'user-bob', content: 'parent text' });
    mockExtractMentions.mockReturnValue(['carol']);
    mockResolveUsernames.mockResolvedValue(new Map([['carol', { id: 'user-carol' }]]));

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: '@carol bravo', parentId: 'parent-1' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledTimes(1);
    expect(notif.createCommentReplyNotification).toHaveBeenCalledTimes(1);
  });

  it('sends comment_reply when the reply has no mention', async () => {
    mockAddComment.mockResolvedValue({ id: 'reply-3', content: 'bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('STORY', 'story-owner'));
    prismaCommentFindUnique.mockResolvedValue({ authorId: 'user-bob', content: 'parent text' });
    mockExtractMentions.mockReturnValue([]);

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: 'bravo', parentId: 'parent-1' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentReplyNotification).toHaveBeenCalledTimes(1);
    expect(notif.createCommentMentionNotificationsBatch).not.toHaveBeenCalled();
  });

  it('suppresses post_comment when a top-level comment mentions the post author', async () => {
    mockAddComment.mockResolvedValue({ id: 'top-1', content: '@bob bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('POST', 'user-bob'));
    mockExtractMentions.mockReturnValue(['bob']);
    mockResolveUsernames.mockResolvedValue(new Map([['bob', { id: 'user-bob' }]]));

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: '@bob bravo' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledTimes(1);
    expect(notif.createPostCommentNotification).not.toHaveBeenCalled();
  });

  // #14168 — la mention ne prévient qu'un lien du commentateur, SAUF ceux que ce
  // commentaire prévient déjà : la route doit les nommer, sans quoi un parent
  // nommé sans lien perdrait la mention ET `comment_reply`.
  it('nomme au lot de mention l’auteur du commentaire parent d’une réponse (#14168)', async () => {
    mockAddComment.mockResolvedValue({ id: 'reply-9', content: '@bob bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('STORY', 'story-owner'));
    prismaCommentFindUnique.mockResolvedValue({ authorId: 'user-bob', content: 'parent text' });
    mockExtractMentions.mockReturnValue(['bob']);
    mockResolveUsernames.mockResolvedValue(new Map([['bob', { id: 'user-bob' }]]));

    await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, body: { content: '@bob bravo', parentId: 'parent-1' } });

    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ directlyAddressedUserIds: ['user-bob'] })
    );
  });

  it('nomme au lot de mention l’auteur du post pour un commentaire de premier niveau (#14168)', async () => {
    mockAddComment.mockResolvedValue({ id: 'top-9', content: '@bob bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('POST', 'user-bob'));
    mockExtractMentions.mockReturnValue(['bob']);
    mockResolveUsernames.mockResolvedValue(new Map([['bob', { id: 'user-bob' }]]));

    await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, body: { content: '@bob bravo' } });

    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ directlyAddressedUserIds: ['user-bob'] })
    );
  });

  it('passe les nommés au lot des stories en `mentionedUserIds`, jamais en exclusion inconditionnelle (#14168)', async () => {
    mockAddComment.mockResolvedValue({ id: 'top-10', content: '@carol bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(post('STORY', 'story-owner'));
    mockExtractMentions.mockReturnValue(['carol']);
    mockResolveUsernames.mockResolvedValue(new Map([['carol', { id: 'user-carol' }]]));

    await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, body: { content: '@carol bravo' } });

    const [params] = notif.createStoryCommentNotificationsBatch.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(params.mentionedUserIds).toEqual(['user-carol']);
    expect(params.excludeUserIds).toBeUndefined();
  });

  // Un commentaire n'a pas d'audience propre : il hérite de celle du POST. Le
  // lot ne peut décider qui a le droit d'être prévenu que si la route lui
  // transmet l'auteur ET la visibilité du post commenté.
  it('transmet l’audience du POST au lot de mention', async () => {
    mockAddComment.mockResolvedValue({ id: 'top-2', content: '@carol bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue({
      ...post('POST', 'user-bob'),
      visibility: 'ONLY',
      visibilityUserIds: ['user-dave'],
    });
    mockExtractMentions.mockReturnValue(['carol']);
    mockResolveUsernames.mockResolvedValue(new Map([['carol', { id: 'user-carol' }]]));

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: '@carol bravo' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentMentionNotificationsBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        postAuthorId: 'user-bob',
        visibility: 'ONLY',
        visibilityUserIds: ['user-dave'],
      })
    );
  });

  // Sans le post, l'audience est inconnue — donc on ne prévient personne plutôt
  // que de pousser un extrait à l'aveugle.
  it('ne notifie aucune mention quand le post commenté est introuvable', async () => {
    mockAddComment.mockResolvedValue({ id: 'top-3', content: '@carol bravo', originalLanguage: 'fr' });
    prismaPostFindUnique.mockResolvedValue(null);
    mockExtractMentions.mockReturnValue(['carol']);
    mockResolveUsernames.mockResolvedValue(new Map([['carol', { id: 'user-carol' }]]));

    const resp = await app.inject({
      method: 'POST',
      url: `/posts/${POST_ID}/comments`,
      body: { content: '@carol bravo' },
    });

    expect(resp.statusCode).toBe(201);
    expect(notif.createCommentMentionNotificationsBatch).not.toHaveBeenCalled();
  });
});
