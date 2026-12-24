/**
 * #26323 — le translator range une voix sous son AUTEUR : la passerelle le lui nomme.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { AudioTranslateService } from '../../../services/AudioTranslateService';
import { MockZmqClient, createMockPrisma } from '../../helpers/audio-translate-service-doubles';

describe('AudioTranslateService — l’auteur de la voix', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('nomme l’auteur de la voix au translator, en direct comme en différé (#26323)', () => {
    const zmq = new MockZmqClient();
    const service = new AudioTranslateService(createMockPrisma() as any, zmq as any);
    const options = { targetLanguages: ['de'], generateVoiceClone: true };
    void service.translateSync('user-1', { ...options, originalSenderId: 'author' }).catch(() => undefined);
    void service.translateAsync('user-1', { ...options, originalSenderId: 'author' }).catch(() => undefined);
    void service.translateSync('user-1', options).catch(() => undefined);

    const sent = zmq.sendVoiceAPIRequest.mock.calls.map(([request]) => request as { originalSenderId?: string });
    expect(sent.map((request) => request.originalSenderId)).toEqual(['author', 'author', undefined]);
  });
});
