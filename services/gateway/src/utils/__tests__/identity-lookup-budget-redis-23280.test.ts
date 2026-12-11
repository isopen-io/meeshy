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
const scope = (key: string, max: number) => [{ key, max }];
const id = (n: number) => n.toString(16).padStart(24, '0');
const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(id);

describeWithRedisServer('identity-lookup-budget — l’ensemble des identifiants vit dans Redis (#23280)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redis: Redis;
  let count = 0;
  const key = () => `test:identities:${++count}:${Math.random().toString(36).slice(2)}`;
  const storeOn = () => redisDistinctStore(redis, { witnessKey: `${key()}:windows` });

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
    const store = storeOn();
    const k = key();

    expect(await store.admit(scope(k, 4), [a, b, c], WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0, evicted: false });
    expect(await store.admit(scope(k, 4), [a, b, d], WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0, evicted: false });
    expect(await redis.scard(k)).toBe(4);
    const ttl = await redis.pttl(k);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(WINDOW_MS);
    expect(await store.admit(scope(k, 4), [a, d], WINDOW_MS)).toEqual({ allowed: true, retryAfterMs: 0, evicted: false });
  });

  it('range un ObjectId sur ses 12 octets binaires, et un doublon du lot ne compte qu’une fois', async () => {
    const store = storeOn();
    const k = key();

    expect((await store.admit(scope(k, 2), [a, a, b], WINDOW_MS)).allowed).toBe(true);

    const members = await redis.smembersBuffer(k);
    expect(members.map((m) => m.length)).toEqual([12, 12]);
    expect(members.map((m) => m.toString('hex')).sort()).toEqual([a, b]);
  });

  it('un lot qui déborde est refusé en entier, ne consomme rien, et dit quand réessayer', async () => {
    const store = storeOn();
    const k = key();
    await store.admit(scope(k, 4), [a, b, c], WINDOW_MS);

    const refused = await store.admit(scope(k, 4), [d, e], WINDOW_MS);

    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(WINDOW_MS);
    expect(await redis.scard(k)).toBe(3);
    expect((await store.admit(scope(k, 4), [d], WINDOW_MS)).allowed).toBe(true);
  });

  it('#23290 — deux portées (compte, adresse) s’admettent ensemble : la plus courte refuse le lot, et aucune ne consomme', async () => {
    const store = storeOn();
    const [account, address] = [key(), key()];
    await store.admit([{ key: account, max: 10 }, { key: address, max: 3 }], [a, b], WINDOW_MS);

    const refused = await store.admit([{ key: account, max: 10 }, { key: address, max: 3 }], [c, d], WINDOW_MS);

    expect(refused.allowed).toBe(false);
    expect(await redis.scard(account)).toBe(2);
    expect(await redis.scard(address)).toBe(2);
    expect(await store.remaining([{ key: account, max: 10 }, { key: address, max: 3 }])).toBe(1);
  });

  it('#23292 — un ensemble EFFACÉ avant la fin de sa fenêtre (éviction) refuse au lieu de repartir à zéro', async () => {
    const store = storeOn();
    const k = key();
    await store.admit(scope(k, 4), [a, b, c], WINDOW_MS);
    await redis.del(k);

    const verdict = await store.admit(scope(k, 4), [d], WINDOW_MS);

    expect(verdict.allowed).toBe(false);
    expect(verdict.evicted).toBe(true);
    expect(verdict.retryAfterMs).toBeGreaterThan(0);
    expect(verdict.retryAfterMs).toBeLessThanOrEqual(WINDOW_MS);
    expect(await redis.exists(k)).toBe(0);
    expect(await store.remaining(scope(k, 4))).toBe(0);
  });

  it('#23292 — le témoin de fenêtre ne porte pas de durée de vie (volatile-lru ne l’évince pas) et se purge à l’échéance', async () => {
    const witnessKey = `${key()}:windows`;
    const store = redisDistinctStore(redis, { witnessKey });
    const k = key();
    await store.admit(scope(k, 4), [a], 150);

    expect(await redis.pttl(witnessKey)).toBe(-1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await store.remaining(scope(k, 4))).toBe(4);
    expect((await store.admit(scope(key(), 4), [b], WINDOW_MS)).allowed).toBe(true);
    expect(await redis.zscore(witnessKey, k)).toBeNull();
  });

  it('#23292 — un ensemble posé avant le témoin (déploiement) reçoit son témoin au premier passage', async () => {
    const store = storeOn();
    const k = key();
    await redis.sadd(k, 'x');
    await redis.pexpire(k, WINDOW_MS);

    expect((await store.admit(scope(k, 4), [a], WINDOW_MS)).allowed).toBe(true);
    await redis.del(k);
    expect((await store.admit(scope(k, 4), [b], WINDOW_MS)).evicted).toBe(true);
  });

  it('#23289 — le reste se lit sans rien écrire : un compte neuf a tout son budget', async () => {
    const store = storeOn();
    const k = key();
    expect(await store.remaining(scope(k, 4))).toBe(4);
    await store.admit(scope(k, 4), [a, b, c], WINDOW_MS);
    expect(await store.remaining(scope(k, 4))).toBe(1);
  });

  it('un client Redis fermé lève l’indisponibilité au lieu de laisser passer', async () => {
    const closed = new Redis({ lazyConnect: true, enableOfflineQueue: false });
    await expect(redisDistinctStore(closed, { witnessKey: 'test:closed:windows' }).admit(scope(key(), 4), [a], WINDOW_MS)).rejects.toThrow('Identity lookup budget store unavailable');
    closed.disconnect();
  });
});
