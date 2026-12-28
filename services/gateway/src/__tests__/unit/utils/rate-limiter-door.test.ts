/**
 * @jest-environment node
 *
 * Une porte (connexion, code, envoi) garde son plafond quand le magasin partagé tombe : le processus compte à sa place.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { RateLimiter } from '../../../utils/rate-limiter';

const brokenRedis = () => ({
  pipeline: jest.fn(() => ({ incr: () => undefined, pttl: () => undefined, exec: async () => { throw new Error('Connection is closed.'); } })),
  exists: async () => { throw new Error('Connection is closed.'); },
});

const doorBehind = (redis: ReturnType<typeof brokenRedis>, max: number) => {
  const limiter = new RateLimiter({ max, windowMs: 60_000, keyPrefix: 'porte' }, redis as never);
  const middleware = limiter.middleware();
  const request = { ip: '6.6.6.6' } as never;
  const attempt = async () => {
    let status = 200;
    const reply = { header: () => reply, status: (code: number) => { status = code; return reply; }, send: () => reply };
    await middleware(request, reply as never);
    return status;
  };
  return { attempt, giveBack: () => limiter.refund(limiter.keyFor(request)) };
};

describe('RateLimiter.middleware quand le magasin partagé tombe', () => {
  it('tient le plafond, et rend un essai remboursé', async () => {
    const door = doorBehind(brokenRedis(), 2);

    expect([await door.attempt(), await door.attempt()]).toEqual([200, 200]);
    await door.giveBack();
    expect(await door.attempt()).toBe(200);
    expect(await door.attempt()).toBe(429);
  });

  it('n’interroge pas à chaque requête un magasin qui vient de tomber', async () => {
    const redis = brokenRedis();
    const door = doorBehind(redis, 10);
    for (let i = 0; i < 4; i += 1) await door.attempt();

    expect(redis.pipeline).toHaveBeenCalledTimes(1);
  });
});
