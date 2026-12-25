/** #26330 — la fin d'une tâche vocale : le son qui arrive se sert, son absence et l'échec se disent. */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';

const zmq = new EventEmitter();
jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn(async () => zmq) } }));
const writeTranslatedTrack = jest.fn<(prisma: unknown, track: { bytes: Buffer }) => Promise<void>>(async () => undefined);
jest.mock('../../../services/attachments/atRest/translatedTrackWrite', () => ({
  writeTranslatedTrack: (prisma: unknown, track: { bytes: Buffer }) => writeTranslatedTrack(prisma, track),
}));

import { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';

/** Attend l'effet, pas un nombre de tours : l'écriture du son dépend du disque. */
const settled = async (seen: () => boolean) => { for (let i = 0; i < 400 && !seen(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); };
const mapping = { messageId: 'msg', attachmentId: 'att', conversationId: 'conv', userId: 'u', jobType: 'voice', timestamp: 1 };

const start = async (job: typeof mapping | null) => {
  const update = jest.fn(async (_args: { data: { translations: Record<string, Record<string, unknown>> } }) => ({}));
  const prisma = { messageAttachment: { findUnique: jest.fn(async () => ({ id: 'att', messageId: 'msg', duration: 1, translations: {} })), update } };
  const service = new MessageTranslationService(prisma as never, { getAndDeleteJobMapping: jest.fn(async () => job) } as never);
  await service.initialize();
  return { service, update };
};

const completed = (sound: object) => ({
  jobId: 'job', status: 'completed', userId: 'u', timestamp: 1,
  result: {
    translationId: 'tr',
    originalAudio: { transcription: 'Bonjour', language: 'fr', durationMs: 1000, confidence: 0.9 },
    translations: [{ targetLanguage: 'en', translatedText: 'Hello', durationMs: 900, voiceCloned: false, voiceQuality: 0, ...sound }],
    processingTimeMs: 1,
  },
});

describe('a voice job that ends (#26330)', () => {
  beforeEach(() => { zmq.removeAllListeners(); writeTranslatedTrack.mockClear(); });

  it('writes the received sound and announces it under its real format', async () => {
    const { update } = await start(mapping);

    zmq.emit('voiceTranslationCompleted', completed({ audioBase64: Buffer.from('voix').toString('base64'), audioMimeType: 'audio/opus' }));
    await settled(() => update.mock.calls.length > 0);

    expect(writeTranslatedTrack.mock.calls[0]![1].bytes.toString()).toBe('voix');
    expect(update.mock.calls[0]![0].data.translations.en).toMatchObject({
      transcription: 'Hello', format: 'opus', url: '/api/v1/attachments/file/translated/att_en.opus',
    });
  });

  it('keeps the text and announces no track when no sound came', async () => {
    const { update } = await start(mapping);

    zmq.emit('voiceTranslationCompleted', completed({ audioUrl: '/outputs/audio/translated/x.opus' }));
    await settled(() => update.mock.calls.length > 0);

    const written = update.mock.calls[0]![0].data.translations.en!;
    expect(written.transcription).toBe('Hello');
    expect(written.url).toBeUndefined();
  });

  it('serves the text sent ahead of its voice, and announces no track yet', async () => {
    const { service, update } = await start(mapping);
    const progressive: Array<{ translatedAudio: { translatedText: string; url: string } }> = [];
    const finished = jest.fn();
    service.on('audioTranslationsProgressive', (event) => progressive.push(event));
    service.on('audioTranslationReady', finished);

    zmq.emit('audioTranslationsProgressive', {
      taskId: 'job', messageId: 'msg', attachmentId: 'att', language: 'en',
      translatedAudio: { targetLanguage: 'en', translatedText: 'Hello', audioUrl: '', audioPath: '', durationMs: 0, voiceCloned: false, voiceQuality: 0, audioMimeType: 'audio/mp3', textOnly: true, _audioBinary: null },
    });
    await settled(() => progressive.length > 0);

    expect(update.mock.calls[0]![0].data.translations.en).toMatchObject({ transcription: 'Hello' });
    expect(update.mock.calls[0]![0].data.translations.en!.url).toBeUndefined();
    expect(progressive[0]!.translatedAudio).toMatchObject({ translatedText: 'Hello', url: '' });
    expect(finished).not.toHaveBeenCalled();
  });

  it.each([[mapping, [{ taskId: 'job', messageId: 'msg', attachmentId: 'att', error: 'x', errorCode: 'translation_failed' }]], [null, []]])(
    'names the piece whose translation failed, when there is one',
    async (job, announced) => {
      const { service } = await start(job);
      const events: unknown[] = [];
      const ended = jest.fn();
      service.on('voiceTranslationJobFailed', ended);
      service.on('audioTranslationError', (event) => events.push(event));

      zmq.emit('voiceTranslationFailed', { jobId: 'job', status: 'failed', userId: 'u', timestamp: 1, error: 'x', errorCode: 'translation_failed' });
      await settled(() => ended.mock.calls.length > 0);

      expect(events).toEqual(announced);
    },
  );
});
