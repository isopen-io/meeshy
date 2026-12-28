/**
 * #26467 — le traducteur envoie chaque langue d'un vocal dès qu'elle est prête, puis
 * toutes ensemble dans son résultat final : une piste ne s'écrit qu'une fois, et seules
 * les langues de la tâche s'annoncent.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';

const zmq = new EventEmitter();
jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn(async () => zmq) } }));
const writeTranslatedTrack = jest.fn<(prisma: unknown, track: { language: string; bytes: Buffer }) => Promise<void>>();
jest.mock('../../../services/attachments/atRest/translatedTrackWrite', () => ({
  writeTranslatedTrack: (prisma: unknown, track: { language: string; bytes: Buffer }) => writeTranslatedTrack(prisma, track),
}));

import { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';

type Entry = Record<string, unknown>;
const OLD_GERMAN = { type: 'audio', transcription: 'alt', url: '/old_de.mp3', path: '/old_de.mp3', updatedAt: '2026-01-01T00:00:00.000Z' };
const target = { messageId: 'msg', attachmentId: 'att' };
const sound = (language: string, over: object = {}) => ({
  targetLanguage: language, translatedText: `text ${language}`, audioUrl: '', audioPath: '', durationMs: 900, voiceCloned: true, voiceQuality: 0.5,
  audioMimeType: 'audio/mp3', _audioBinary: Buffer.from(`sound ${language}`), ...over,
});

const start = async () => {
  const row = { id: 'att', messageId: 'msg', duration: 1, transcription: null as Entry | null, translations: { de: OLD_GERMAN } as Record<string, Entry> };
  const prisma = {
    messageAttachment: {
      findUnique: async () => structuredClone(row),
      // La base rend ce qu'elle a reçu en JSON : les dates y sont des chaînes.
      update: async ({ data }: { data: object }) => Object.assign(row, JSON.parse(JSON.stringify(data))),
    },
  };
  const jobs = { getAndDeleteJobMapping: async () => ({ ...target, conversationId: 'conv', userId: 'u', jobType: 'voice', timestamp: 1 }) };
  const service = new MessageTranslationService(prisma as never, jobs as never);
  await service.initialize();
  const announced: string[] = [];
  for (const name of ['audioTranslationReady', 'audioTranslationsProgressive', 'audioTranslationsCompleted']) {
    service.on(name, (event: { language: string }) => announced.push(`${name} ${event.language}`));
  }
  return { row, announced };
};

const one = (event: string, language: string, over: { taskId?: string; audio?: object } = {}) =>
  zmq.emit(event, { taskId: over.taskId ?? 'task', ...target, language, translatedAudio: sound(language, over.audio) });
const all = (languages: readonly string[]) =>
  zmq.emit('audioProcessCompleted', {
    taskId: 'task', ...target, transcription: { text: 'bonjour', language: 'fr', confidence: 1, source: 'whisper' },
    translatedAudios: languages.map((language) => sound(language)), voiceModelUserId: 'speaker', voiceModelQuality: 1, processingTimeMs: 1,
  });
let writing = 0;
/** Une écriture en cours se compte : `settle` attend sa fin réelle, pas une durée. */
const slowWrite = async () => {
  writing += 1;
  await new Promise((resolve) => setTimeout(resolve, 10));
  writing -= 1;
};
const settle = async () => {
  for (let quietTurns = 0; quietTurns < 20; quietTurns = writing === 0 ? quietTurns + 1 : 0) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};
const written = () => writeTranslatedTrack.mock.calls.map(([, track]) => track.language).sort();

