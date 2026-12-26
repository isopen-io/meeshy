/**
 * Le traducteur ne parle jamais de lui-même au repos : il répond aux pings
 * (`zmq_server_core.py`). La sonde rendait pourtant « sain » dès que le ping
 * entrait dans la file locale, traducteur mort compris (#26467).
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { translatorNetwork } from './helpers/translatorNetwork';

jest.mock('zeromq', () => jest.requireActual<typeof import('./helpers/translatorNetwork')>('./helpers/translatorNetwork').zeromqDouble);

import { ZmqTranslationClient } from '../ZmqTranslationClient';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const waitFor = (ms: number) => jest.advanceTimersByTimeAsync(ms);

const askFor = (client: ZmqTranslationClient, messageId: string) =>
  client.sendTranslationRequest({
    messageId,
    text: 'Bonjour',
    sourceLanguage: 'fr',
    targetLanguages: ['en', 'es'],
    conversationId: 'conversation',
  });

const copiesOf = (messages: readonly Readonly<Record<string, unknown>>[], messageId: string) =>
  messages.filter((message) => message.messageId === messageId);

const connect = async () => {
  const client = new ZmqTranslationClient('127.0.0.1', 5555, 5558);
  await client.initialize();
  return client;
};

describe('La santé du traducteur', () => {
  let client: ZmqTranslationClient;

  beforeEach(async () => {
    jest.useFakeTimers();
    translatorNetwork.reset();
    client = await connect();
  });

  afterEach(async () => {
    await client.close();
    jest.useRealTimers();
  });

  it('est bonne dès la connexion, avant toute réponse', async () => {
    translatorNetwork.die();

    await expect(client.healthCheck()).resolves.toBe(true);
    expect(client.isAcceptingRequests()).toBe(true);
  });

  it('reste bonne quand le traducteur est simplement au repos', async () => {
    await waitFor(10 * MINUTE);

    await expect(client.healthCheck()).resolves.toBe(true);
    expect(client.isAcceptingRequests()).toBe(true);
  });

  it('devient mauvaise une minute après son dernier signe de vie', async () => {
    await waitFor(5 * MINUTE);
    translatorNetwork.die();

    await waitFor(61 * SECOND);

    await expect(client.healthCheck()).resolves.toBe(false);
    expect(client.isAcceptingRequests()).toBe(false);
  });

  it('redevient bonne dès qu il répond', async () => {
    translatorNetwork.die();
    await waitFor(5 * MINUTE);

    translatorNetwork.comeBack();
    await waitFor(15 * SECOND);

    await expect(client.healthCheck()).resolves.toBe(true);
    expect(client.isAcceptingRequests()).toBe(true);
  });

  it('ne se croit pas rétablie parce que la socket de retour a été recréée', async () => {
    translatorNetwork.die();
    await waitFor(3 * MINUTE);

    await expect(client.healthCheck()).resolves.toBe(false);
  });

  it('ne garde qu un ping en attente, quelle que soit la durée de la panne', async () => {
    translatorNetwork.die();
    await waitFor(60 * MINUTE);

    expect(translatorNetwork.waiting.filter(({ type }) => type === 'ping')).toHaveLength(1);
  });

  it('ne demande plus rien une fois le client fermé', async () => {
    await client.close();
    const before = translatorNetwork.read.length;

    await waitFor(5 * MINUTE);

    expect(translatorNetwork.read).toHaveLength(before);
  });
});

/**
 * La socket garde déjà ce que le traducteur n'a pas lu. Chaque renvoi pendant
 * une panne prenait la place d'une autre demande dans une file bornée à 1 000 :
 * au retour, 750 copies sur 1 000 et les messages suivants refusés (#26467).
 */
describe('Une demande pendant une panne', () => {
  let client: ZmqTranslationClient;
  let failures: string[];

  beforeEach(async () => {
    jest.useFakeTimers();
    translatorNetwork.reset();
    client = await connect();
    failures = [];
    client.on('translationError', ({ messageId }: { messageId: string }) => failures.push(messageId));
  });

  afterEach(async () => {
    await client.close();
    jest.useRealTimers();
  });

  it('n attend qu en un seul exemplaire quand le traducteur est déjà déclaré muet', async () => {
    translatorNetwork.die();
    await waitFor(2 * MINUTE);

    await askFor(client, 'pendant-la-panne');
    await waitFor(2 * MINUTE);

    expect(copiesOf(translatorNetwork.waiting, 'pendant-la-panne')).toHaveLength(1);
  });

  it('est annoncée en échec au même moment qu avant', async () => {
    translatorNetwork.die();
    await waitFor(2 * MINUTE);
    await askFor(client, 'pendant-la-panne');

    await waitFor(149 * SECOND);
    expect(failures).toEqual([]);

    await waitFor(1 * SECOND);
    expect(failures).toEqual(['pendant-la-panne']);
    expect(client.getPendingRequestsCount()).toBe(0);
  });

  it('retrouve ses langues encore attendues quand le traducteur revient', async () => {
    translatorNetwork.die();
    await waitFor(2 * MINUTE);
    const taskId = await askFor(client, 'pendant-la-panne');
    await waitFor(65 * SECOND);

    translatorNetwork.comeBack();
    translatorNetwork.publish({ type: 'translation_completed', taskId, targetLanguage: 'en', result: { messageId: 'pendant-la-panne', targetLanguage: 'en', translatedText: 'Hello', sourceLanguage: 'fr' } });
    await waitFor(30 * SECOND);

    const [first, retry] = copiesOf(translatorNetwork.translations, 'pendant-la-panne');
    expect(first.targetLanguages).toEqual(['en', 'es']);
    expect(retry).toMatchObject({ taskId, targetLanguages: ['es'] });
  });

  it('avalée par un traducteur qui meurt aussitôt, laisse une copie pour son retour', async () => {
    await waitFor(5 * MINUTE);
    await askFor(client, 'avalee');
    translatorNetwork.die();
    await waitFor(10 * MINUTE);

    const waiting = copiesOf(translatorNetwork.waiting, 'avalee');
    expect(waiting.length).toBeGreaterThanOrEqual(1);
    expect(waiting.length).toBeLessThanOrEqual(2);
  });

  it('reste renvoyée quatre fois à un traducteur qui répond aux pings sans la rendre', async () => {
    await askFor(client, 'perdue');
    await waitFor(3 * MINUTE);

    expect(copiesOf(translatorNetwork.translations, 'perdue')).toHaveLength(5);
    expect(failures).toEqual(['perdue']);
  });
});
