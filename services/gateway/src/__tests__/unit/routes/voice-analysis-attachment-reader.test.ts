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
const mockAnalyzeVoiceProfile = jest.fn<any>();

jest.mock('../../../services/VoiceAnalysisService', () => ({
  VoiceAnalysisService: jest.fn().mockImplementation(() => ({
    analyzeAttachment: mockAnalyzeAttachment,
    analyzeAttachmentsBatch: mockAnalyzeAttachmentsBatch,
    getAttachmentAnalysis: mockGetAttachmentAnalysis,
    analyzeVoiceProfile: mockAnalyzeVoiceProfile,
  })),
}));

jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn<any>().mockResolvedValue({}) } }));

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn(() => async (request: FastifyRequest): Promise<void> => {
    const userId = request.headers['x-reader'];
    Object.assign(request, { auth: { userId }, authContext: { isAuthenticated: true, isAnonymous: false, userId } });
  }),
}));

const mockAttachmentAudio = jest.fn<any>();
jest.mock('../../../services/attachments/attachmentAudio', () => ({ attachmentAudio: (...args: unknown[]) => mockAttachmentAudio(...args) }));

import { voiceAnalysisRoutes } from '../../../routes/voice-analysis';

const MEMBER = 'member';
const STRANGER = 'stranger';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ANALYSIS = { pitch: { mean: 150, std: 1, min: 100, max: 200 } };

type Piece = { readonly messageId: string | null; readonly uploadedBy: string; readonly isViewOnce: boolean; readonly isBlurred?: boolean; readonly filePath: string; readonly mimeType: string };
const pieceOf = (messageId: string | null, uploadedBy = 'author', overrides: Partial<Piece> = {}): Piece => ({ messageId, uploadedBy, isViewOnce: false, filePath: 'piece.m4a', mimeType: 'audio/mp4', ...overrides });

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
const analyze = (id: string, reader = MEMBER, payload: object = {}) =>
  withApp((app) => app.inject({ method: 'POST', url: `/attachments/${id}/analysis`, headers: { 'x-reader': reader }, payload }));
const analyzeMany = (ids: readonly string[], reader = MEMBER, sent: object = {}) =>
  withApp((app) => app.inject({
    method: 'POST', url: '/attachments/batch/analysis', headers: { 'x-reader': reader },
    payload: { attachments: ids.map((attachmentId) => ({ attachmentId, messageId: 'm-sent', ...sent })) },
  }));

const CLOSED = ['deleted', 'older', 'view-once', 'blurred', 'ephemeral', 'encrypted'] as const;

describe('l’analyse d’une pièce suit les droits du message qui la porte', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAttachmentAudio.mockResolvedValue('cGllY2U=');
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

describe('l’audio analysé est celui de la pièce', () => {
  const SENT = { audioPath: '/envoye.m4a', audioBase64: 'ZW52b3ll' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAttachmentAudio.mockResolvedValue('cGllY2U=');
    mockAnalyzeAttachment.mockResolvedValue({ attachmentId: 'readable', messageId: 'm-readable', analysis: ANALYSIS, persisted: true });
    mockAnalyzeAttachmentsBatch.mockResolvedValue({ success: [], failures: [] });
    mockAnalyzeVoiceProfile.mockResolvedValue({ userId: MEMBER, analysis: ANALYSIS, persisted: true });
  });

  it('une demande part avec le fichier de la pièce, quoi que joigne le client', async () => {
    expect((await analyze('readable', MEMBER, SENT)).statusCode).toBe(200);
    expect(mockAttachmentAudio).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ filePath: 'piece.m4a', mimeType: 'audio/mp4', messageId: 'm-readable' }));
    const [options] = mockAnalyzeAttachment.mock.calls[0] as any[];
    expect([options.audioPath, options.audioBase64]).toEqual([undefined, 'cGllY2U=']);
  });

  it('un lot part avec le fichier de chaque pièce', async () => {
    expect((await analyzeMany(['readable'], MEMBER, SENT)).statusCode).toBe(200);
    const [[options]] = mockAnalyzeAttachmentsBatch.mock.calls[0] as any[];
    expect([options.audioPath, options.audioBase64]).toEqual([undefined, 'cGllY2U=']);
  });

  it('un grand lot ne garde que cinq audios à la fois en mémoire, et répond pour chaque pièce', async () => {
    mockAnalyzeAttachmentsBatch.mockImplementation(async (options: any[]) => ({ success: options.map(({ attachmentId, messageId }) => ({ attachmentId, messageId, analysis: ANALYSIS, persisted: true })), failures: [] }));
    const { data } = (await analyzeMany([...Array.from({ length: 11 }, () => 'readable'), 'unknown'])).json();
    expect(mockAnalyzeAttachmentsBatch.mock.calls.map(([options]: any) => options.length)).toEqual([5, 5, 1]);
    expect(data).toMatchObject({ total: 12, successCount: 11, failureCount: 1 });
  });

  it('une pièce sans audio lisible n’est pas analysée', async () => {
    mockAttachmentAudio.mockResolvedValue(null);
    expect((await analyze('readable', MEMBER, SENT)).statusCode).toBe(404);
    expect((await analyzeMany(['readable'], MEMBER, SENT)).json().data).toMatchObject({ successCount: 0, failures: [{ id: 'readable', error: 'Attachment audio not found' }] });
    expect(mockAnalyzeAttachment).not.toHaveBeenCalled();
  });

  it('le profil vocal s’analyse sur l’audio envoyé, jamais sur un chemin', async () => {
    const response = await withApp((app) => app.inject({ method: 'POST', url: '/voice/analysis', headers: { 'x-reader': MEMBER }, payload: { ...SENT, persist: true } }));
    expect(response.statusCode).toBe(200);
    const [options] = mockAnalyzeVoiceProfile.mock.calls[0] as any[];
    expect([options.audioPath, options.audioBase64]).toEqual([undefined, 'ZW52b3ll']);
  });
});
