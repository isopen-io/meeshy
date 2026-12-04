/**
 * Une coupure Redis plus longue que quelques tentatives ne fait plus abandonner la connexion (#21442).
 *
 * Vrai `redis-server` jetable (port aléatoire, sans persistance) et vrai client ioredis : la suite coupe Redis,
 * attend que le client ait dépassé le nombre de tentatives où l'ancienne stratégie abandonnait, relance Redis sur le
 * même port, et exige que le store lise de nouveau Redis sans redémarrer, et que la sonde qui garde la file de rejeu
 * des sorties (#21097) se rouvre. Un verrou pris en mémoire pendant la coupure reste pris au retour de Redis. Le
 * repli quand le disjoncteur est OUVERT n'est pas l'objet de ce fichier (#21442, suivi). Sans `redis-server` sur le PATH, la suite se saute en le disant.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { RedisCacheStore, redisReconnectDelay } from '../../../services/CacheStore';
import { batteryCacheReachable } from '../../../services/battery/batteryStore';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const redisServerAvailable = spawnSync('redis-server', ['--version']).status === 0;
const describeIfRedis = redisServerAvailable ? describe : describe.skip;

if (!redisServerAvailable) {
  // eslint-disable-next-line no-console
  console.warn('[CacheStore.reconnect-21442] "redis-server" introuvable sur le PATH : suite sautée.');
}

const started: ChildProcessWithoutNullStreams[] = [];
const stores: RedisCacheStore[] = [];

function startRedis(port: number): ChildProcessWithoutNullStreams {
  const child = spawn(
    'redis-server',
    ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
    { stdio: 'pipe' },
  );
  started.push(child);
  return child;
}

async function stopRedis(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGKILL');
  });
}

async function until(predicate: () => boolean | Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Délai dépassé : ${what}`);
    await sleep(50);
  }
}

async function writeDirectly(url: string, key: string, value: string): Promise<void> {
  const client = new Redis(url, { retryStrategy: (times) => (times > 50 ? null : 100), lazyConnect: true });
  client.on('error', () => undefined);
  await until(async () => {
    try {
      if (client.status === 'wait' || client.status === 'end') await client.connect();
      await client.set(key, value);
      return true;
    } catch {
      return false;
    }
  }, 8000, 'écriture directe dans Redis');
  client.disconnect();
}

afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.close()));
  await Promise.all(started.splice(0).map(stopRedis));
});

describe('redisReconnectDelay (#21442)', () => {
  it('ne rend jamais « abandonner », même après des centaines de tentatives', () => {
    const delays = [1, 2, 3, 4, 10, 100, 1000].map(redisReconnectDelay);
    expect(delays.every((delay) => typeof delay === 'number' && delay > 0)).toBe(true);
  });

  it('allonge l’attente puis la plafonne', () => {
    expect(redisReconnectDelay(2)).toBeGreaterThan(redisReconnectDelay(1));
    expect(redisReconnectDelay(1000)).toBe(redisReconnectDelay(100));
    expect(redisReconnectDelay(1000)).toBeLessThanOrEqual(5000);
  });
});

describeIfRedis('RedisCacheStore — retour de Redis après une longue coupure (vrai redis-server, #21442)', () => {
  it('relit Redis sans redémarrer après plus de tentatives que l’ancienne stratégie n’en permettait', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    const first = startRedis(port);
    await writeDirectly(url, 'probe', 'up');

    const store = new RedisCacheStore(url);
    stores.push(store);
    const client = store.getNativeClient()!;
    let attempts = 0;
    client.on('reconnecting', () => {
      attempts += 1;
    });
    await until(() => client.status === 'ready', 8000, 'store prêt');
    expect(await store.get('probe')).toBe('up');

    await stopRedis(first);
    await until(() => client.status === 'end' || attempts >= 4, 15000, 'quatre tentatives ou abandon');

    expect(await batteryCacheReachable(store)).toBe(false);

    startRedis(port);
    await writeDirectly(url, 'apres-retour', 'redis');

    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    expect(await store.getStrict('apres-retour')).toBe('redis');
    expect(await batteryCacheReachable(store)).toBe(true);
  }, 45000);

  it('ne laisse pas prendre une seconde fois, au retour de Redis, un verrou pris en mémoire pendant la coupure', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    const first = startRedis(port);
    await writeDirectly(url, 'probe', 'up');

    const store = new RedisCacheStore(url);
    stores.push(store);
    const client = store.getNativeClient()!;
    await until(() => client.status === 'ready', 8000, 'store prêt');

    await stopRedis(first);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    expect(await store.setnx('lock:job', 'A', 60)).toBe(true);

    startRedis(port);
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    expect(await store.setnx('lock:job', 'B', 60)).toBe(false);

    await store.del('lock:job');
    expect(await store.setnx('lock:job', 'C', 60)).toBe(true);
    expect(await store.getStrict('lock:job')).toBe('C');
  }, 45000);
});
