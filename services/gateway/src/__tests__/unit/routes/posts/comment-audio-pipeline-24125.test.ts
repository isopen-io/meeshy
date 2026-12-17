/**
 * #24125 — le pipeline audio d'un COMMENTAIRE part toujours, sur la bonne pièce.
 *
 * Fichier séparé de `comments.test.ts`, qui est dans `DETTE_HERITEE`
 * (`gateway-test-file-size-budget.test.ts`) et interdit d'ajout.
 *
 * Le RANG est load-bearing : l'audio est la DEUXIÈME pièce, parce qu'au rang 1
 * « la première pièce » et « la première pièce AUDIO » rendent le même verdict
 * (leçon 261). Et la transcription faite sur l'appareil ne court-circuite plus
 * le pipeline : elle l'accompagne, sans quoi aucune piste traduite n'existe.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockAddComment = jest.fn<any>();
const mockProcessPostAudio = jest.fn<any>().mockResolvedValue(undefined);

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    getComments: jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
    getReplies: jest.fn<any>().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
    addComment: (...args: any[]) => mockAddComment(...args),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translateComment: jest.fn<any>().mockResolvedValue(undefined) } },
}));

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: (...args: any[]) => mockProcessPostAudio(...args) } },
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

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));

import { registerCommentRoutes } from '../../../../routes/posts/comments';

const USER_ID = '507f1f77bcf86cd799439011';
const POST_ID = '507f1f77bcf86cd799439022';
const PHOTO = '8c1865d638dcfbda67e4d7c1';
const VOCAL = '8c1865d638dcfbda67e4d7c2';
const PUBLIC_ACL = { id: POST_ID, authorId: 'author-1', visibility: 'PUBLIC', visibilityUserIds: [] };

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
    user: { findFirst: jest.fn<any>().mockResolvedValue(null), findUnique: jest.fn<any>().mockResolvedValue({ timezone: 'UTC' }) },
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
  } as any;
}

async function comment(
  payload: Record<string, unknown>,
  media: ReadonlyArray<Record<string, unknown>>,
): Promise<{ statusCode: number; calls: Array<[Record<string, unknown>]> }> {
  mockAddComment.mockResolvedValueOnce({ id: 'comment-audio-24125', content: '', authorId: USER_ID, media });
  const prisma = buildPrisma();
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  registerCommentRoutes(app, prisma, requiredAuth);
  await app.ready();
  const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments`, payload });
  await new Promise((resolve) => setImmediate(resolve));
  await app.close();
  return { statusCode: res.statusCode, calls: mockProcessPostAudio.mock.calls as Array<[Record<string, unknown>]> };
}

beforeEach(() => {
  mockAddComment.mockReset();
  mockProcessPostAudio.mockClear();
});

describe('#24125 — le pipeline audio du commentaire', () => {
  it("traite l'audio même quand il n'est pas la première pièce, avec sa durée", async () => {
    const { statusCode, calls } = await comment({ attachmentIds: [PHOTO, VOCAL] }, [
      { id: PHOTO, mimeType: 'image/jpeg', fileUrl: '2026/12/u/p.jpg' },
      { id: VOCAL, mimeType: 'audio/mp4', fileUrl: '2026/12/u/v.m4a', duration: 8_200 },
    ]);
    expect(statusCode).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ postMediaId: VOCAL, fileUrl: '2026/12/u/v.m4a', durationMs: 8_200 });
  });

  it("traduit un audio transcrit sur l'appareil : la transcription accompagne la demande", async () => {
    const mobileTranscription = { text: 'Salut', language: 'fr', confidence: 0.8, segments: [{ text: 'Salut', start: 0, end: 0.5 }] };
    const { statusCode, calls } = await comment({ attachmentIds: [VOCAL], mobileTranscription }, [
      { id: VOCAL, mimeType: 'audio/mp4', fileUrl: '2026/12/u/v.m4a' },
    ]);
    expect(statusCode).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ postMediaId: VOCAL, mobileTranscription });
  });

  it("un commentaire sans audio ne déclenche rien", async () => {
    const { statusCode, calls } = await comment({ attachmentIds: [PHOTO] }, [
      { id: PHOTO, mimeType: 'image/jpeg', fileUrl: '2026/12/u/p.jpg' },
    ]);
    expect(statusCode).toBe(201);
    expect(calls).toHaveLength(0);
  });
});
