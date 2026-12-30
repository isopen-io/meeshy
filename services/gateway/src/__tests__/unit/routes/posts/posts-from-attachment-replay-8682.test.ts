/**
 * #8682 — un envoi hors ligne se rejoue avec la même clé
 * (`X-Client-Mutation-Id`). Publier la pièce d'une conversation ne crée alors
 * qu'UNE publication : le rejeu resert la première, sans recopier le fichier ni
 * rien annoncer, et la clé d'un compte n'ouvre jamais la réponse d'un autre.
 *
 * Le VRAI `withMutationLog` et le VRAI `MutationLogService`, sur un journal en
 * mémoire qui tient son index unique.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockCreatePost = jest.fn<any>();
const mockGetPostById = jest.fn<any>();
const mockDuplicate = jest.fn<any>();

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    createPost: (...args: any[]) => mockCreatePost(...args),
    getPostById: (...args: any[]) => mockGetPostById(...args),
  })),
}));
jest.mock('../../../../services/MediaService', () => ({
  MediaService: jest.fn().mockImplementation(() => ({ duplicate: (...args: any[]) => mockDuplicate(...args) })),
}));
jest.mock('../../../../routes/conversations/utils/access-control', () => ({ canAccessConversation: async () => true }));
jest.mock('../../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]),
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: jest.fn<any>().mockReturnValue([]),
    resolveUsernames: jest.fn<any>().mockResolvedValue(new Map()),
    createPostMentions: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));
jest.mock('../../../../services/HashtagService', () => ({
  HashtagService: jest.fn().mockImplementation(() => ({
    extractHashtags: jest.fn<any>().mockReturnValue([]),
    createPostHashtags: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));
jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translatePost: jest.fn<any>().mockResolvedValue(undefined) } },
}));
jest.mock('../../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}) }));
jest.mock('../../../../utils/sanitize.js', () => ({ SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) } }));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ getNativeClient: () => ({ incr: async () => 1, pexpire: async () => 1, pttl: async () => -1 }) }),
}));

import { registerCoreRoutes } from '../../../../routes/posts/core';
import { registerClientMutationIdHook } from '../../../../middleware/clientMutationId';
import { inMemoryMutationLog } from '../../../helpers/inMemoryMutationLog';
import { openHistoryPrisma } from '../../../helpers/open-history-reader';

const ADA = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439012';
const ATTACHMENT_ID = '507f1f77bcf86cd799439047';
const CMID = 'cmid_550e8400-e29b-41d4-a716-446655448682';

const attachmentRow = (message: Record<string, unknown> = {}) => ({
  id: ATTACHMENT_ID,
  messageId: '507f1f77bcf86cd799439041',
  mimeType: 'image/jpeg',
  fileUrl: '2026/08/u1/photo.jpg',
  thumbnailUrl: null,
  originalName: 'photo.jpg',
  width: 1200,
  height: 900,
  duration: null,
  codec: null,
  thumbHash: 'abc',
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  message: {
    conversationId: 'conv-1',
    conversation: { identifier: 'conv-1' },
    messageType: 'image',
    isViewOnce: false,
    isBlurred: false,
    isEncrypted: false,
    effectFlags: 0,
    expiresAt: null,
    deletedAt: null,
    ephemeralDuration: null,
    attachments: [{ isViewOnce: false, isBlurred: false, effectFlags: 0 }],
    createdAt: new Date('2026-08-26T00:00:00.000Z'),
    ...message,
  },
});

const published = (id: string, authorId: string) => ({
  id,
  authorId,
  type: 'POST',
  visibility: 'PUBLIC',
  visibilityUserIds: [],
  content: 'Regarde',
  originalLanguage: 'fr',
  createdAt: '2026-12-30T10:00:00.000Z',
});

async function build() {
  const app = Fastify({ logger: false });
  const findAttachment = jest.fn<any>().mockResolvedValue(attachmentRow());
  const createMedia = jest.fn<any>().mockResolvedValue({ id: 'pm-1' });
  const prisma = {
    messageAttachment: { findUnique: findAttachment },
    postMedia: { create: createMedia },
    postMention: { findMany: jest.fn<any>().mockResolvedValue([]) },
    ...openHistoryPrisma(),
  };
  const broadcastPostCreated = jest.fn<any>().mockResolvedValue(undefined);
  app.decorate('notificationService', {
    createPostMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
    createFriendContentNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
  } as never);
  app.decorate('socialEvents', { broadcastPostCreated } as never);
  registerClientMutationIdHook(app);
  app.decorate('mutationLogService', inMemoryMutationLog().service as never);
  registerCoreRoutes(app, prisma as never, async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      registeredUser: { emailVerifiedAt: new Date(), id: req.headers['x-test-account'] ?? ADA, role: 'USER', username: 'ada' },
    };
  });
  await app.ready();
  return { app, findAttachment, createMedia, broadcastPostCreated };
}

const publish = (app: FastifyInstance, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url: '/posts/from-attachment', headers, payload: { attachmentId: ATTACHMENT_ID, content: 'Regarde' } });

const keyed = { 'x-client-mutation-id': CMID };
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

let written: Array<ReturnType<typeof published>> = [];
beforeEach(() => {
  written = [];
  mockDuplicate.mockReset().mockResolvedValue({ fileUrl: 'copie.jpg', filePath: 'copie.jpg', fileName: 'copie.jpg', fileSize: 1, mimeType: 'image/jpeg' });
  mockCreatePost.mockReset().mockImplementation(async (_input: unknown, authorId: string) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const post = published(`507f1f77bcf86cd7994390${String(written.length + 60)}`, authorId);
    written = [...written, post];
    return post;
  });
  mockGetPostById.mockReset().mockImplementation(async (id: string) => written.find((post) => post.id === id) ?? null);
});

describe('POST /posts/from-attachment — une clé, une publication (#8682)', () => {
  it('le rejeu resert la première publication : ni seconde publication, ni seconde copie, ni seconde annonce', async () => {
    const { app, createMedia, broadcastPostCreated } = await build();

    const first = await publish(app, keyed);
    const replay = await publish(app, keyed);
    await settled();
    await app.close();

    expect([first.statusCode, replay.statusCode]).toEqual([201, 201]);
    expect(replay.json().data).toEqual(first.json().data);
    expect(written).toHaveLength(1);
    expect(mockDuplicate).toHaveBeenCalledTimes(1);
    expect(createMedia).toHaveBeenCalledTimes(1);
    expect(broadcastPostCreated).toHaveBeenCalledTimes(1);
  });

  it('deux envois SIMULTANÉS de la même clé : une publication, l’autre attend son tour (409)', async () => {
    const { app } = await build();

    const answers = await Promise.all([publish(app, keyed), publish(app, keyed)]);
    await app.close();

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409]);
    expect(answers.find((answer) => answer.statusCode === 409)?.json().code).toBe('MUTATION_IN_FLIGHT');
    expect(written).toHaveLength(1);
  });

  it('la même clé d’un AUTRE compte publie la sienne, et ne reçoit jamais celle du premier', async () => {
    const { app } = await build();

    const ada = await publish(app, keyed);
    const bob = await publish(app, { ...keyed, 'x-test-account': BOB });
    await app.close();

    expect(bob.statusCode).toBe(201);
    expect(bob.json().data.id).not.toBe(ada.json().data.id);
    expect(written.map((post) => post.authorId)).toEqual([ADA, BOB]);
  });

  it('sans la clé, rien ne change : deux envois, deux publications', async () => {
    const { app } = await build();

    const answers = [await publish(app, {}), await publish(app, {})];
    await app.close();

    expect(answers.map((answer) => answer.statusCode)).toEqual([201, 201]);
    expect(written).toHaveLength(2);
  });

  it('le message supprimé entre-temps ne fait pas dire « introuvable » à une publication déjà faite', async () => {
    const { app, findAttachment } = await build();
    const first = await publish(app, keyed);
    findAttachment.mockResolvedValue(attachmentRow({ deletedAt: new Date() }));

    const replay = await publish(app, keyed);
    await app.close();

    expect(replay.statusCode).toBe(201);
    expect(replay.json().data.id).toBe(first.json().data.id);
  });

  it('un refus ne consomme pas la clé : la pièce redevenue lisible se publie', async () => {
    const { app, findAttachment } = await build();
    findAttachment.mockResolvedValueOnce(null);

    const refused = await publish(app, keyed);
    const accepted = await publish(app, keyed);
    await app.close();

    expect(refused.statusCode).toBe(404);
    expect(refused.json().code).toBe('ATTACHMENT_NOT_FOUND');
    expect(accepted.statusCode).toBe(201);
    expect(written).toHaveLength(1);
  });

  it('une publication supprimée depuis ne renaît pas : 410', async () => {
    const { app } = await build();
    await publish(app, keyed);
    mockGetPostById.mockResolvedValue(null);

    const replay = await publish(app, keyed);
    await app.close();

    expect(replay.statusCode).toBe(410);
    expect(replay.json().code).toBe('MUTATION_RESULT_GONE');
    expect(written).toHaveLength(1);
  });

  it('une clé déjà servie à un AUTRE geste est refusée, elle ne rend pas le résultat de l’autre', async () => {
    const { app } = await build();
    await app.inject({ method: 'POST', url: '/posts', headers: keyed, payload: { content: 'Bonjour' } });

    const answer = await publish(app, keyed);
    await app.close();

    expect(answer.statusCode).toBe(409);
    expect(answer.json().code).toBe('MUTATION_ID_REUSED');
    expect(written).toHaveLength(1);
  });

  it('et dans l’autre sens : `POST /posts` refuse la clé d’une pièce publiée, au lieu d’un 500', async () => {
    const { app } = await build();
    await publish(app, keyed);

    const answer = await app.inject({ method: 'POST', url: '/posts', headers: keyed, payload: { content: 'Bonjour' } });
    await app.close();

    expect(answer.statusCode).toBe(409);
    expect(answer.json().code).toBe('MUTATION_ID_REUSED');
  });
});
