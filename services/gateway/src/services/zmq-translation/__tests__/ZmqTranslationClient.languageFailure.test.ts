/**
 * #26284 — la passerelle ne perd plus une langue que le translator a ratée.
 *
 * Production, 2026-12-23 : 32 tâches abandonnées après cinq envois. Le translator
 * en tenait encore la plupart (il ignorait les renvois « déjà en vol » sans le
 * dire) et rendait leurs langues plus tard ; neuf langues, ratées, ne sont jamais
 * parties, et rien ne l'a signalé.
 *
 * Les trames ci-dessous sont celles du translator (`TranslationHandler`), jouées
 * à travers `ZmqMessageHandler`, jamais un événement fabriqué en aval.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import { ZmqTranslationClient } from '../ZmqTranslationClient';
import { keepTranslatorAlive } from './helpers/keepTranslatorAlive';
import type { ZmqMessageHandler } from '../ZmqMessageHandler';

const MINUTE = 60_000;
const MSG_ID = 'msg-1';

type Sent = { taskId: string; targetLanguages: string[]; acceptsErrorCodes: string[] };

function build() {
  const sent: Sent[] = [];
  const client = new ZmqTranslationClient();
  keepTranslatorAlive(client);
  const connectionManager = { send: jest.fn(async (message: Sent) => { sent.push(message); }) };
  Object.assign(client as object, { connectionManager });
  Object.assign((client as unknown as { requestSender: object }).requestSender, { connectionManager });
  const failures: Array<{ taskId?: string }> = [];
  const refusals: Array<{ targetLanguage?: string }> = [];
  client.on('translationError', (e) => failures.push(e));
  client.on('translationUnsupported', (e) => refusals.push(e));
  return { client, sent, failures, refusals };
}

const wire = (client: ZmqTranslationClient, frame: Record<string, unknown>) =>
  (client as unknown as { messageHandler: ZmqMessageHandler }).messageHandler.handleMessage(
    Buffer.from(JSON.stringify(frame), 'utf-8')
  );

const send = (client: ZmqTranslationClient, targetLanguages: string[]) =>
  client.sendTranslationRequest({
    messageId: MSG_ID, text: 'Bonjour', sourceLanguage: 'fr', targetLanguages, conversationId: 'conv-1', modelType: 'medium',
  });

const errorFrame = (taskId: string, errorCode: string, targetLanguage?: string) => ({
  type: 'translation_error', taskId, messageId: MSG_ID, error: 'x', errorCode, conversationId: 'conv-1',
  ...(targetLanguage ? { targetLanguage } : {}),
});

const completedFrame = (taskId: string, targetLanguage: string) => ({
  type: 'translation_completed', taskId, targetLanguage,
  result: {
    messageId: MSG_ID, translatedText: 'Hello', sourceLanguage: 'fr', targetLanguage,
    confidenceScore: 0.95, processingTime: 0.1, modelType: 'medium',
  },
});

const pending = (client: ZmqTranslationClient): number =>
  (client as unknown as { requestSender: { getPendingRequestsCount(): number } }).requestSender.getPendingRequestsCount();

const tracked = (client: ZmqTranslationClient): number =>
  (client as unknown as { taskProgress: { size: number } }).taskProgress.size;

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('Une langue ratée par le translator', () => {
  it('annonce au translator les codes que la passerelle sait lire', async () => {
    const { client, sent } = build();
    await send(client, ['en']);
    expect(sent[0].acceptsErrorCodes).toEqual([
      'UNSUPPORTED_LANGUAGE', 'TRANSLATION_REJECTED', 'TRANSLATION_FAILED', 'TRANSLATION_IN_PROGRESS',
    ]);
  });

  it('est redemandée seule, sous le même taskId, sans annoncer d\'échec', async () => {
    const { client, sent, failures } = build();
    const taskId = await send(client, ['en', 'es']);
    await wire(client, completedFrame(taskId, 'en'));
    await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));

    await jest.advanceTimersByTimeAsync(31_000);

    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ taskId, targetLanguages: ['es'] });
    expect(failures).toHaveLength(0);

    await wire(client, completedFrame(taskId, 'es'));
    expect(pending(client)).toBe(0);
    expect(tracked(client)).toBe(0);
  });

  it('est relancée un nombre BORNÉ de fois, puis annoncée une seule fois', async () => {
    const { client, sent, failures } = build();
    const taskId = await send(client, ['es']);
    for (let minute = 0; minute < 60; minute++) {
      if (pending(client) > 0) await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));
      await jest.advanceTimersByTimeAsync(31_000);
    }

    expect(sent).toHaveLength(3);
    expect(failures).toEqual([expect.objectContaining({ taskId, targetLanguage: 'es' })]);
    expect(pending(client)).toBe(0);
    expect(tracked(client)).toBe(0);
  });

  it('épuisée, laisse attendues les autres langues de sa tâche', async () => {
    const { client, sent } = build();
    const taskId = await send(client, ['en', 'es']);
    for (let i = 0; i < 3; i++) await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));

    await jest.advanceTimersByTimeAsync(31_000);

    expect(sent[sent.length - 1].targetLanguages).toEqual(['en']);
  });

  it("n'ouvre pas le disjoncteur : une salve de ratés ne coupe pas les autres messages", async () => {
    const { client } = build();
    const taskId = await send(client, ['es']);
    for (let i = 0; i < 20; i++) await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));
    await expect(send(client, ['en'])).resolves.toEqual(expect.any(String));
  });

  it('refusée pour sa qualité, se solde sans relance ni échec : le lecteur garde l\'original', async () => {
    const { client, sent, failures, refusals } = build();
    const taskId = await send(client, ['es']);
    await wire(client, errorFrame(taskId, 'TRANSLATION_REJECTED', 'es'));
    await jest.advanceTimersByTimeAsync(10 * MINUTE);

    expect(sent).toHaveLength(1);
    expect(failures).toHaveLength(0);
    expect(refusals).toEqual([expect.objectContaining({ targetLanguage: 'es' })]);
    expect(client.getStats().translation_rejected).toBe(1);
  });
});

describe('Une tâche que le translator tient encore', () => {
  it("n'est pas abandonnée au bout de cinq envois tant qu'il répond « en cours »", async () => {
    const { client, sent, failures } = build();
    const taskId = await send(client, ['es']);
    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(30_000);
      await wire(client, errorFrame(taskId, 'TRANSLATION_IN_PROGRESS'));
    }

    expect(sent.length).toBeGreaterThan(5);
    expect(failures).toHaveLength(0);
    expect(pending(client)).toBe(1);

    await wire(client, completedFrame(taskId, 'es'));
    expect(pending(client)).toBe(0);
    expect(tracked(client)).toBe(0);
  });

  it('est abandonnée malgré tout au-delà du plafond, et annoncée une fois', async () => {
    const { client, failures } = build();
    const taskId = await send(client, ['es']);
    for (let i = 0; i < 180; i++) {
      await jest.advanceTimersByTimeAsync(30_000);
      if (pending(client) > 0) await wire(client, errorFrame(taskId, 'TRANSLATION_IN_PROGRESS'));
    }

    expect(failures).toHaveLength(1);
    expect(pending(client)).toBe(0);
    expect(tracked(client)).toBe(0);
  });
});

describe('Un translator plus ancien, qui se tait', () => {
  it('garde le sort d\'avant : cinq envois, puis un échec annoncé', async () => {
    const { client, sent, failures } = build();
    await send(client, ['es']);
    await jest.advanceTimersByTimeAsync(10 * MINUTE);

    expect(sent).toHaveLength(5);
    expect(failures).toHaveLength(1);
  });
});

describe('Un échec reçu pour une tâche qui n\'est plus attendue', () => {
  it('après l\'abandon par délai : compté, jamais annoncé une seconde fois', async () => {
    const { client, failures } = build();
    const taskId = await send(client, ['es']);
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(failures).toHaveLength(1);
    const errorsBefore = client.getStats().errors_received;

    await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));

    expect(failures).toHaveLength(1);
    expect(client.getStats().errors_received).toBe(errorsBefore + 1);
    expect(tracked(client)).toBe(0);
  });

  it('une fois la tâche rendue, ou tenue par une autre passerelle : aucune annonce', async () => {
    const { client, failures } = build();
    const taskId = await send(client, ['es']);
    await wire(client, completedFrame(taskId, 'es'));

    await wire(client, errorFrame(taskId, 'TRANSLATION_FAILED', 'es'));
    await wire(client, errorFrame('tache-d-une-autre-passerelle', 'TRANSLATION_FAILED', 'es'));

    expect(failures).toHaveLength(0);
  });
});

describe('Un résultat arrivé après l\'abandon', () => {
  it('est quand même relayé : l\'abandon ne jette pas une traduction', async () => {
    const { client, failures } = build();
    const received: unknown[] = [];
    client.on('translationCompleted', (e) => received.push(e));
    const taskId = await send(client, ['es']);
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(failures).toHaveLength(1);

    await wire(client, completedFrame(taskId, 'es'));

    expect(received).toHaveLength(1);
  });
});
