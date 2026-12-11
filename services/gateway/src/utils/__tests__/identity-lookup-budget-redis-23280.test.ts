/**
 * #23280 — le budget d'identifiants distincts vit dans REDIS, et son script
 * Lua tient ce que le magasin mémoire tient : un ensemble par compte, la
 * fenêtre posée au premier identifiant, un lot qui déborde refusé en entier et
 * sans rien consommer. Un double ne peut pas prouver un script Lua : la suite
 * exige un `redis-server` réel (`describeWithRedisServer`, #21126).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import { redisDistinctStore } from '../identity-lookup-budget';

const WINDOW_MS = 60_000;
const id = (n: number) => n.toString(16).padStart(24, '0');
const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(id);

describeWithRedisServer('identity-lookup-budget — l’ensemble des identifiants vit dans Redis (#23280)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redis: Redis;
  let count = 0;
  const key = () => `test:identities:${++count}:${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
    redisProcess = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'pipe' });
    redis = await new Promise<Redis>((resolve, reject) => {
      const client = new Redis(`redis://127.0.0.1:${port}`, { retryStrategy: (times) => (times > 50 ? null : 100), lazyConnect: true });
      const timeout = setTimeout(() => {
        client.disconnect();
        reject(new Error(`redis-server sur ${port} n'est jamais devenu joignable`));
      }, 8000);
      client.on('ready', () => {
        clearTimeout(timeout);
        resolve(client);
      });
      client.on('error', () => undefined);
      client.connect().catch(() => undefined);
    });
  }, 30000);

  afterAll(async () => {
    await redis?.quit().catch(() => undefined);
    redisProcess?.kill('SIGKILL');
  });

  it('compte les distincts, ne recompte pas un identifiant déjà demandé, et pose la fenêtre au premier', async () => {
    const store = redisDistinctStore(redis);
    const k = key();

    expect(await store.admit(k, [a, b, c], 4, WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await store.admit(k, [a, b, d], 4, WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await redis.scard(k)).toBe(4);
    const ttl = await redis.pttl(k);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(WINDOW_MS);
    expect(await store.admit(k, [a, d], 4, WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0 });
  });

  it('range un ObjectId sur ses 12 octets binaires, et un doublon du lot ne compte qu’une fois', async () => {
    const store = redisDistinctStore(redis);
    const k = key();

    expect((await store.admit(k, [a, a, b], 2, WINDOW_MS)).allowed).toBe(true);

    const members = await redis.smembersBuffer(k);
    expect(members.map((m) => m.length)).toEqual([12, 12]);
    expect(members.map((m) => m.toString('hex')).sort()).toEqual([a, b]);
  });

  it('un lot qui déborde est refusé en entier, ne consomme rien, et dit quand réessayer', async () => {
    const store = redisDistinctStore(redis);
    const k = key();
    await store.admit(k, [a, b, c], 4, WINDOW_MS);

    const refused = await store.admit(k, [d, e], 4, WINDOW_MS);

    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(WINDOW_MS);
    expect(await redis.scard(k)).toBe(3);
    expect((await store.admit(k, [d], 4, WINDOW_MS)).allowed).toBe(true);
  });

  it('un client Redis fermé lève l’indisponibilité au lieu de laisser passer', async () => {
    const closed = new Redis({ lazyConnect: true, enableOfflineQueue: false });
    await expect(redisDistinctStore(closed).admit(key(), [a], 4, WINDOW_MS)).rejects.toThrow('Identity lookup budget store unavailable');
    closed.disconnect();
  });
});
