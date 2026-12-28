/**
 * @jest-environment node
 *
 * Le limiteur global compte dans Redis. S'il se tait ou répond une erreur, chaque processus compte chez lui : l'API
 * répond, et le plafond tient.
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { sharedThenLocalStore } from '../../../middleware/shared-then-local-store';

type Reply = (error: Error | null, result?: unknown) => void;
const redisWhose = (answer: (callback: Reply) => void) => ({
  defineCommand: () => undefined,
  rateLimit: (...args: unknown[]) => answer(args[args.length - 1] as Reply),
});

let app: FastifyInstance;
const mount = async (redis: unknown) => {
  app = Fastify({ logger: false });
  await app.register(rateLimit, { global: true, max: 5, timeWindow: 60_000, store: sharedThenLocalStore(redis as never) });
  app.get('/', async () => 'ok');
  await app.ready();
  return app;
};
const sixRequests = async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 6; i += 1) statuses.push((await app.inject('/')).statusCode);
  return statuses;
};
afterEach(async () => { await app.close(); });

describe('le magasin partagé puis local du limiteur global', () => {
  it('un Redis muet ne suspend personne, et le plafond tient', async () => {
    await mount(redisWhose(() => undefined));
    const startedAt = Date.now();

    expect(await sixRequests()).toEqual([200, 200, 200, 200, 200, 429]);
    expect(Date.now() - startedAt).toBeLessThan(1_500);
  });

  it('un Redis en erreur ne rend jamais 500, et le plafond tient', async () => {
    await mount(redisWhose((callback) => callback(new Error('READONLY'))));

    expect(await sixRequests()).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('un Redis qui répond décide seul', async () => {
    await mount(redisWhose((callback) => callback(null, [6, 60_000, false])));

    expect((await app.inject('/')).statusCode).toBe(429);
  });
});
