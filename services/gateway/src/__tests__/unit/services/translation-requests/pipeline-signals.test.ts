/**
 * Les événements du pipeline, ramenés à « ce contenu, cette langue » (#26312).
 *
 * @jest-environment node
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it, jest } from '@jest/globals';
import { listenToPipeline, type PipelineSignal } from '../../../../services/translation-requests/pipelineSignals';

const listen = () => {
  const service = new EventEmitter();
  const client = new EventEmitter();
  const seen: PipelineSignal[] = [];
  const onError = jest.fn();
  const stop = listenToPipeline({ service, client }, async (signal) => void seen.push(signal), onError);
  return { service, client, seen, stop, onError };
};

describe('listenToPipeline', () => {
  it.each([
    ['m1', 'm1'],
    ['post:p1', 'p1'],
    ['story:s1', 's1'],
    ['comment:c1', 'c1'],
    ['media-caption:x1', 'x1'],
  ])('« %s » désigne %s', (messageId, targetId) => {
    const { client, seen } = listen();
    client.emit('translationCompleted', { result: { messageId, targetLanguage: 'en-US' } });
    expect(seen).toEqual([{ targetId, language: 'en', outcome: 'finished' }]);
  });

  it('ignore ce qui ne se demande pas ici : sous-titre d’appel, bio, événement illisible', () => {
    const { client, seen } = listen();
    client.emit('translationCompleted', { result: { messageId: 'call-caption:k:12' } });
    client.emit('translationCompleted', { result: { messageId: 'user-bio:u:h' } });
    client.emit('translationCompleted', null);
    client.emit('translationError', {});
    expect(seen).toEqual([]);
  });

  it.each([
    ['UNSUPPORTED_LANGUAGE', 'unsupported-pair'],
    ['TRANSLATION_REJECTED', 'rejected'],
  ])('un refus %s dit sa cause', (errorCode, failure) => {
    const { client, seen } = listen();
    client.emit('translationUnsupported', { messageId: 'm1', targetLanguage: 'en', errorCode });
    expect(seen).toEqual([{ targetId: 'm1', language: 'en', outcome: 'failed', failure }]);
  });

  it('suit les étapes d’un vocal par sa pièce jointe', () => {
    const { service, seen } = listen();
    service.emit('transcriptionReady', { messageId: 'm1', attachmentId: 'a1' });
    service.emit('audioTranslationReady', { messageId: 'm1', attachmentId: 'a1', language: 'en' });
    service.emit('audioTranslationError', { attachmentId: 'a1', error: 'détail interne' });
    expect(seen).toEqual([
      { targetId: 'a1', outcome: 'progressed' },
      { targetId: 'a1', language: 'en', outcome: 'finished' },
      { targetId: 'a1', outcome: 'failed', failure: 'unavailable' },
    ]);
  });

  it('n’entend plus rien une fois débranché', () => {
    const { client, service, seen, stop } = listen();
    stop();
    client.emit('translationCompleted', { result: { messageId: 'm1' } });
    service.emit('transcriptionReady', { attachmentId: 'a1' });
    expect(seen).toEqual([]);
    expect(client.eventNames()).toEqual([]);
  });

  it('une panne de suivi ne remonte pas dans le pipeline', async () => {
    const client = new EventEmitter();
    const onError = jest.fn();
    const failure = new Error('base');
    listenToPipeline({ service: new EventEmitter(), client }, () => Promise.reject(failure), onError);
    client.emit('translationCompleted', { result: { messageId: 'm1' } });
    await new Promise(setImmediate);
    expect(onError).toHaveBeenCalledWith(failure);
  });
});
