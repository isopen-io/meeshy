/**
 * #26330 — un vocal servi ne s'annonce pas en échec 15 minutes plus tard.
 *
 * La passerelle gardait le numéro de la requête audio pour elle : le translator
 * en inventait un autre, aucune réponse ne soldait la requête, et son échéance
 * diffusait `audio:translation-failed` pour chaque vocal, même traduit.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

jest.mock('../utils/zmq-helpers', () => ({
  ...jest.requireActual<typeof import('../utils/zmq-helpers')>('../utils/zmq-helpers'),
  loadAudioAsBinary: jest.fn(async () => ({ buffer: Buffer.from('RIFF'), mimeType: 'audio/wav', size: 4 })),
}));

import { ZmqTranslationClient } from '../ZmqTranslationClient';
import { keepTranslatorAlive } from './helpers/keepTranslatorAlive';
import type { ZmqMessageHandler } from '../ZmqMessageHandler';

type SentMessage = Record<string, unknown>;

type ClientInternals = {
  messageHandler: ZmqMessageHandler;
  requestSender: { hasPendingRequest(taskId: string): boolean };
};

const internals = (client: ZmqTranslationClient): ClientInternals => client as unknown as ClientInternals;

function buildClient() {
  const sent: SentMessage[] = [];
  const client = new ZmqTranslationClient();
  keepTranslatorAlive(client);
  const connectionManager = {
    send: jest.fn(async (message: SentMessage) => {
      sent.push(message);
    }),
    sendMultipart: jest.fn(async (message: SentMessage) => {
      sent.push(message);
    }),
  };
  Object.assign(client as object, { connectionManager });
  Object.assign((client as unknown as { requestSender: object }).requestSender, { connectionManager });
  return { client, sent };
}

const wire = (client: ZmqTranslationClient, frame: Record<string, unknown>) =>
  internals(client).messageHandler.handleMessage(Buffer.from(JSON.stringify(frame), 'utf-8'));

const sendAudio = (client: ZmqTranslationClient) =>
  client.sendAudioProcessRequest({
    messageId: 'msg-1',
    attachmentId: 'att-1',
    conversationId: 'conv-1',
    senderId: 'user-1',
    audioPath: '/tmp/vocal.wav',
    audioDurationMs: 1200,
    targetLanguages: ['en'],
    generateVoiceClone: false,
    modelType: 'medium',
  });


const DEADMAN_MS = 15 * 60_000;

const failuresOf = (client: ZmqTranslationClient) => {
  const seen: unknown[] = [];
  client.on('audioProcessError', (event) => seen.push(event));
  return seen;
};

const progress = (type: string, taskId: unknown) => ({
  type, taskId, messageId: 'msg-1', attachmentId: 'att-1', language: 'en',
  transcription: { text: 'bonjour', language: 'fr' },
  translatedAudio: { targetLanguage: 'en', translatedText: 'hello', segments: [] },
});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('L’échéance d’une requête audio', () => {
  it('tombe avec la réponse, qui porte le numéro envoyé', async () => {
    const { client, sent } = buildClient();
    const failures = failuresOf(client);
    const taskId = await sendAudio(client);

    await wire(client, { ...progress('audio_process_completed', sent[0].taskId), translatedAudios: [] });

    expect(sent[0].taskId).toBe(taskId);
    expect(internals(client).requestSender.hasPendingRequest(taskId)).toBe(false);
    await jest.advanceTimersByTimeAsync(DEADMAN_MS * 2);
    expect(failures).toEqual([]);
  });

  it.each([
    'transcription_ready',
    'audio_translation_ready',
    'audio_translations_progressive',
    'audio_translations_completed',
  ])('repart de zéro quand le translator avance (%s)', async (type) => {
    const { client } = buildClient();
    const failures = failuresOf(client);
    const taskId = await sendAudio(client);

    await jest.advanceTimersByTimeAsync(DEADMAN_MS - 1000);
    await wire(client, progress(type, taskId));
    await jest.advanceTimersByTimeAsync(DEADMAN_MS - 1000);
    expect(failures).toEqual([]);

    await jest.advanceTimersByTimeAsync(2000);
    expect(failures).toEqual([expect.objectContaining({ taskId, attachmentId: 'att-1' })]);
  });

  it('une avancée sous un numéro inconnu n’arme rien', async () => {
    const { client } = buildClient();
    const failures = failuresOf(client);

    await wire(client, progress('transcription_ready', 'inconnu'));
    await jest.advanceTimersByTimeAsync(DEADMAN_MS * 2);

    expect(failures).toEqual([]);
  });
});
