/**
 * #25016 — la COMPARAISON-ÉCRITURE du magasin du partage sur un `redis-server` RÉEL. Le double en mémoire compare
 * deux chaînes JavaScript ; seul Redis dit ce que le script Lua fait d'une clé absente (`GET` y rend `false`, pas
 * `nil`), d'une valeur attendue qui ne correspond pas, de la durée de vie qu'il pose, et de la pierre tombale qui
 * refuse l'écriture d'un compte purgé (#25076).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { redisSharedLocationKv } from '../../../../services/sharedLocation/sharedLocationKv';
import { describeWithRedisServer } from '../../../helpers/redis-server-suite';

const CLE = 'shared-location-la:{6300000000000000000000f1}';

describeWithRedisServer('la comparaison-écriture des jetons d’Activité sur un vrai Redis (#25016)', () => {
  let processus: ChildProcessWithoutNullStreams;
  let redis: Redis;

  beforeAll(async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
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
  }, 20000);

  afterAll(async () => {
    redis?.disconnect();
    if (processus) {
      processus.kill('SIGKILL');
      await new Promise<void>((resolve) => processus.once('exit', () => resolve()));
    }
  });

  it('une clé absente attendue absente s’écrit, avec sa durée de vie ; attendue présente, rien ne bouge', async () => {
    const kv = redisSharedLocationKv(redis);
    await redis.del(CLE);
    expect(await kv.swap(CLE, 'autre', { value: 'v1', ttlSeconds: 60 })).toBe(false);
    expect(await redis.get(CLE)).toBeNull();
    expect(await kv.swap(CLE, null, { value: 'v1', ttlSeconds: 60 })).toBe(true);
    expect(await redis.get(CLE)).toBe('v1');
    const ttl = await redis.ttl(CLE);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('une valeur qui a bougé refuse l’écriture ; la bonne la remplace ; `null` efface', async () => {
    const kv = redisSharedLocationKv(redis);
    await redis.set(CLE, 'v2', 'EX', 60);
    expect(await kv.swap(CLE, null, { value: 'v3', ttlSeconds: 60 })).toBe(false);
    expect(await kv.swap(CLE, 'v1', { value: 'v3', ttlSeconds: 60 })).toBe(false);
    expect(await redis.get(CLE)).toBe('v2');
    expect(await kv.swap(CLE, 'v2', { value: 'v3', ttlSeconds: 30 })).toBe(true);
    expect(await redis.get(CLE)).toBe('v3');
    expect(await kv.swap(CLE, 'v2', null)).toBe(false);
    expect(await kv.swap(CLE, 'v3', null)).toBe(true);
    expect(await redis.exists(CLE)).toBe(0);
  });

  it('#25076 — une pierre tombale présente refuse l’écriture, même attendue juste ; absente, elle ne gêne rien', async () => {
    const kv = redisSharedLocationKv(redis);
    const TOMBE = 'shared-location-la-purged:{6300000000000000000000f1}';
    await redis.del(CLE, TOMBE);
    expect(await kv.swap(CLE, null, { value: 'v1', ttlSeconds: 60 }, { barredBy: TOMBE })).toBe(true);
    await redis.set(TOMBE, '1', 'EX', 60);
    await redis.del(CLE);
    expect(await kv.swap(CLE, null, { value: 'v2', ttlSeconds: 60 }, { barredBy: TOMBE })).toBe(false);
    expect(await redis.exists(CLE)).toBe(0);
    expect(await kv.swap(CLE, null, { value: 'v2', ttlSeconds: 60 })).toBe(true);
    await redis.del(CLE, TOMBE);
  });
});
