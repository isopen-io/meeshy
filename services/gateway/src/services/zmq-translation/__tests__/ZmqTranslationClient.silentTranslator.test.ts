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
