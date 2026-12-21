/**
 * #23346 — la phase d'un Bring sur un `redis-server` RÉEL : le script conditionnel et `SET … GET` (Redis ≥ 6.2)
 * ne se prouvent pas sur un double, qui rendrait vert ce que Redis refuserait.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { RedisCacheStore } from '../../../services/CacheStore';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

describeWithRedisServer('la phase d’un Bring sur un vrai Redis (#23346)', () => {
  let processus: ChildProcessWithoutNullStreams;
  let port: number;
  let store: RedisCacheStore;
  let redis: Redis;

  beforeAll(async () => {
    port = 20000 + Math.floor(Math.random() * 10000);
    processus = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'pipe' });
    redis = new Redis(`redis://127.0.0.1:${port}`, { retryStrategy: () => 100, lazyConnect: true });
    redis.on('error', () => undefined);
    await new Promise<void>((resolve, reject) => {
      const delai = setTimeout(() => reject(new Error(`redis-server ${port} injoignable`)), 8000);
      redis.once('ready', () => {
        clearTimeout(delai);
        resolve();
      });
      redis.connect().catch(() => undefined);
    });
    store = new RedisCacheStore(`redis://127.0.0.1:${port}`);
    const until = Date.now() + 8000;
    while (store.getNativeClient()?.status !== 'ready' && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  }, 20000);

  afterAll(async () => {
    await store?.close();
    redis?.disconnect();
    if (processus) {
      processus.kill('SIGKILL');
      await new Promise<void>((resolve) => processus.once('exit', () => resolve()));
    }
  });

  it('« arrêté » posé sur « en attente » rend « en attente », et l’envoi ne passe plus à « a sonné »', async () => {
    await redis.set('bring:phase:a', 'attente', 'EX', 120);

    expect(await store.swapStrict('bring:phase:a', 'stoppe', 120)).toBe('attente');
    expect(await store.advanceStrict('bring:phase:a', 'attente', 'sonne', 120)).toBe(false);
    expect(await redis.get('bring:phase:a')).toBe('stoppe');
  });

  it('« en attente » passe à « a sonné », garde son échéance, et l’arrêt lit alors « a sonné »', async () => {
    await redis.set('bring:phase:b', 'attente', 'EX', 120);

    expect(await store.advanceStrict('bring:phase:b', 'attente', 'sonne', 120)).toBe(true);
    expect(await redis.ttl('bring:phase:b')).toBeGreaterThan(0);
    expect(await store.swapStrict('bring:phase:b', 'stoppe', 120)).toBe('sonne');
  });

  it('une phase évincée : l’envoi ne peut pas sonner, l’arrêt lit « absente »', async () => {
    expect(await store.advanceStrict('bring:phase:c', 'attente', 'sonne', 120)).toBe(false);
    expect(await store.swapStrict('bring:phase:c', 'stoppe', 120)).toBeNull();
  });

  it('#24876 — une décision déjà écrite n’est jamais réécrite par qui la perd, et elle est rendue', async () => {
    await redis.set('bring:phase:d', 'sonne', 'EX', 120);

    expect(await store.swapUnlessStrict('bring:phase:d', 'stoppe-tu', ['stoppe', 'stoppe-tu'], 120)).toBe('sonne');
    expect(await store.swapUnlessStrict('bring:phase:d', 'stoppe', ['stoppe', 'stoppe-tu'], 120)).toBe('stoppe-tu');
    expect(await redis.get('bring:phase:d')).toBe('stoppe-tu');
    expect(await redis.ttl('bring:phase:d')).toBeGreaterThan(0);
    expect(await store.swapUnlessStrict('bring:phase:e', 'stoppe', ['stoppe', 'stoppe-tu'], 120)).toBeNull();
    expect(await redis.get('bring:phase:e')).toBe('stoppe');
  });

  it('la paire ne se réclame qu’une fois', async () => {
    expect(await store.setnxStrict('bring:pair:x:y', '{}', 120)).toBe(true);
    expect(await store.setnxStrict('bring:pair:x:y', '{}', 120)).toBe(false);
  });
});
