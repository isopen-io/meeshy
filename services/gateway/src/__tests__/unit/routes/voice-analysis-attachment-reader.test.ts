/**
 * L'analyse d'une pièce se demande et se lit avec le droit de lire le message qui la porte.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const mockAnalyzeAttachment = jest.fn<any>();
const mockAnalyzeAttachmentsBatch = jest.fn<any>();
const mockGetAttachmentAnalysis = jest.fn<any>();

jest.mock('../../../services/VoiceAnalysisService', () => ({
  VoiceAnalysisService: jest.fn().mockImplementation(() => ({
    analyzeAttachment: mockAnalyzeAttachment,
    analyzeAttachmentsBatch: mockAnalyzeAttachmentsBatch,
    getAttachmentAnalysis: mockGetAttachmentAnalysis,
  })),
}));

jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn<any>().mockResolvedValue({}) } }));

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn(() => async (request: FastifyRequest): Promise<void> => {
    const userId = request.headers['x-reader'];
    Object.assign(request, { auth: { userId }, authContext: { isAuthenticated: true, isAnonymous: false, userId } });
  }),
}));

import { voiceAnalysisRoutes } from '../../../routes/voice-analysis';

const MEMBER = 'member';
const STRANGER = 'stranger';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ANALYSIS = { pitch: { mean: 150, std: 1, min: 100, max: 200 } };

type Piece = { readonly messageId: string | null; readonly uploadedBy: string; readonly isViewOnce: boolean; readonly isBlurred?: boolean };
const pieceOf = (messageId: string | null, uploadedBy = 'author', overrides: Partial<Piece> = {}): Piece => ({ messageId, uploadedBy, isViewOnce: false, ...overrides });

const PIECES: Readonly<Record<string, Piece>> = {
  readable: pieceOf('m-readable'),
  deleted: pieceOf('m-deleted'),
  older: pieceOf('m-older'),
  pending: pieceOf(null, MEMBER),
  'pending-other': pieceOf(null, 'author'),
  'view-once': pieceOf('m-readable', 'author', { isViewOnce: true }),
  blurred: pieceOf('m-readable', 'author', { isBlurred: true }),
  ephemeral: pieceOf('m-ephemeral'),
  encrypted: pieceOf('m-encrypted'),
};

const messageOf = (overrides: Record<string, unknown> = {}) => ({
  conversationId: 'c1', createdAt: new Date(NOW - DAY), deletedAt: null, expiresAt: null, isViewOnce: false, ...overrides,
});
const MESSAGES: Readonly<Record<string, ReturnType<typeof messageOf>>> = {
  'm-readable': messageOf(),
  'm-deleted': messageOf({ deletedAt: new Date(NOW) }),
  'm-ephemeral': messageOf({ expiresAt: new Date(NOW + DAY) }),
  'm-encrypted': messageOf({ isEncrypted: true, encryptionMode: 'e2ee' }),
  'm-older': messageOf({ createdAt: new Date(NOW - 30 * DAY) }),
};

const participant = {
  id: 'p-member', userId: MEMBER, conversationId: 'c1', isActive: true, joinedAt: new Date(NOW - 10 * DAY),
  permissions: { canViewHistory: false }, anonymousSession: null, role: 'member',
};

function makePrisma() {
  return {
    messageAttachment: { findUnique: jest.fn(async ({ where }: any) => {
      if (where.id === 'unreadable') throw new Error('malformed');
      const piece = PIECES[where.id];
      return piece ? { ...piece, message: piece.messageId ? MESSAGES[piece.messageId] : null } : null;
    }) },
    message: { findUnique: jest.fn(async ({ where }: any) => MESSAGES[where.id] ?? null) },
    participant: { findFirst: jest.fn(async ({ where }: any) => (where.userId === MEMBER ? participant : null)) },
    messageStatusEntry: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    conversationShareLink: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    conversation: { findUnique: jest.fn(async () => ({ id: 'c1', type: 'group' })) },
  };
}

async function withApp<T>(use: (app: FastifyInstance) => Promise<T>): Promise<T> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', makePrisma() as never);
  await app.register(voiceAnalysisRoutes);
  try {
    return await use(app);
  } finally {
    await app.close();
  }
}

const read = (id: string, reader = MEMBER) =>
  withApp((app) => app.inject({ method: 'GET', url: `/attachments/${id}/analysis`, headers: { 'x-reader': reader } }));
const analyze = (id: string, reader = MEMBER) =>
  withApp((app) => app.inject({ method: 'POST', url: `/attachments/${id}/analysis`, headers: { 'x-reader': reader }, payload: {} }));
const analyzeMany = (ids: readonly string[], reader = MEMBER) =>
  withApp((app) => app.inject({
    method: 'POST', url: '/attachments/batch/analysis', headers: { 'x-reader': reader },
    payload: { attachments: ids.map((attachmentId) => ({ attachmentId, messageId: 'm-sent' })) },
  }));

const CLOSED = ['deleted', 'older', 'view-once', 'blurred', 'ephemeral', 'encrypted'] as const;

describe('l’analyse d’une pièce suit les droits du message qui la porte', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAttachmentAnalysis.mockResolvedValue(ANALYSIS);
    mockAnalyzeAttachment.mockImplementation(async ({ attachmentId, messageId }: any) => ({ attachmentId, messageId, analysis: ANALYSIS, persisted: true }));
    mockAnalyzeAttachmentsBatch.mockImplementation(async (options: any[]) => ({
      success: options.map(({ attachmentId, messageId }) => ({ attachmentId, messageId, analysis: ANALYSIS, persisted: true })),
      failures: [],
    }));
  });

  it('un membre lit et demande l’analyse d’un vocal de sa conversation', async () => {
    const [got, posted] = [await read('readable'), await analyze('readable')];
    expect(got.statusCode).toBe(200);
    expect(got.json().data.analysis.pitch.mean).toBe(150);
    expect(posted.statusCode).toBe(200);
    expect(posted.json().data.messageId).toBe('m-readable');
  });

  it('le déposant lit et demande l’analyse d’une pièce pas encore envoyée', async () => {
    expect((await read('pending')).json().data.analysis.pitch.mean).toBe(150);
    expect((await analyze('pending')).statusCode).toBe(200);
  });

  it.each(CLOSED)('lecture : une pièce « %s » répond comme une pièce inconnue', async (id) => {
    const [answer, unknown] = [await read(id), await read('unknown')];
    expect(answer.statusCode).toBe(unknown.statusCode);
    expect(answer.json()).toEqual(unknown.json());
    expect(answer.json().data).toBeNull();
    expect(mockGetAttachmentAnalysis).not.toHaveBeenCalled();
  });

  it.each(CLOSED)('demande : une pièce « %s » répond comme une pièce inconnue', async (id) => {
    const [answer, unknown] = [await analyze(id), await analyze('unknown')];
    expect(answer.statusCode).toBe(404);
    expect(answer.json()).toEqual(unknown.json());
    expect(mockAnalyzeAttachment).not.toHaveBeenCalled();
  });

  it.each([['readable', STRANGER], ['deleted', STRANGER], ['pending-other', MEMBER]])('un compte sans accès à « %s » reçoit 403', async (id, reader) => {
    const [got, posted] = [await read(id, reader), await analyze(id, reader)];
    expect([got.statusCode, posted.statusCode]).toEqual([403, 403]);
    expect(got.json().success).toBe(false);
    expect(mockGetAttachmentAnalysis).not.toHaveBeenCalled();
    expect(mockAnalyzeAttachment).not.toHaveBeenCalled();
  });

  it('un lot analyse les pièces lisibles, sous leur vrai message, et rend les autres en échec', async () => {
    const response = await analyzeMany(['readable', 'deleted', 'unknown', 'pending-other']);
    const { data } = response.json();

    expect(response.statusCode).toBe(200);
    expect(mockAnalyzeAttachmentsBatch.mock.calls[0][0]).toEqual([expect.objectContaining({ attachmentId: 'readable', messageId: 'm-readable' })]);
    expect(data).toMatchObject({ total: 4, successCount: 1, failureCount: 3 });
    expect(data.failures).toEqual(['deleted', 'unknown', 'pending-other'].map((id) => ({ id, error: 'Attachment not found' })));
  });

  it('une pièce dont la lecture échoue ne fait pas tomber le lot', async () => {
    const { data } = (await analyzeMany(['unreadable', 'readable'])).json();
    expect(data).toMatchObject({ successCount: 1, failures: [{ id: 'unreadable', error: 'Attachment not found' }] });
  });

  it('un lot sans aucune pièce lisible répond sans rien analyser', async () => {
    const response = await analyzeMany(['readable'], STRANGER);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ successCount: 0, failureCount: 1 });
    expect(mockAnalyzeAttachmentsBatch.mock.calls.flatMap(([options]: any) => options)).toEqual([]);
  });
});
