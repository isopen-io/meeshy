/**
 * Une coupure de talkie qui ne s'écrit pas dans Redis le DIT (#18033) : sur le VRAI `CacheStore`, une écriture
 * partagée qui échoue (Redis injoignable, disjoncteur ouvert) fait rejeter la coupure — l'appelant le journalise —
 * au lieu de se replier en silence sur la mémoire d'une seule instance. La copie locale reste, pour que cette
 * instance voie la coupure et que le retour de Redis la recopie (#21670).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const redisSet = jest.fn<(...args: unknown[]) => Promise<string | null>>();
const redisGet = jest.fn<(key: string) => Promise<string | null>>();
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({ get: redisGet, set: redisSet, on: jest.fn().mockReturnThis(), connect: jest.fn(async () => undefined), disconnect: jest.fn() })),
);

import { RedisCacheStore } from '../../../../services/CacheStore';
import { cutTalkiesOnBlock, cutTalkiesOnEndToEnd, readTalkieCut } from '../../../../services/talkie/talkieCut';

const AT = Date.parse('2026-12-05T11:00:00Z');
const depsOn = (store: RedisCacheStore) => ({ cache: store, relay: null, now: () => AT });

describe('la coupure du talkie sur le vrai CacheStore (#18033)', () => {
  beforeEach(() => {
    redisSet.mockReset();
    redisGet.mockReset();
  });

  it('Redis injoignable : la coupure d’un blocage REJETTE, et cette instance la voit quand même', async () => {
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'));
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    const verdict = await cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'talkie' }).then(() => 'écrite', () => 'rejetée');
    const vue = await readTalkieCut(store, 'b', 'a');

    expect(verdict).toBe('rejetée');
    expect(vue).toBe(AT);
    await store.close();
  });

  it('disjoncteur ouvert : la coupure du bout en bout rejette sans même demander à Redis', async () => {
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');
    for (let i = 0; i < 3; i += 1) await store.setStrict(`warm:${i}`, '1', 5).catch(() => undefined);
    const appelsAvant = redisSet.mock.calls.length;

    const verdict = await cutTalkiesOnEndToEnd(depsOn(store), { userIds: ['a', 'b'] }).then(() => 'écrite', () => 'rejetée');

    expect(verdict).toBe('rejetée');
    expect(redisSet.mock.calls.length).toBe(appelsAvant);
    await store.close();
  });

  it('Redis répond : la coupure s’écrit dans Redis avec sa durée de vie et ne rejette pas', async () => {
    redisSet.mockResolvedValue('OK');
    const store = new RedisCacheStore('redis://localhost:6379');

    await cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'user' });

    expect(redisSet.mock.calls.map((call) => [call[0], call[1], call[2]])).toEqual([
      ['talkie:cut:b:a', String(AT), 'EX'],
      ['talkie:cut:a:b', String(AT), 'EX'],
    ]);
    await store.close();
  });

  it('sans Redis configuré : la mémoire fait foi, la coupure ne rejette pas', async () => {
    const previous = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    const store = new RedisCacheStore();

    await cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'talkie' });

    expect(await readTalkieCut(store, 'b', 'a')).toBe(AT);
    if (previous !== undefined) process.env.REDIS_URL = previous;
    await store.close();
  });
});
