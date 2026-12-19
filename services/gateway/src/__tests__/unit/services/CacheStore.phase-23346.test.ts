/**
 * `swapStrict` / `advanceStrict` (#23346) : la phase d'un Bring se départage sur UNE clé, d'un seul geste
 * Redis — et un raté de Redis LÈVE sans laisser de copie mémoire qu'une relecture servirait.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const redisCall = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const redisEval = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const redisGet = jest.fn<(key: string) => Promise<string | null>>();
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({
    call: redisCall, eval: redisEval, get: redisGet, on: jest.fn().mockReturnThis(), connect: jest.fn(async () => undefined), disconnect: jest.fn(),
  })),
);

import { RedisCacheStore } from '../../../services/CacheStore';

describe('swapStrict — poser et lire l’ancienne valeur d’un seul geste', () => {
  it('rend l’ancienne valeur de Redis par SET … GET', async () => {
    redisCall.mockResolvedValueOnce('attente');
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(await store.swapStrict('bring:phase:x', 'stoppe', 120)).toBe('attente');
    expect(redisCall).toHaveBeenCalledWith('SET', 'bring:phase:x', 'stoppe', 'EX', '120', 'GET');
    await store.close();
  });

  it('un raté de Redis LÈVE et ne laisse aucune copie que `getStrict` relirait', async () => {
    redisCall.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    redisGet.mockResolvedValue(null);
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(store.swapStrict('bring:phase:y', 'stoppe', 120)).rejects.toThrow();
    expect(await store.getStrict('bring:phase:y')).toBeNull();
    await store.close();
  });
});

describe('advanceStrict — passer d’une valeur à une autre seulement si elle n’a pas changé', () => {
  it('vrai quand le script a fait le passage, faux sinon', async () => {
    redisEval.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const store = new RedisCacheStore('redis://localhost:6379');

    expect(await store.advanceStrict('bring:phase:z', 'attente', 'sonne', 120)).toBe(true);
    expect(await store.advanceStrict('bring:phase:z', 'attente', 'sonne', 120)).toBe(false);
    expect(redisEval).toHaveBeenCalledWith(expect.any(String), 1, 'bring:phase:z', 'attente', 'sonne', '120');
    await store.close();
  });

  it('un raté de Redis LÈVE', async () => {
    redisEval.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const store = new RedisCacheStore('redis://localhost:6379');

    await expect(store.advanceStrict('bring:phase:w', 'attente', 'sonne', 120)).rejects.toThrow();
    await store.close();
  });
});

describe('sans Redis configuré, la mémoire du processus fait foi', () => {
  it('swap puis passage conditionnel', async () => {
    const store = new RedisCacheStore();
    expect(await store.swapStrict('p', 'attente', 60)).toBeNull();
    expect(await store.advanceStrict('p', 'attente', 'sonne', 60)).toBe(true);
    expect(await store.swapStrict('p', 'stoppe', 60)).toBe('sonne');
    expect(await store.advanceStrict('p', 'attente', 'sonne', 60)).toBe(false);
    await store.close();
  });
  it('#24876 — swapUnlessStrict garde la décision déjà écrite', async () => {
    const store = new RedisCacheStore();
    expect(await store.swapUnlessStrict('q', 'stoppe-tu', ['stoppe', 'stoppe-tu'], 60)).toBeNull();
    expect(await store.swapUnlessStrict('q', 'stoppe', ['stoppe', 'stoppe-tu'], 60)).toBe('stoppe-tu');
    expect(await store.swapStrict('q', 'x', 60)).toBe('stoppe-tu');
    await store.close();
  });
});
