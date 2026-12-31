/**
 * `delStrict` (#14470) : l'effacement d'une clé que les AUTRES passerelles doivent voir disparaître (l'état
 * d'un Bring) ne se replie jamais en silence sur la mémoire d'une instance. Là où `del` avale l'échec de
 * Redis et efface la copie locale, `delStrict` LÈVE — et ne touche à la copie mémoire qu'après un effacement
 * prouvé dans Redis.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const redisSet = jest.fn<(...args: unknown[]) => Promise<string | null>>();
const redisGet = jest.fn<(key: string) => Promise<string | null>>();
const redisDel = jest.fn<(key: string) => Promise<number>>();
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({ set: redisSet, get: redisGet, del: redisDel, on: jest.fn().mockReturnThis(), connect: jest.fn(async () => undefined), disconnect: jest.fn() })),
);

import { RedisCacheStore } from '../../../services/CacheStore';

describe('delStrict — Redis seul efface', () => {
  beforeEach(() => {
    redisSet.mockReset();
    redisGet.mockReset();
    redisDel.mockReset();
  });

  it('Redis répond : la clé part de Redis et la copie mémoire gardée est effacée', async () => {
    redisSet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');
    // `setStrict` rejeté garde la copie mémoire (#21670) : c'est elle que l'effacement prouvé doit retirer.
    await expect(store.setStrict('bring:etat', 'a', 60)).rejects.toThrow();
    redisDel.mockResolvedValue(1);
    redisGet.mockResolvedValue(null);

    await store.delStrict('bring:etat');

    expect(redisDel).toHaveBeenCalledWith('bring:etat');
    // `get` (et non `getStrict`, qui ignore une copie mémoire non-verrou) prouve que la copie mémoire
    // gardée par le `setStrict` rejeté a bien été effacée après le succès dans Redis.
    expect(await store.get('bring:etat')).toBeNull();
    expect(await store.getStrict('bring:etat')).toBeNull();
    await store.close();
  });

  it('Redis en échec : lève, et la copie mémoire est conservée', async () => {
    redisSet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');
    await expect(store.setStrict('bring:etat', 'a', 60)).rejects.toThrow();
    redisDel.mockRejectedValue(new Error('ETIMEDOUT'));
    redisGet.mockResolvedValue(null);

    await expect(store.delStrict('bring:etat')).rejects.toThrow();

    // Redis dit « absent » : seule la copie mémoire conservée peut encore servir la valeur.
    expect(await store.get('bring:etat')).toBe('a');
    await store.close();
  });

  it('sans Redis configuré : la mémoire fait foi, la clé est effacée', async () => {
    const previous = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    const store = new RedisCacheStore();

    await store.setStrict('bring:etat', 'a', 60);
    await store.delStrict('bring:etat');

    expect(await store.getStrict('bring:etat')).toBeNull();
    if (previous !== undefined) process.env.REDIS_URL = previous;
    await store.close();
  });
});
