/**
 * Le journal de la passerelle ne porte jamais ce qui a été dit : quatre trames
 * vocales du translator y posaient les cinquante premiers caractères de la
 * transcription. Il n'en dit plus que la longueur.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const journal: unknown[][] = [];
const record = (...args: unknown[]) => { journal.push(args); };

jest.mock('../../../utils/logger-enhanced', () => {
  const sink = { debug: record, info: record, warn: record, error: record, trace: record };
  return { enhancedLogger: { ...sink, child: () => sink } };
});

import { ZmqMessageHandler } from '../ZmqMessageHandler';

const SPOKEN = 'rendez-vous chez le notaire mardi';
const transcription = { text: SPOKEN, language: 'fr', confidence: 0.9, source: 'whisper', segments: [{ text: SPOKEN, startMs: 0, endMs: 900 }] };
const ids = { taskId: 'tache', messageId: 'message', attachmentId: 'piece', processingTimeMs: 1 };

describe('ZmqMessageHandler : aucun texte dit dans le journal', () => {
  beforeEach(() => { journal.splice(0, journal.length); });

  it.each([
    ['audio_process_completed', 'audioProcessCompleted', { ...ids, transcription, translatedAudios: [], voiceModelUserId: 'u', voiceModelQuality: 1 }],
    ['transcription_completed', 'transcriptionCompleted', { ...ids, transcription }],
    ['transcription_ready', 'transcriptionReady', { ...ids, transcription }],
    ['voice_translation_completed', 'voiceTranslationJobCompleted', { jobId: 'job', userId: 'u', timestamp: 1, result: { translationId: 't', originalAudio: { transcription: SPOKEN, language: 'fr', durationMs: 1, confidence: 1 }, translations: [], processingTimeMs: 1 } }],
  ] as const)('%s', async (type, _event, payload) => {
    const handler = new ZmqMessageHandler();
    const emitted = jest.spyOn(handler, 'emit');

    await handler.handleMessage(Buffer.from(JSON.stringify({ type, ...payload }), 'utf-8'));

    expect(emitted).toHaveBeenCalled();
    expect(journal.length).toBeGreaterThan(0);
    expect(JSON.stringify(journal)).not.toContain(SPOKEN.slice(0, 12));
    expect(JSON.stringify(journal)).toContain(`${SPOKEN.length} caractères`);
  });
});
