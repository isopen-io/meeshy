/**
 * #21497 — RÉPONDRE SOUS LE COMMENTAIRE D'UN AUTEUR QUI VOUS A BLOQUÉ.
 *
 * Répondre à un commentaire — `POST /posts/:postId/comments` avec `parentId` —
 * est l'ajout d'un commentaire **SUR un commentaire**. Sa seule porte de
 * blocage, `admitCommentHome`, lisait les auteurs du POST (et de la
 * republication traversée), **jamais l'auteur du commentaire PARENT**.
 *
 *     Bob commente sous la publication PUBLIQUE d'Alice. Bob bloque Carol.
 *     Le commentaire de Bob est tu à Carol (#20205). Carol répond dessous :
 *     la ligne était ÉCRITE, `replyCount` de Bob INCRÉMENTÉ, et la réponse
 *     s'affichait sous un commentaire que Carol ne peut pas voir.
 *
 * C'est la forme d'#21498 sur un chemin d'AJOUT : le lot #20721 a fermé les
 * portes qui **NOMMENT** le commentaire et laissé ouvertes celles qui le
 * **DÉSIGNENT** — ici l'argument est un `parentId`, et la route n'appelle aucun
 * des deux verdicts dont l'énumération des appelants avait servi à trouver les
 * sites.
 *
 * > L'énumération des appelants d'un verdict trouve les portes qui l'appellent.
 * > Elle ne peut pas trouver celles qui ne l'appellent pas. La question qui les
 * > attrape est **« quels sont tous les gestes dont ce commentaire est
 * > l'ARGUMENT ? »**.
 *
 * **Le refus prend la forme d'un parent ABSENT**, indiscernable d'un `parentId`
 * inexistant — sans quoi on échangerait une fuite de contenu contre un oracle
 * d'existence sur le commentaire caché (#21496).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockAddComment = jest.fn<any>().mockResolvedValue({ id: 'comment-001', content: 'coucou', authorId: 'carol' });

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
    getReplies: jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
    addComment: (...args: any[]) => mockAddComment(...args),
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
const DAVE = '507f1f77bcf86cd7994390dd';
const POST_ID = '507f1f77bcf86cd799439022';
const PARENT_ID = '507f1f77bcf86cd799439033';
const GHOST_ID = '507f1f77bcf86cd799439044';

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

/** Répond PAR SUJET sur la clause `where.OR` : un double à valeur fixe ne distingue pas les auteurs. */
function makePrisma(opts: { parentAuthor?: string | null; blockedBy?: readonly string[]; blocking?: readonly string[] } = {}) {
  const by = new Set(opts.blockedBy ?? []);
  const mine = new Set(opts.blocking ?? []);
  const parentAuthor = opts.parentAuthor === undefined ? DAVE : opts.parentAuthor;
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
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    post: {
      findFirst: jest.fn<any>().mockResolvedValue(PUBLIC_POST),
      findUnique: jest.fn<any>().mockResolvedValue({ ...PUBLIC_POST, commentCount: 1, type: 'POST', content: 'c', createdAt: new Date() }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    postComment: {
      findFirst: jest.fn<any>(async ({ where }: any) =>
        where?.id === PARENT_ID && parentAuthor !== null ? { postId: POST_ID, authorId: parentAuthor } : null),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    friendRequest: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'fr-1' }) },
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

const reply = (app: FastifyInstance, parentId: string) =>
  app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, payload: { content: 'coucou', parentId } });

beforeEach(() => {
  mockAddComment.mockClear();
});

describe('POST /posts/:postId/comments — répondre lit l’auteur du commentaire PARENT', () => {
  it('refuse quand l’auteur du PARENT a bloqué le répondeur, et n’écrit rien', async () => {
    const app = await buildApp(makePrisma({ parentAuthor: BOB, blockedBy: [BOB] }));

    const res = await reply(app, PARENT_ID);

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('COMMENT_NOT_FOUND');
    expect(mockAddComment).not.toHaveBeenCalled();
    await app.close();
  });

  it('refuse dans l’autre sens — le répondeur a bloqué l’auteur du PARENT', async () => {
    const app = await buildApp(makePrisma({ parentAuthor: BOB, blocking: [BOB] }));

    const res = await reply(app, PARENT_ID);

    expect(res.statusCode).toBe(404);
    expect(mockAddComment).not.toHaveBeenCalled();
    await app.close();
  });

  it('un parent BLOQUÉ et un parent INEXISTANT rendent la MÊME réponse — aucun oracle', async () => {
    const blocked = await buildApp(makePrisma({ parentAuthor: BOB, blockedBy: [BOB] }));
    const ghost = await buildApp(makePrisma({ parentAuthor: DAVE }));

    const hidden = await reply(blocked, PARENT_ID);
    const absent = await reply(ghost, GHOST_ID);

    expect({ status: hidden.statusCode, body: hidden.json() }).toEqual({ status: absent.statusCode, body: absent.json() });
    expect(mockAddComment).not.toHaveBeenCalled();
    await blocked.close();
    await ghost.close();
  });

  it('admet une réponse sous le commentaire d’un TIERS — contrôle positif', async () => {
    const app = await buildApp(makePrisma({ parentAuthor: DAVE }));

    const res = await reply(app, PARENT_ID);

    expect(res.statusCode).toBe(201);
    expect(mockAddComment).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('un commentaire SANS parent n’est pas concerné — aucune lecture de parent', async () => {
    const prisma = makePrisma({ parentAuthor: DAVE });
    const app = await buildApp(prisma);

    const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, payload: { content: 'premier' } });

    expect(res.statusCode).toBe(201);
    expect(prisma.postComment.findFirst).not.toHaveBeenCalled();
    await app.close();
  });
});
