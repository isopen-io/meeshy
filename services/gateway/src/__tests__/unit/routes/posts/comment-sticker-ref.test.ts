/**
 * #23142 (G4b) — UN COMMENTAIRE PORTE UNE RÉFÉRENCE DE STICKER admise par la MÊME porte qu'un message :
 * l'`alt` vient du manifeste, une clé étrangère est retirée, une version inconnue est refusée, aucune
 * pièce jointe n'accompagne une référence, et le texte du commentaire est celui que l'admission compose.
 * La réponse REST et l'écho socket servent la référence ADMISE.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockAddComment = jest.fn<any>();
const mockGetComments = jest.fn<any>();

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: (...args: any[]) => mockGetComments(...args),
    getReplies: jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
    addComment: (...args: any[]) => mockAddComment(...args),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translateComment: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({
    recordActivity: jest.fn<any>().mockResolvedValue(undefined),
  })),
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
  withMutationLog: (...args: any[]) => (args[0] as any).op(),
}));

const COUCOU = {
  key: 'coucou',
  titles: { fr: 'Coucou', en: 'Hello' },
  alt: '👋',
  meaning: { keywords: { fr: ['coucou'] } },
  variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }],
  zones: [],
};
const MANIFEST = { pack: 'mee', rev: 1, publisher: { kind: 'meeshy' }, names: { fr: { name: 'Mee', description: 'Mee.' } }, categories: [], items: [COUCOU], combinations: [] };

jest.mock('../../../../services/messaging/messageStickerRefSend', () => ({
  ...(jest.requireActual('../../../../services/messaging/messageStickerRefSend') as object),
  productionStickerRefAdmissionDeps: () => ({
    revisions: { revision: async (pack: string, rev: number) => (pack === 'mee' && rev === 1 ? { manifest: MANIFEST, bytes: Buffer.from('{}'), sha256: 'cd'.repeat(32) } : null) },
    findUserSticker: async () => null,
    mayReadCited: async () => false,
    markCited: async () => true,
  }),
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));


import { registerCommentRoutes } from '../../../../routes/posts/comments';

const USER_ID = '507f1f77bcf86cd799439011';
const POST_ID = '507f1f77bcf86cd799439022';
const STICKER_MEDIA_ID = '507f1f77bcf86cd799439055';
const PUBLIC_ACL = { id: POST_ID, authorId: 'author-1', visibility: 'PUBLIC', visibilityUserIds: [] };

const MEE = { templateId: 'mee.mee-coucou', slots: { line1: 'Salut' }, animation: 'wobble' } as const;

async function requiredAuth(req: FastifyRequest): Promise<void> {
  (req as any).authContext = {
    isAuthenticated: true,
    isAnonymous: false,
    type: 'user',
    userId: USER_ID,
    registeredUser: { id: USER_ID, role: 'USER' },
  };
}

function buildPrisma() {
  return {
    user: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    post: {
      findFirst: jest.fn<any>().mockResolvedValue(PUBLIC_ACL),
      findUnique: jest.fn<any>().mockResolvedValue({
        authorId: 'author-1', commentCount: 1, type: 'POST', content: 'Post content',
        createdAt: new Date(), expiresAt: null, visibility: 'PUBLIC', visibilityUserIds: [],
      }),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    postComment: {
      findFirst: jest.fn<any>().mockResolvedValue({ postId: POST_ID, post: PUBLIC_ACL }),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    postMedia: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  } as any;
}

async function buildApp(prisma: any, broadcast = jest.fn<any>().mockResolvedValue(undefined)): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('socialEvents', { broadcastCommentAdded: broadcast } as any);
  registerCommentRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

const optionsOf = (call: readonly unknown[]): Record<string, unknown> =>
  call.find((a): a is Record<string, unknown> => a !== null && typeof a === 'object' && 'mediaIds' in a) ?? {};


const PACK_REF = { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: 'FALSIFIÉ', espion: 'clé étrangère' };
const ADMITTED = { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' };

beforeEach(() => {
  mockAddComment.mockReset();
  mockAddComment.mockImplementation(async (postId: string, authorId: string, content: string, options: { sticker?: unknown }) => ({
    id: 'comment-23142', content, authorId, postId, metadata: { sticker: options.sticker }, media: [],
  }));
});

const send = async (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, payload });

describe('#23142 — un commentaire-sticker par référence', () => {
  it('la référence est RÉÉCRITE depuis le manifeste et le texte du commentaire est celui de l’item', async () => {
    const broadcast = jest.fn<any>().mockResolvedValue(undefined);
    const app = await buildApp(buildPrisma(), broadcast);
    const res = await send(app, { content: 'ce que le client a posé', originalLanguage: 'en', sticker: { ref: PACK_REF } });
    expect(res.statusCode).toBe(201);
    const [, , content, options] = mockAddComment.mock.calls[0] as [string, string, string, Record<string, unknown>];
    expect(content).toBe('Hello');
    expect((options.sticker as { ref: unknown }).ref).toEqual(ADMITTED);
    expect(res.json().data.sticker.ref).toEqual(ADMITTED);
    const echo = broadcast.mock.calls[0][0] as { comment: { sticker?: { ref?: unknown } } };
    expect(echo.comment.sticker?.ref).toEqual(ADMITTED);
    await app.close();
  });

  it('une version ou une clé inexistante est REFUSÉE et rien n’est écrit', async () => {
    const app = await buildApp(buildPrisma());
    const res = await send(app, { sticker: { ref: { ...PACK_REF, rev: 9 } } });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('STICKER_PACK_ITEM_UNKNOWN');
    expect(mockAddComment).not.toHaveBeenCalled();
    await app.close();
  });

  it('une référence posée à côté d’un média joint est REFUSÉE', async () => {
    const app = await buildApp(buildPrisma());
    const res = await send(app, { sticker: { ref: PACK_REF }, attachmentIds: [STICKER_MEDIA_ID] });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('STICKER_REF_MALFORMED');
    expect(mockAddComment).not.toHaveBeenCalled();
    await app.close();
  });

  it('une référence posée à côté d’un lieu est REFUSÉE', async () => {
    const app = await buildApp(buildPrisma());
    const res = await send(app, { sticker: { ref: PACK_REF }, location: { latitude: 48.85, longitude: 2.35, name: 'Paris' } });
    expect(res.statusCode).toBe(400);
    expect(mockAddComment).not.toHaveBeenCalled();
    await app.close();
  });
});
