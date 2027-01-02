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

  it('lecture partagée en panne (requireShared) : la lecture LÈVE au lieu de servir la copie locale', async () => {
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'));
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');
    // L’écriture rejetée garde la copie mémoire (#21670) : sans `requireShared`, cette instance la verrait.
    await expect(cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'talkie' })).rejects.toThrow();

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).rejects.toThrow();
    await store.close();
  });

  it('requireShared sans copie locale : redisGet en échec ⇒ la lecture LÈVE, jamais null', async () => {
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).rejects.toThrow();
    await store.close();
  });

  it('requireShared et Redis répond : la coupure partagée est lue', async () => {
    redisGet.mockResolvedValue(String(AT));
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(await readTalkieCut(store, 'b', 'a', { requireShared: true })).toBe(AT);
    await store.close();
  });

  it('sans requireShared, une lecture en panne retombe sur la mémoire comme avant', async () => {
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(await readTalkieCut(store, 'b', 'a')).toBeNull();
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

describe('#14491 — la coupure se lit sans repli mémoire, même disjoncteur fermé', () => {
  beforeEach(() => {
    redisSet.mockReset();
    redisGet.mockReset();
  });

  it('disjoncteur fermé et un échec Redis : requireShared LÈVE au lieu de se replier en mémoire', async () => {
    redisGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(store.isAvailable()).toBe(true);
    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).rejects.toThrow();
    expect(redisGet.mock.calls).toHaveLength(1);
    // Un seul échec ne suffit pas à ouvrir le disjoncteur : la garde isAvailable() seule ne peut pas expliquer le rejet.
    expect(store.isAvailable()).toBe(true);
    await store.close();
  });

  it('le même échec sans requireShared rend null : le repli mémoire non strict est inchangé', async () => {
    redisGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: false })).resolves.toBeNull();
    await store.close();
  });

  it('sans requireShared, un échec Redis voit encore la copie mémoire d’une écriture strict échouée', async () => {
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'talkie' })).rejects.toThrow();
    redisGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: false })).resolves.toBe(AT);
    await store.close();
  });

  it('Redis répond : l’instant est rendu, sous la clé en minuscules', async () => {
    redisGet.mockResolvedValueOnce(String(AT));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(readTalkieCut(store, 'B', 'A', { requireShared: true })).resolves.toBe(AT);
    expect(redisGet).toHaveBeenCalledWith('talkie:cut:b:a');
    await store.close();
  });

  it('Redis répond une valeur non numérique : null, sans lever', async () => {
    redisGet.mockResolvedValueOnce('pas-un-instant');
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).resolves.toBeNull();
    await store.close();
  });

  it('Redis répond absent : null, sans lever', async () => {
    redisGet.mockResolvedValueOnce(null);
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).resolves.toBeNull();
    await store.close();
  });

  it('Redis répond absent mais la copie mémoire d’une écriture strict échouée reste visible en requireShared', async () => {
    redisSet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(cutTalkiesOnBlock(depsOn(store), { blockerId: 'a', blockedId: 'b', scope: 'talkie' })).rejects.toThrow();
    redisGet.mockResolvedValueOnce(null);

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).resolves.toBe(AT);
    await store.close();
  });

  it('trois échecs ouvrent le disjoncteur : chaque lecture lève, puis la suivante ne demande plus à Redis', async () => {
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');

    for (let i = 0; i < 3; i += 1) {
      await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).rejects.toThrow();
    }
    expect(store.isAvailable()).toBe(false);
    expect(redisGet.mock.calls).toHaveLength(3);

    await expect(readTalkieCut(store, 'b', 'a', { requireShared: true })).rejects.toThrow();
    expect(redisGet.mock.calls).toHaveLength(3);
    await store.close();
  });
});
