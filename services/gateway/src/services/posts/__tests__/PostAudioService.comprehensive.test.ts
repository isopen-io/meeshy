/**
 * PostAudioService — comprehensive coverage
 *
 * Covers scenarios not already tested in PostAudioService.routing.test.ts:
 *  - ZMQ client unavailable → processPostAudio is a no-op
 *  - http URL path resolution
 *  - translateToAllLanguages: false → no target languages
 *  - handleAudioTranslationsReady: persists + broadcasts
 *  - handleAudioTranslationsReady: post not found after update → warns, no crash
 *  - broadcastPostUpdate: post not found → logs warning
 *  - static shared: throws when not initialized
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// ─── Mocks (hoisted) ──────────────────────────────────────────────────────────

jest.mock('../../ZmqSingleton', () => ({
  ZMQSingleton: {
    getInstanceSync: jest.fn(),
  },
}));

jest.mock('../../../utils/languages', () => ({
  getLanguagesWithTranslation: jest.fn(() => [
    { code: 'en' },
    { code: 'fr' },
    { code: 'es' },
  ]),
}));

jest.mock('@meeshy/shared/utils/attachment-validators', () => ({
  parseAttachmentTranscription: jest.fn(() => ({ ok: true })),
}));

process.env.UPLOAD_PATH = '/opt/uploads';

// ─── Imports (after mocks) ────────────────────────────────────────────────────

import { ZMQSingleton } from '../../ZmqSingleton';
import { PostAudioService } from '../PostAudioService';

// ─── Fakes ────────────────────────────────────────────────────────────────────

type AudioProcessPayload = {
  messageId: string;
  attachmentId: string;
  conversationId: string;
  senderId: string;
  audioPath: string;
  audioDurationMs: number;
  targetLanguages: string[];
  generateVoiceClone: boolean;
  modelType: string;
  postId?: string;
  postMediaId?: string;
  mobileTranscription?: { text: string; language: string; confidence: number; source: string; segments?: Array<{ text: string; startMs: number; endMs: number }> };
};

const makeMockZmqClient = () => ({
  sendAudioProcessRequest: jest.fn().mockResolvedValue('task-id'),
});

const CONSENTED = new Date('2026-01-01T00:00:00.000Z');
const ADULT_BIRTH_DATE = new Date('1990-06-15T00:00:00.000Z');
const MINOR_BIRTH_DATE = new Date(Date.UTC(new Date().getUTCFullYear() - 12, 0, 1));

const makeMockPrisma = (
  postResult: object | null = { id: 'post-1', authorId: 'author-1' },
  authorBirthDate: Date | null = null,
) => ({
  user: {
    findUnique: jest.fn().mockResolvedValue({
      dataProcessingConsentAt: CONSENTED,
      analyticsConsentAt: null,
      voiceDataConsentAt: CONSENTED,
      voiceProfileConsentAt: CONSENTED,
      voiceCloningEnabledAt: CONSENTED,
      birthDate: authorBirthDate,
    }),
  },
  userPreferences: { findUnique: jest.fn().mockResolvedValue(null) },
  postMedia: {
    findUnique: jest.fn().mockResolvedValue({ translations: null }),
    update: jest.fn().mockResolvedValue({}),
  },
  post: {
    findFirst: jest.fn().mockResolvedValue(postResult),
  },
});

const makeMockSocialEvents = () => ({
  broadcastPostUpdated: jest.fn().mockResolvedValue(undefined),
});

const makeService = (
  zmqClient: ReturnType<typeof makeMockZmqClient> | null,
  prisma = makeMockPrisma(),
) => {
  (ZMQSingleton.getInstanceSync as jest.Mock).mockReturnValue(zmqClient);
  const socialEvents = makeMockSocialEvents();
  // @ts-expect-error accessing private static
  PostAudioService._shared = null;
  return {
    service: PostAudioService.init(
      prisma as unknown as Parameters<typeof PostAudioService.init>[0],
      socialEvents as unknown as Parameters<typeof PostAudioService.init>[1],
    ),
    prisma,
    socialEvents,
  };
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('PostAudioService — comprehensive', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // @ts-expect-error accessing private static
    PostAudioService._shared = null;
  });

  describe('static shared getter', () => {
    it('throws when service has not been initialized', () => {
      expect(() => PostAudioService.shared).toThrow('PostAudioService not initialized');
    });

    it('returns the initialized instance after init', () => {
      const { service } = makeService(makeMockZmqClient());
      expect(PostAudioService.shared).toBe(service);
    });
  });

  describe('processPostAudio — ZMQ unavailable', () => {
    it('is a no-op when ZMQ client returns null', async () => {
      const { service } = makeService(null);
      await expect(
        service.processPostAudio({
          postId: 'post-1',
          postMediaId: 'media-1',
          fileUrl: '/uploads/audio/a.m4a',
          authorId: 'user-1',
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('processPostAudio — file URL resolution', () => {
    it('resolves http URL to local path using pathname', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: 'http://example.com/uploads/audio/file.m4a',
        authorId: 'user-1',
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].audioPath).toBe('/opt/uploads/audio/file.m4a');
    });

    it('resolves /uploads/-prefixed path by stripping /uploads prefix', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '/uploads/audio/local.m4a',
        authorId: 'user-1',
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].audioPath).toBe('/opt/uploads/audio/local.m4a');
    });

    it('uses raw path when not http and not /uploads/', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '/absolute/path/file.m4a',
        authorId: 'user-1',
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].audioPath).toBe('/absolute/path/file.m4a');
    });
  });

  describe('processPostAudio — clé relative de TUS (#24125)', () => {
    it('joint la clé relative au volume des dépôts', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({ postId: 'post-1', postMediaId: 'media-1', fileUrl: '2026/12/u1/x_abc.m4a', authorId: 'user-1' });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].audioPath).toBe('/opt/uploads/2026/12/u1/x_abc.m4a');
    });

    it('transmet la durée du média au traducteur', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({ postId: 'post-1', postMediaId: 'media-1', fileUrl: '2026/12/u1/x.m4a', authorId: 'user-1', durationMs: 12_400 });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].audioDurationMs).toBe(12_400);
    });

    it("transmet la transcription de l'appareil, segments en millisecondes, pour traduire sans retranscrire", async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '2026/12/u1/x.m4a',
        authorId: 'user-1',
        mobileTranscription: { text: 'Bonjour à tous', language: 'fr', confidence: 0.9, segments: [{ text: 'Bonjour', start: 0, end: 0.6 }, { text: 'à tous', start: 0.6, end: 1.2 }] },
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].mobileTranscription).toEqual({
        text: 'Bonjour à tous',
        language: 'fr',
        confidence: 0.9,
        source: 'mobile',
        segments: [
          { text: 'Bonjour', startMs: 0, endMs: 600 },
          { text: 'à tous', startMs: 600, endMs: 1200 },
        ],
      });
      expect(payload[0].targetLanguages.length).toBeGreaterThan(0);
    });
  });

  describe('processPostAudio — translation flag', () => {
    it('sends no target languages when translateToAllLanguages is false', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq);

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '/uploads/audio/a.m4a',
        authorId: 'user-1',
        translateToAllLanguages: false,
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].targetLanguages).toHaveLength(0);
      expect(payload[0].generateVoiceClone).toBe(false);
    });

    it('sends platform languages when translateToAllLanguages is true (default)', async () => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq, makeMockPrisma(undefined, ADULT_BIRTH_DATE));

      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '/uploads/audio/a.m4a',
        authorId: 'user-1',
      });

      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      expect(payload[0].targetLanguages.length).toBeGreaterThan(0);
      expect(payload[0].generateVoiceClone).toBe(true);
    });
  });

  describe('processPostAudio — clonage vocal à 18 ans révolus (#17309)', () => {
    const cloneFor = async (birthDate: Date | null) => {
      const zmq = makeMockZmqClient();
      const { service } = makeService(zmq, makeMockPrisma(undefined, birthDate));
      await service.processPostAudio({
        postId: 'post-1',
        postMediaId: 'media-1',
        fileUrl: '/uploads/audio/a.m4a',
        authorId: 'user-1',
      });
      const payload = (zmq.sendAudioProcessRequest as jest.Mock).mock.calls[0] as [AudioProcessPayload];
      return payload[0];
    };

    it('traduit la voix d’un auteur mineur sans jamais la cloner', async () => {
      const payload = await cloneFor(MINOR_BIRTH_DATE);
      expect(payload.targetLanguages.length).toBeGreaterThan(0);
      expect(payload.generateVoiceClone).toBe(false);
    });

    it('clone la voix d’un auteur consentant sans date de naissance (#26323)', async () => {
      expect((await cloneFor(null)).generateVoiceClone).toBe(true);
    });
  });

  describe('processPostAudio — l’accord de l’auteur décide de ce qui part', () => {
    const processedFor = async (author: object | Error, audioPreferences: object | null = null) => {
      const zmq = makeMockZmqClient();
      const prisma = makeMockPrisma(undefined, ADULT_BIRTH_DATE);
      const { service } = makeService(zmq, {
        ...prisma,
        user: { findUnique: author instanceof Error ? jest.fn().mockRejectedValue(author) : jest.fn().mockResolvedValue(author) },
        userPreferences: { findUnique: jest.fn().mockResolvedValue(audioPreferences && { audio: audioPreferences }) },
      });
      await service.processPostAudio({ postId: 'post-1', postMediaId: 'media-1', fileUrl: '/uploads/audio/a.m4a', authorId: 'user-1' });
      return (zmq.sendAudioProcessRequest as jest.Mock).mock.calls.map(([payload]) => payload as AudioProcessPayload);
    };
    const consents = (voiceDataConsentAt: Date | null) => ({
      dataProcessingConsentAt: CONSENTED, analyticsConsentAt: null, voiceDataConsentAt,
      voiceProfileConsentAt: CONSENTED, voiceCloningEnabledAt: CONSENTED, birthDate: ADULT_BIRTH_DATE,
    });

    it('sans accord sur sa voix, rien ne part au traducteur', async () => {
      expect(await processedFor(consents(null))).toEqual([]);
    });

    it('un accord illisible ferme, comme pour un message', async () => {
      expect(await processedFor(new Error('base injoignable'))).toEqual([]);
    });

    it('voix traduite coupée : la transcription part, sans langue cible ni clonage', async () => {
      expect(await processedFor(consents(CONSENTED), { ttsEnabled: false })).toEqual([
        expect.objectContaining({ postMediaId: 'media-1', targetLanguages: [], generateVoiceClone: false }),
      ]);
    });

    it('avec son accord, sa voix part vers toutes les langues', async () => {
      expect(await processedFor(consents(CONSENTED))).toEqual([
        expect.objectContaining({ targetLanguages: ['en', 'fr', 'es'], generateVoiceClone: true }),
      ]);
    });
  });

  describe('handleAudioTranslationsReady', () => {
    it('persists translations to postMedia and broadcasts post update', async () => {
      const prisma = makeMockPrisma({ id: 'post-1', authorId: 'author-1' });
      const { service, socialEvents } = makeService(makeMockZmqClient(), prisma);

      await service.handleAudioTranslationsReady({
        postId: 'post-1',
        postMediaId: 'media-1',
        translations: {
          fr: {
            type: 'audio', transcription: 'Bonjour', path: '/fr.m4a', url: 'http://cdn/fr.m4a',
            durationMs: 2000, format: 'm4a', cloned: true, quality: 0.95, ttsModel: 'chatterbox',
          },
        },
      });

      expect(prisma.postMedia.update).toHaveBeenCalledWith({
        where: { id: 'media-1' },
        data: {
          translations: expect.objectContaining({ fr: expect.any(Object) }),
        },
        // `commentId` is read back to route the broadcast to the media owner
        // (comment vs post). Null/absent → post path (this test).
        select: { commentId: true },
      });
      expect(socialEvents.broadcastPostUpdated).toHaveBeenCalledTimes(1);
    });

    it('does not crash when post is not found after update', async () => {
      const prisma = makeMockPrisma(null);
      const { service, socialEvents } = makeService(makeMockZmqClient(), prisma);

      await expect(
        service.handleAudioTranslationsReady({
          postId: 'post-missing',
          postMediaId: 'media-1',
          translations: {},
        }),
      ).resolves.toBeUndefined();

      expect(socialEvents.broadcastPostUpdated).not.toHaveBeenCalled();
    });
  });

  describe('handleTranscriptionReady — post not found', () => {
    it('does not broadcast when post is not found after transcription persisted', async () => {
      const prisma = makeMockPrisma(null);
      const { service, socialEvents } = makeService(makeMockZmqClient(), prisma);

      await service.handleTranscriptionReady({
        postId: 'post-missing',
        postMediaId: 'media-1',
        transcription: { text: 'hello', language: 'en' },
      });

      expect(prisma.postMedia.update).toHaveBeenCalledTimes(1);
      expect(socialEvents.broadcastPostUpdated).not.toHaveBeenCalled();
    });
  });

  describe('error handling — catch blocks', () => {
    it('swallows sendAudioProcessRequest errors without throwing', async () => {
      const zmq = makeMockZmqClient();
      (zmq.sendAudioProcessRequest as jest.Mock).mockRejectedValue(new Error('ZMQ network error'));
      const { service } = makeService(zmq);

      await expect(
        service.processPostAudio({
          postId: 'post-1',
          postMediaId: 'media-1',
          fileUrl: '/uploads/audio/a.m4a',
          authorId: 'user-1',
        }),
      ).resolves.toBeUndefined();
    });

    it('swallows postMedia.update errors in handleTranscriptionReady', async () => {
      const prisma = makeMockPrisma({ id: 'post-1', authorId: 'author-1' });
      (prisma.postMedia.update as jest.Mock).mockRejectedValue(new Error('DB error'));
      const { service, socialEvents } = makeService(makeMockZmqClient(), prisma);

      await expect(
        service.handleTranscriptionReady({
          postId: 'post-1',
          postMediaId: 'media-1',
          transcription: { text: 'hello', language: 'en' },
        }),
      ).resolves.toBeUndefined();

      expect(socialEvents.broadcastPostUpdated).not.toHaveBeenCalled();
    });

    it('swallows postMedia.update errors in handleAudioTranslationsReady', async () => {
      const prisma = makeMockPrisma({ id: 'post-1', authorId: 'author-1' });
      (prisma.postMedia.update as jest.Mock).mockRejectedValue(new Error('DB error'));
      const { service, socialEvents } = makeService(makeMockZmqClient(), prisma);

      await expect(
        service.handleAudioTranslationsReady({
          postId: 'post-1',
          postMediaId: 'media-1',
          translations: {},
        }),
      ).resolves.toBeUndefined();

      expect(socialEvents.broadcastPostUpdated).not.toHaveBeenCalled();
    });
  });

  describe('handleTranscriptionReady — Zod validation failure', () => {
    it('still persists transcription and warns when parseAttachmentTranscription returns ok:false', async () => {
      const { parseAttachmentTranscription } = await import('@meeshy/shared/utils/attachment-validators');
      (parseAttachmentTranscription as jest.Mock).mockReturnValueOnce({
        ok: false,
        code: 'INVALID',
        issues: ['text required'],
      });

      const prisma = makeMockPrisma({ id: 'post-1', authorId: 'author-1' });
      const { service } = makeService(makeMockZmqClient(), prisma);

      await service.handleTranscriptionReady({
        postId: 'post-1',
        postMediaId: 'media-1',
        transcription: { text: 'hello', language: 'en' },
      });

      expect(prisma.postMedia.update).toHaveBeenCalledTimes(1);
    });
  });
});
