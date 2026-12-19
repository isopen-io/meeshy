/**
 * La prise du pointeur conditionnée à l'ÉTAT LU (#19288), sur un `redis-server` RÉEL : le script
 * Lua `CLAIM` reçoit une quatrième clé et deux arguments de plus. Le double en mémoire du dépôt
 * (`helpers/shared-location-kv.ts`) n'atteste que son propre modèle ; seul un vrai Redis prouve
 * le décompte des clés et l'indexation des arguments.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { redisSharedLocationKv } from '../sharedLocationKv';
import { describeWithRedisServer } from '../../../__tests__/helpers/redis-server-suite';

const KEYS = { generation: 'shared-location-gen:{u}', pointer: 'shared-location-current:{u}', retiring: 'shared-location-retiring:{u}' };
const ETAT_S1 = 'shared-location:{u}:s1';

describeWithRedisServer('la prise conditionnée à l\'état lu, sur un vrai Redis (#19288)', () => {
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

  const poser = async (): Promise<void> => {
    await redis.flushall();
    await redis.set(KEYS.pointer, 's1');
    await redis.set(ETAT_S1, 'scelle-lu');
  };

  it('l\'état lu intact : la prise passe et rend la session remplacée', async () => {
    await poser();
    const kv = redisSharedLocationKv(redis);
    const pris = await kv.claim(KEYS, { generation: '0', session: 's2', ttlSeconds: 60, expected: 's1', expectedState: { key: ETAT_S1, value: 'scelle-lu' } });
    expect(pris).toEqual({ claimed: true, displaced: 's1' });
    expect(await redis.get(KEYS.pointer)).toBe('s2');
    expect(await redis.smembers(KEYS.retiring)).toEqual(['s1']);
  });

  it('une position écrite sur la session lue depuis la lecture : rien n\'est pris, `moved`', async () => {
    await poser();
    await redis.set(ETAT_S1, 'scelle-ecrit-ailleurs');
    const kv = redisSharedLocationKv(redis);
    const pris = await kv.claim(KEYS, { generation: '0', session: 's2', ttlSeconds: 60, expected: 's1', expectedState: { key: ETAT_S1, value: 'scelle-lu' } });
    expect(pris).toEqual({ claimed: false, displaced: null, moved: true });
    expect(await redis.get(KEYS.pointer)).toBe('s1');
    expect(await redis.smembers(KEYS.retiring)).toEqual([]);
  });

  it('sans état attendu, la prise reste celle d\'avant (pointeur seul, puis sans condition)', async () => {
    await poser();
    await redis.set(ETAT_S1, 'peu-importe');
    const kv = redisSharedLocationKv(redis);
    expect(await kv.claim(KEYS, { generation: '0', session: 's2', ttlSeconds: 60, expected: 's1' })).toEqual({ claimed: true, displaced: 's1' });
    expect(await kv.claim(KEYS, { generation: '0', session: 's3', ttlSeconds: 60 })).toEqual({ claimed: true, displaced: 's2' });
    expect(await kv.claim(KEYS, { generation: '1', session: 's4', ttlSeconds: 60 })).toEqual({ claimed: false, displaced: null });
  });
});
