/**
 * Disjoncteur Redis OUVERT (#21502) : son repli rend `null` sans rien demander à Redis. Le store doit alors servir
 * la mémoire du processus, comme pendant les trois premiers échecs, au lieu de perdre ses écritures et ses verrous.
 * Et le retour de Redis (`ready`) réarme le disjoncteur sans attendre les 20 s de `resetTimeoutMs`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

type Handler = (...args: unknown[]) => void;
const handlers = new Map<string, Handler[]>();
const refused = () => Promise.reject(new Error('ECONNREFUSED'));
const redisGet = jest.fn<(key: string) => Promise<string | null>>();
const redisSet = jest.fn<(...args: unknown[]) => Promise<string | null>>();
const redisDel = jest.fn<(key: string) => Promise<number>>();
const redisSetnx = jest.fn<(key: string, value: string) => Promise<number>>();
const redisExpire = jest.fn<(key: string, seconds: number) => Promise<number>>();

jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => {
    const client = {
      get: redisGet,
      set: redisSet,
      del: redisDel,
      setnx: redisSetnx,
      expire: redisExpire,
      on: (event: string, handler: Handler) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        return client;
      },
      connect: jest.fn(async () => undefined),
      disconnect: jest.fn(),
      status: 'reconnecting',
      commandQueue: { length: 0 },
    };
    return client;
  }),
);

import { RedisCacheStore } from '../../../services/CacheStore';

const redisCalls = () =>
  redisGet.mock.calls.length + redisSet.mock.calls.length + redisDel.mock.calls.length +
  redisSetnx.mock.calls.length + redisExpire.mock.calls.length;

async function openStore(): Promise<RedisCacheStore> {
  [redisGet, redisSet, redisDel, redisSetnx, redisExpire].forEach((fn) => {
    fn.mockReset();
    fn.mockImplementation(refused as never);
  });
  handlers.clear();
  const store = new RedisCacheStore('redis://localhost:6379');
  await store.set('k0', 'v0', 600);
  await store.get('absent-1');
  await store.get('absent-2');
  return store;
}

describe('disjoncteur Redis ouvert : la mémoire du processus sert', () => {
  it('get, set, del, expire et setnx servent la mémoire sans demander à Redis', async () => {
    const store = await openStore();
    expect(store.isAvailable()).toBe(false);
    const before = redisCalls();

    const lu = await store.get('k0');
    await store.set('k1', 'v1', 600);
    const ecrit = await store.get('k1');
    await store.del('k1');
    const efface = await store.get('k1');
    const prolonge = await store.expire('k0', 900);
    const premier = await store.setnx('verrou', 'a', 30);
    const second = await store.setnx('verrou', 'b', 30);

    expect({ lu, ecrit, efface, prolonge, premier, second }).toEqual({
      lu: 'v0', ecrit: 'v1', efface: null, prolonge: true, premier: true, second: false,
    });
    expect(redisCalls()).toBe(before);
    await store.close();
  });

  it('getStrict lève toujours quand le disjoncteur est ouvert, même si la mémoire a la clé', async () => {
    const store = await openStore();
    await expect(store.getStrict('k0')).rejects.toThrow();
    await store.close();
  });

  it('le retour de Redis (ready) réarme le disjoncteur : la lecture suivante va à Redis sans attendre', async () => {
    const store = await openStore();
    redisGet.mockImplementation(async () => 'de-redis');

    (handlers.get('ready') ?? []).forEach((handler) => handler());

    expect(store.isAvailable()).toBe(true);
    expect(await store.get('k9')).toBe('de-redis');
    await store.close();
  });

  it('le verrou pris en mémoire disjoncteur ouvert reste pris au retour de Redis', async () => {
    const store = await openStore();
    expect(await store.setnx('verrou', 'a', 30)).toBe(true);
    redisSet.mockImplementation(async () => 'OK');

    (handlers.get('ready') ?? []).forEach((handler) => handler());

    expect(await store.setnx('verrou', 'b', 30)).toBe(false);
    await store.close();
  });
});

