/**
 * #21498 — LE TROISIÈME CHEMIN DE LECTURE D'UN COMMENTAIRE INTERROGE LA LOI DES
 * AUTEURS DU FIL.
 *
 * #20721 a écrit que cette loi vit là « que seuls les chemins d'AJOUT et de
 * LECTURE interrogent ». Il y a TROIS chemins de lecture ; deux l'interrogeaient
 * (`POST …/translate`, `comment:reaction-request-sync`), et
 * `GET /posts/:postId/comments/:commentId/replies` ne l'interrogeait pas :
 *
 *     Bob commente sous la publication PUBLIQUE d'Alice. Bob bloque Carol.
 *     `getComments` tait le commentaire de Bob à Carol (#20205).
 *     `GET …/comments/<bob>/replies` rendait 200, les réponses des TIERS, et la
 *     confirmation que le parent existe.
 *
 * C'est l'oracle d'existence d'#21496 AVEC du contenu. Et c'est la forme
 * d'#21497 : le lot a fermé les portes qui NOMMENT le commentaire et laissé
 * ouvertes celles qui le DÉSIGNENT — ici le `commentId` est le point d'ancrage
 * d'une liste, pas l'objet d'une action.
 *
 * **Le témoin porte sur un blocage de l'auteur du COMMENTAIRE, jamais de celui
 * du POST** : sur le second, `canUserConsumeThread` refuse déjà depuis #20717,
 * et le témoin ne pourrait pas tomber. D'où un double Prisma qui répond PAR
 * SUJET sur la clause `where.OR` — un double à valeur fixe ne distingue pas les
 * deux auteurs, et rendrait vert quelle que soit la garde interrogée.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockGetComments = jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
const mockGetReplies = jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null });

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: (...args: any[]) => mockGetComments(...args),
    getReplies: (...args: any[]) => mockGetReplies(...args),
    addComment: jest.fn<any>().mockResolvedValue(null),
    likeComment: jest.fn<any>().mockResolvedValue(null),
    unlikeComment: jest.fn<any>().mockResolvedValue(null),
    deleteComment: jest.fn<any>().mockResolvedValue(null),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translateComment: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]),
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: jest.fn<any>().mockReturnValue([]),
    resolveUsernames: jest.fn<any>().mockResolvedValue(new Map()),
    createCommentMentions: jest.fn<any>().mockResolvedValue(undefined),
    createCommentMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../../middleware/rate-limiter', () => ({
  createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}),
}));

jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: (args: any) => args.op(),
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));

import { registerCommentRoutes } from '../../../../routes/posts/comments';
import { usableAccountsFindMany } from '../../../helpers/usable-accounts';

const CAROL = '507f1f77bcf86cd799439011';
const ALICE = '507f1f77bcf86cd7994390aa';
const BOB = '507f1f77bcf86cd7994390cc';
const POST_ID = '507f1f77bcf86cd799439022';
const COMMENT_ID = '507f1f77bcf86cd799439033';

const PUBLIC_POST = {
  id: POST_ID,
  authorId: ALICE,
  visibility: 'PUBLIC',
  visibilityUserIds: [] as string[],
  expiresAt: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId: null,
  commentsDisabled: false,
};

/**
 * Répond sur la clause `where.OR` d'`isBlockedBetween` : `blockedBy` sont ceux
 * qui ont bloqué Carol, `blocking` ceux que Carol a bloqués.
 */
function makePrisma(opts: { blockedBy?: readonly string[]; blocking?: readonly string[] } = {}) {
  const by = new Set(opts.blockedBy ?? []);
  const mine = new Set(opts.blocking ?? []);
  return {
    user: {
      findFirst: jest.fn<any>(async ({ where }: any) => {
        const pair = where?.OR as ReadonlyArray<{ id: string; blockedUserIds?: { has: string } }> | undefined;
        if (!pair) return null;
        const other = pair.find((c) => c.id !== CAROL);
        if (other && by.has(other.id)) return { id: other.id };
        const self = pair.find((c) => c.id === CAROL);
        if (self?.blockedUserIds && mine.has(self.blockedUserIds.has)) return { id: CAROL };
        return null;
      }),
      findMany: usableAccountsFindMany(),
    },
    post: {
      findFirst: jest.fn<any>().mockResolvedValue(PUBLIC_POST),
      findUnique: jest.fn<any>().mockResolvedValue({ ...PUBLIC_POST, commentCount: 1, type: 'POST', content: 'c', createdAt: new Date() }),
    },
    postComment: {
      findFirst: jest.fn<any>().mockResolvedValue({ postId: POST_ID, authorId: BOB, post: PUBLIC_POST }),
      findUnique: jest.fn<any>().mockResolvedValue({ id: COMMENT_ID, content: 'hi', authorId: BOB }),
    },
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    friendRequest: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    communityMember: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    postMention: { findUnique: jest.fn<any>().mockResolvedValue(null) },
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
      userId: CAROL,
      registeredUser: { id: CAROL, role: 'USER' },
    };
  };
  registerCommentRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

beforeEach(() => {
  mockGetComments.mockClear();
  mockGetReplies.mockClear();
});

describe('GET /posts/:postId/comments/:commentId/replies — la loi des auteurs du fil', () => {
  it('refuse, comme un commentaire absent, quand l’auteur du PARENT a bloqué le lecteur', async () => {
    const app = await buildApp(makePrisma({ blockedBy: [BOB] }));

    const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/replies` });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('COMMENT_NOT_FOUND');
    expect(mockGetReplies).not.toHaveBeenCalled();
    await app.close();
  });

  it('refuse dans l’autre sens du blocage — le lecteur a bloqué l’auteur du PARENT', async () => {
    const app = await buildApp(makePrisma({ blocking: [BOB] }));

    const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/replies` });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('COMMENT_NOT_FOUND');
    expect(mockGetReplies).not.toHaveBeenCalled();
    await app.close();
  });

  it('sert les réponses d’un parent de tiers — contrôle positif', async () => {
    const app = await buildApp(makePrisma());

    const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/replies` });

    expect(res.statusCode).toBe(200);
    expect(mockGetReplies).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
