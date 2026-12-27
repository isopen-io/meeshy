/**
 * #26467 — un résultat répété ne se traite pas deux fois, et le savoir ne coûte pas
 * plus cher quand la table grossit : elle était relue en entier à chaque traduction.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';

const zmq = new EventEmitter();
jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn(async () => zmq) } }));

import { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';
import { entriesReadDuring } from '../../helpers/mapReads';
import { messageFound } from '../../helpers/messageTranslationWrites';

const HOUR = 3_600_000;
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('un résultat de traduction reçu', () => {
  let now = 1_800_000_000_000;
  let announced = 0;
  const arrive = async (taskId: string) => {
    zmq.emit('translationCompleted', {
      taskId, targetLanguage: 'en',
      result: { messageId: 'msg', sourceLanguage: 'fr', targetLanguage: 'en', translatedText: 'Hello', confidenceScore: 0.9, processingTime: 0.1, modelType: 'basic' },
    });
    await settled();
  };

  beforeEach(async () => {
    zmq.removeAllListeners();
    now = 1_800_000_000_000;
    announced = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const prisma = { message: { findUnique: async () => ({ deletedAt: null }) }, $runCommandRaw: async () => messageFound() };
    const service = new MessageTranslationService(prisma as never);
    await service.initialize();
    service.on('translationReady', () => { announced += 1; });
  });

  afterEach(() => jest.restoreAllMocks());

  it('ne se traite qu une fois dans l heure', async () => {
    await arrive('task');
    now += HOUR - 1;
    await arrive('task');

    expect(announced).toBe(1);
  });

  it('se traite de nouveau une heure après', async () => {
    await arrive('task');
    now += HOUR;
    await arrive('task');

    expect(announced).toBe(2);
  });

  it('ne fait pas relire les résultats déjà reçus', async () => {
    for (let i = 0; i < 1_000; i += 1) await arrive(`task-${i}`);

    const read = await entriesReadDuring(() => arrive('one more'));

    expect(announced).toBe(1_001);
    expect(read).toBeLessThanOrEqual(1);
  });

  it('oublie en une fois ceux de plus d une heure, et garde les autres', async () => {
    for (let i = 0; i < 600; i += 1) await arrive(`old-${i}`);
    now += HOUR / 2;
    await arrive('recent');
    now += HOUR / 2;

    const read = await entriesReadDuring(() => arrive('one more'));
    await arrive('recent');
    await arrive('old-0');

    expect(read).toBe(601);
    expect(announced).toBe(603);
  });
});
