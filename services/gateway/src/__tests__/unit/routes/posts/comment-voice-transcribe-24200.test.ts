/**
 * #24200 — le vocal d'un commentaire se fait transcrire À LA DEMANDE.
 *
 * Un vocal de message a `POST /attachments/:id/transcribe` ; un vocal de
 * commentaire n'avait rien : le pipeline ne partait qu'à la création, et un
 * vocal publié avant #24137 (ou dont le traitement avait échoué) restait pour
 * toujours sans transcription, donc sans drapeau de langue.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyRequest } from 'fastify';

const mockProcessPostAudio = jest.fn<any>().mockResolvedValue(undefined);
const mockAdmitCommentThread = jest.fn<any>();

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: (...args: any[]) => mockProcessPostAudio(...args) } },
}));

jest.mock('../../../../services/posts/commentThreadGate', () => ({
  admitCommentThread: (...args: any[]) => mockAdmitCommentThread(...args),
}));

const mockCloningAllowed = jest.fn<any>();
jest.mock('../../../../services/voice-cloning-gate', () => ({
  voiceCloningAllowedFor: (...args: any[]) => mockCloningAllowed(...args),
}));

import { registerCommentVoiceRoutes } from '../../../../routes/posts/commentVoice';

const READER = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd799439033';
const POST_ID = '507f1f77bcf86cd799439022';
const COMMENT_ID = '507f1f77bcf86cd799439044';
const VOCAL = '8c1865d638dcfbda67e4d7c2';

const THREAD = { postId: POST_ID, authorId: AUTHOR, post: { id: POST_ID, authorId: 'post-author', visibility: 'PUBLIC', visibilityUserIds: [] } };

const TRANSCRIBED = { text: 'Salut tout le monde', language: 'fr', confidence: 0.9, source: 'whisper', segments: [] };
const TRACK = { en: { type: 'audio', transcription: 'Hello everyone', url: '/a/en.m4a', durationMs: 2_000, format: 'm4a', cloned: false, quality: 1, ttsModel: 'mms' } };

type Voice = { id: string; fileUrl: string; duration: number | null; transcription: unknown; translations: unknown } | null;

function authAs(userId: string | null) {
  return async (req: FastifyRequest): Promise<void> => {
    if (userId === null) return;
    (req as any).authContext = { isAuthenticated: true, isAnonymous: false, type: 'user', userId, registeredUser: { id: userId, role: 'USER' } };
  };
}

const CONSENTED = new Date('2026-01-01T00:00:00.000Z');

async function transcribe(options: { voice?: Voice; userId?: string | null; body?: Record<string, unknown>; times?: number; voiceConsentAt?: Date | null; audioPreferences?: Record<string, unknown> } = {}) {
  const voice = options.voice === undefined
    ? { id: VOCAL, fileUrl: '2026/12/u/v.m4a', duration: 8_200, transcription: null, translations: null }
    : options.voice;
  const authorConsents = { dataProcessingConsentAt: CONSENTED, voiceDataConsentAt: options.voiceConsentAt === undefined ? CONSENTED : options.voiceConsentAt };
  const prisma = {
    postMedia: { findFirst: jest.fn<any>().mockResolvedValue(voice) },
    user: { findUnique: jest.fn<any>().mockResolvedValue(authorConsents) },
    userPreferences: { findUnique: jest.fn<any>().mockResolvedValue(options.audioPreferences ? { audio: options.audioPreferences } : null) },
  } as any;
  const app = Fastify({ logger: false });
  registerCommentVoiceRoutes(app, prisma, authAs(options.userId === undefined ? READER : options.userId));
  await app.ready();
  const responses = [];
  for (let i = 0; i < (options.times ?? 1); i += 1) {
    responses.push(await app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/transcribe`, payload: options.body ?? {} }));
  }
  await app.close();
  return { responses, prisma, calls: mockProcessPostAudio.mock.calls as Array<[Record<string, unknown>]> };
}

beforeEach(() => {
  mockProcessPostAudio.mockClear();
  mockCloningAllowed.mockReset();
  mockCloningAllowed.mockResolvedValue(true);
  mockAdmitCommentThread.mockReset();
  mockAdmitCommentThread.mockResolvedValue(THREAD);
});

describe('#24200 — transcrire le vocal d’un commentaire à la demande', () => {
  it('relance le pipeline du vocal sans transcription, sous la voix de son AUTEUR', async () => {
    const { responses, calls } = await transcribe();
    expect(responses[0].statusCode).toBe(200);
    expect(responses[0].json().data).toEqual({ status: 'processing', mediaId: VOCAL });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ postId: POST_ID, postMediaId: VOCAL, fileUrl: '2026/12/u/v.m4a', authorId: AUTHOR, durationMs: 8_200 });
  });

  it('ne demande que la lecture du fil, sur le commentaire visé, et seulement son vocal', async () => {
    const { prisma } = await transcribe();
    expect(mockAdmitCommentThread).toHaveBeenCalledWith(expect.anything(), COMMENT_ID, READER, 'read');
    const where = prisma.postMedia.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ commentId: COMMENT_ID, mimeType: { startsWith: 'audio/' } });
  });

  it('relance aussi un vocal transcrit dont aucune piste traduite n’existe : sans elles, aucun drapeau', async () => {
    const { responses, calls } = await transcribe({ voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription: TRANSCRIBED, translations: {} } });
    expect(responses[0].json().data.status).toBe('processing');
    expect(calls).toHaveLength(1);
  });

  it('remet au pipeline la transcription déjà gravée, en secondes : Whisper ne repasse pas', async () => {
    const stored = { ...TRANSCRIBED, segments: [{ text: 'Salut', startMs: 0, endMs: 1_500 }, { text: 'tout le monde', startMs: 1_500, endMs: 3_250 }] };
    const { calls } = await transcribe({ voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription: stored, translations: null } });
    expect(calls[0][0].mobileTranscription).toEqual({
      text: 'Salut tout le monde',
      language: 'fr',
      confidence: 0.9,
      segments: [{ text: 'Salut', start: 0, end: 1.5 }, { text: 'tout le monde', start: 1.5, end: 3.25 }],
    });
  });

  it('un vocal jamais transcrit part à Whisper', async () => {
    const { calls } = await transcribe();
    expect(calls[0][0]).not.toHaveProperty('mobileTranscription');
  });

  it('rend « completed » sans rien relancer quand la transcription et les pistes sont là', async () => {
    const { responses, calls } = await transcribe({ voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription: TRANSCRIBED, translations: TRACK } });
    expect(responses[0].json().data).toEqual({ status: 'completed', mediaId: VOCAL });
    expect(calls).toHaveLength(0);
  });

  it.each([[true, 'completed', 0], [false, 'processing', 1]])('une piste clonée se ressert seulement si l’AUTEUR accepte encore (%s, #26323)', async (allowed, status, relaunched) => {
    mockCloningAllowed.mockResolvedValue(allowed);
    const { responses, calls } = await transcribe({ voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription: TRANSCRIBED, translations: { en: { ...TRACK.en, cloned: true } } } });
    expect(responses[0].json().data.status).toBe(status);
    expect(calls).toHaveLength(relaunched as number);
    expect(mockCloningAllowed.mock.calls[0][1]).toEqual([AUTHOR]);
  });

  it('`force` relance un vocal déjà traité', async () => {
    const { calls } = await transcribe({ voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription: TRANSCRIBED, translations: TRACK }, body: { force: true } });
    expect(calls).toHaveLength(1);
  });

  it('un vocal déjà en traitement ne repart pas deux fois', async () => {
    const { responses, calls } = await transcribe({ times: 2 });
    expect(responses.map((r) => r.json().data.status)).toEqual(['processing', 'processing']);
    expect(calls).toHaveLength(1);
  });

  it('sans l’accord de l’AUTEUR sur sa voix, la demande est refusée : rien ne se traitera', async () => {
    const { responses, prisma, calls } = await transcribe({ voiceConsentAt: null });
    expect(responses[0].statusCode).toBe(403);
    expect(responses[0].json()).toMatchObject({ success: false, code: 'AUDIO_TRANSCRIPTION_NOT_ENABLED' });
    expect(prisma.user.findUnique.mock.calls[0][0].where).toEqual({ id: AUTHOR });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['déjà transcrit : terminé, rien ne repart', TRANSCRIBED, 'completed', 0],
    ['jamais transcrit : sa transcription part', null, 'processing', 1],
  ] as const)('l’AUTEUR a coupé les voix traduites — %s', async (_cas, transcription, status, relaunched) => {
    const { responses, calls } = await transcribe({
      voice: { id: VOCAL, fileUrl: 'v.m4a', duration: null, transcription, translations: null },
      audioPreferences: { ttsEnabled: false },
    });
    expect(responses[0].json().data).toEqual({ status, mediaId: VOCAL });
    expect(calls).toHaveLength(relaunched);
  });

  it('un fil que le lecteur ne voit pas se sert comme un commentaire absent', async () => {
    mockAdmitCommentThread.mockResolvedValue(null);
    const { responses, calls } = await transcribe();
    expect(responses[0].statusCode).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('un commentaire sans vocal rend 404', async () => {
    const { responses, calls } = await transcribe({ voice: null });
    expect(responses[0].statusCode).toBe(404);
    expect(responses[0].json().code).toBe('COMMENT_VOICE_NOT_FOUND');
    expect(calls).toHaveLength(0);
  });

  it('refuse un visiteur sans compte', async () => {
    const { responses, calls } = await transcribe({ userId: null });
    expect(responses[0].statusCode).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('refuse un corps mal formé', async () => {
    const { responses } = await transcribe({ body: { force: 'oui' } });
    expect(responses[0].statusCode).toBe(400);
  });
});