describe('les pistes traduites d un vocal', () => {
  beforeEach(() => {
    zmq.removeAllListeners();
    // Plus lente que le résultat final, qui suit la dernière langue de quelques millisecondes.
    writeTranslatedTrack.mockReset().mockImplementation(slowWrite);
  });

  it('s écrivent une seule fois chacune, même quand le résultat final arrive pendant l écriture', async () => {
    const { row } = await start();
    one('audioTranslationsProgressive', 'en');
    one('audioTranslationsProgressive', 'es');
    one('audioTranslationsCompleted', 'pt');
    all(['en', 'es', 'pt']);
    await settle();

    expect(written()).toEqual(['en', 'es', 'pt']);
    expect(row.transcription).toMatchObject({ text: 'bonjour' });
    expect(row.translations.de).toEqual(OLD_GERMAN);
    for (const language of ['en', 'es', 'pt']) {
      expect(row.translations[language]).toMatchObject({
        transcription: `text ${language}`, url: `/api/v1/attachments/file/translated/att_${language}.mp3`, voiceModelId: 'speaker',
      });
    }
  });

  it('ne font pas annoncer une langue que la tâche n a pas traduite', async () => {
    const { announced } = await start();
    one('audioTranslationsProgressive', 'en');
    one('audioTranslationsCompleted', 'es');
    await settle();
    // Deux langues s'écrivent en même temps : la première finie s'annonce la première.
    expect([...announced].sort()).toEqual(['audioTranslationsCompleted es', 'audioTranslationsProgressive en']);

    all(['en', 'es']);
    await settle();

    expect(announced.slice(2)).toEqual(['audioTranslationReady en', 'audioTranslationReady es']);
  });

  it('s annoncent une seule fois quand le vocal n a qu une langue', async () => {
    const { announced, row } = await start();
    one('audioTranslationReady', 'en');
    all(['en']);
    await settle();

    expect(announced).toEqual(['audioTranslationReady en']);
    expect(row.translations.en).toMatchObject({ voiceModelId: 'speaker' });
  });

  it('s écrivent et s annoncent depuis le résultat final quand les annonces une à une se sont perdues', async () => {
    const { announced } = await start();
    all(['en', 'es']);
    await settle();

    expect(written()).toEqual(['en', 'es']);
    expect(announced).toEqual(['audioTranslationReady en', 'audioTranslationReady es']);
  });

  it('s écrivent au résultat final quand la première écriture a échoué', async () => {
    const { row, announced } = await start();
    writeTranslatedTrack.mockRejectedValueOnce(new Error('disk full'));
    one('audioTranslationReady', 'en');
    all(['en']);
    await settle();

    expect(written()).toEqual(['en', 'en']);
    expect(row.translations.en!.url).toBe('/api/v1/attachments/file/translated/att_en.mp3');
    expect(announced).toEqual(['audioTranslationReady en', 'audioTranslationReady en']);
  });

  it.each([
    ['son texte était parti sans voix', { textOnly: true, _audioBinary: null }],
    ['son adresse était partie sans octets', { _audioBinary: null }],
  ])('s écrivent au résultat final quand %s', async (_label, audio) => {
    const { row } = await start();
    one('audioTranslationReady', 'en', { audio });
    all(['en']);
    await settle();

    expect(written()).toEqual(['en']);
    expect(row.translations.en!.url).toBe('/api/v1/attachments/file/translated/att_en.mp3');
  });

  it('gardent la version la plus récente d une langue redemandée entre-temps', async () => {
    const { row } = await start();
    one('audioTranslationsProgressive', 'en');
    await settle();
    one('audioTranslationReady', 'en', { taskId: 'later', audio: { translatedText: 'newer text' } });
    await settle();
    all(['en']);
    await settle();

    expect(written()).toEqual(['en', 'en']);
    expect(row.translations.en!.transcription).toBe('newer text');
  });

  it('n annoncent, à la fin d un travail vocal, que les langues de ce travail', async () => {
    const { announced } = await start();
    zmq.emit('voiceTranslationCompleted', {
      jobId: 'job', status: 'completed', userId: 'u', timestamp: 1,
      result: { translationId: 'tr', originalAudio: { transcription: 'bonjour', language: 'fr', durationMs: 1, confidence: 1 }, translations: [sound('en')], processingTimeMs: 1 },
    });
    await settle();

    expect(announced).toEqual(['audioTranslationReady en']);
  });
});
