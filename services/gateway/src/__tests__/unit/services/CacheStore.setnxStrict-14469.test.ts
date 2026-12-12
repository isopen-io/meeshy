/**
 * `setnxStrict` (#14469) : un `SET NX` que REDIS seul arbitre. Là où `setnx` se replie sur la mémoire du
 * processus et rend « pris » sans rien savoir de ce que Redis porte, `setnxStrict` LÈVE — deux passerelles ne
 * peuvent donc jamais croire, chacune de son côté, avoir gagné la même clé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const redisSet = jest.fn<(...args: unknown[]) => Promise<string | null>>();
const redisGet = jest.fn<(key: string) => Promise<string | null>>();
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({ set: redisSet, get: redisGet, on: jest.fn().mockReturnThis(), connect: jest.fn(async () => undefined), disconnect: jest.fn() })),
);

import { RedisCacheStore } from '../../../services/CacheStore';

describe('setnxStrict — Redis seul arbitre', () => {
  it('Redis prend la clé : vrai ; Redis la tient déjà : faux', async () => {
    redisSet.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(await store.setnxStrict('k', 'a', 60)).toBe(true);
    expect(await store.setnxStrict('k', 'b', 60)).toBe(false);
    expect(redisSet).toHaveBeenCalledWith('k', 'a', 'EX', 60, 'NX');
    await store.close();
  });

  it('un raté de Redis LÈVE, et ne laisse aucun verrou mémoire que `getStrict` relirait ensuite', async () => {
    redisSet.mockReset();
    redisSet.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    redisGet.mockResolvedValue(null);
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(store.setnxStrict('phase', 'ringing', 60)).rejects.toThrow();
    expect(await store.getStrict('phase')).toBeNull();
    await store.close();
  });
});
