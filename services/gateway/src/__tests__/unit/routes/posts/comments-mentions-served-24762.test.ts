/**
 * #24762 — les deux LECTURES d'un fil de commentaires servent `meta.mentionedUsers`
 * depuis la liste ÉCRITE (`CommentMention`), jamais depuis le texte.
 *
 * Avant : `GET …/comments` et `GET …/comments/:id/replies` relisaient le
 * « @pseudo » du texte et servaient nom et avatar de tout compte actif — un
 * compte qui a bloqué l'auteur, ou caché, compris. Le témoin pose un texte qui
 * nomme deux comptes et une seule ligne écrite : seul le compte écrit est servi.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const COMMENT_TEXT = 'salut @inconnu et @mabloque';

const mockGetComments = jest.fn<any>();
const mockGetReplies = jest.fn<any>();

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: (...args: any[]) => mockGetComments(...args),
    getReplies: (...args: any[]) => mockGetReplies(...args),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translateComment: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../middleware/rate-limiter', () => ({
  createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}),
}));

import { registerCommentRoutes } from '../../../../routes/posts/comments';

const READER = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd7994390aa';
const STRANGER = '507f1f77bcf86cd7994390bb';
const BLOCKED_ME = '507f1f77bcf86cd7994390cc';
const POST_ID = '507f1f77bcf86cd799439022';
const COMMENT_ID = '507f1f77bcf86cd799439033';

const ACCOUNTS = [
  { id: STRANGER, username: 'inconnu', displayName: 'Inconnu', firstName: null, lastName: null, avatar: null },
  { id: BLOCKED_ME, username: 'mabloque', displayName: 'Mabloque', firstName: null, lastName: null, avatar: 'a.png' },
];

const PUBLIC_POST = {
  id: POST_ID,
  authorId: AUTHOR,
  visibility: 'PUBLIC',
  visibilityUserIds: [] as string[],
  expiresAt: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId: null,
  commentsDisabled: false,
  type: 'POST',
};

const commentRow = { id: COMMENT_ID, postId: POST_ID, authorId: AUTHOR, content: COMMENT_TEXT, author: { id: AUTHOR, username: 'auteur' } };

function makePrisma() {
  return {
    user: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>(async ({ where }: any) => {
        if (where?.OR) {
          const names = where.OR.map((c: any) => c.username.equals.toLowerCase());
          return ACCOUNTS.filter((a) => names.includes(a.username));
        }
        if (where?.isActive === true && where?.id?.in) return where.id.in.map((id: string) => ({ id }));
        const ids: string[] = where?.id?.in ?? [];
        return ACCOUNTS.filter((a) => ids.includes(a.id)).map((a) => ({ id: a.id, username: a.username }));
      }),
    },
    post: {
      findFirst: jest.fn<any>().mockResolvedValue(PUBLIC_POST),
      findUnique: jest.fn<any>().mockResolvedValue(PUBLIC_POST),
    },
    postComment: {
      findFirst: jest.fn<any>().mockResolvedValue({ postId: POST_ID, authorId: AUTHOR, post: PUBLIC_POST }),
      findUnique: jest.fn<any>().mockResolvedValue(commentRow),
    },
    commentMention: {
      findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: STRANGER }]),
    },
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    friendRequest: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    communityMember: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    postMention: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    postMedia: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
}

async function buildApp(prisma: any): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  const requiredAuth = async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      isAnonymous: false,
      type: 'user',
      userId: READER,
      registeredUser: { id: READER, role: 'USER' },
    };
  };
  registerCommentRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

const page = { items: [commentRow], hasMore: false, nextCursor: null };

describe('#24762 — les lectures d\'un fil servent la liste écrite des mentions', () => {
  it('GET …/comments : seul le compte ÉCRIT est servi, pas le pseudo bloqué du texte', async () => {
    mockGetComments.mockResolvedValueOnce(page);
    const prisma = makePrisma();
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments` });

    expect(res.statusCode).toBe(200);
    const served = res.json().meta.mentionedUsers.map((u: { userId: string }) => u.userId);
    expect(served).toEqual([STRANGER]);
    expect(prisma.commentMention.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { commentId: { in: [COMMENT_ID] } } })
    );
    await app.close();
  });

  it('GET …/comments/:id/replies : même loi', async () => {
    mockGetReplies.mockResolvedValueOnce(page);
    const app = await buildApp(makePrisma());

    const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/replies` });

    expect(res.statusCode).toBe(200);
    expect(res.json().meta.mentionedUsers.map((u: { userId: string }) => u.userId)).toEqual([STRANGER]);
    await app.close();
  });
});
