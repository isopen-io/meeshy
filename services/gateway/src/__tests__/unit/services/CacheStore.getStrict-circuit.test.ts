/**
 * `getStrict` sous le VRAI disjoncteur Redis (#21064) : une fois ouvert, son repli rend `null` sans rien
 * demander à Redis ; `getStrict` doit alors lever, jamais répondre « absent ».
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const redisGet = jest.fn<(key: string) => Promise<string | null>>();
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({ get: redisGet, on: jest.fn().mockReturnThis(), connect: jest.fn(async () => undefined), disconnect: jest.fn() })),
);

import { RedisCacheStore } from '../../../services/CacheStore';
import { batteryLockHeld } from '../../../services/battery/batteryStore';

describe('getStrict sous le vrai disjoncteur', () => {
  it('disjoncteur ouvert après trois échecs : chaque lecture suivante lève, et le verrou se lit « pris »', async () => {
    redisGet.mockRejectedValue(new Error('ECONNREFUSED'));
    const store = new RedisCacheStore('redis://localhost:6379');
    const lectures: string[] = [];
    for (let i = 0; i < 5; i += 1) lectures.push(await store.getStrict('battery:lock:x').then(() => 'rendu', () => 'levé'));
    const appelsRedis = redisGet.mock.calls.length;
    const held: boolean[] = [];
    for (let i = 0; i < 3; i += 1) held.push(await batteryLockHeld(store as never, 'x'));

    expect(lectures).toEqual(['levé', 'levé', 'levé', 'levé', 'levé']);
    expect(appelsRedis).toBe(3);
    expect(held).toEqual([true, true, true]);
    await store.close();
  });
});
