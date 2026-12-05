/**
 * Au retour de Redis, ce que la passerelle a pris en mémoire pendant la coupure repasse dans Redis (#21670).
 *
 * Les limiteurs et dédoublonnages reposent sur `setnx` : pendant une coupure, le verrou est pris dans la mémoire du
 * processus (#21502). Sans recopie, Redis revient VIDE et un autre processus (ou le même après redémarrage) envoie
 * une seconde fois ce que le premier vient d'envoyer : « X était sur Meeshy récemment » deux fois en moins de 3 h,
 * deux e-mails de nouvelle connexion. Vrai `redis-server` jetable et deux stores sur la même URL, comme deux
 * passerelles. Sans `redis-server`, la suite se saute hors CI et rougit sous CI (`redis-server-suite.ts`).
 *
 * @jest-environment node
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { RedisCacheStore } from '../../../services/CacheStore';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function storeOn(url: string): Promise<{ store: RedisCacheStore; client: Redis }> {
  const store = new RedisCacheStore(url);
  stores.push(store);
  const client = store.getNativeClient()!;
  await until(() => client.status === 'ready', 8000, 'store prêt');
  return { store, client };
}

async function outage(url: string, port: number): Promise<{ restart: () => Promise<void> }> {
  const running = started[started.length - 1];
  await stopRedis(running);
  return {
    restart: async () => {
      startRedis(port);
      await writeDirectly(url, 'probe', 'back');
    },
  };
}

async function readTtl(url: string, key: string): Promise<{ value: string | null; ttl: number }> {
  const client = new Redis(url, { lazyConnect: true });
  client.on('error', () => undefined);
  await client.connect();
  const [value, ttl] = await Promise.all([client.get(key), client.pttl(key)]);
  client.disconnect();
  return { value, ttl };
}

describeWithRedisServer('RedisCacheStore — recopie au retour de Redis des clés prises en mémoire (vrai redis-server, #21670)', () => {
  it('un limiteur pris en mémoire pendant la coupure refuse le même envoi à une autre passerelle au retour', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    expect(await store.setnx('notif:contact-return:alice', 'A', 120)).toBe(true);

    await cut.restart();
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await until(async () => (await readTtl(url, 'notif:contact-return:alice')).value !== null, 5000, 'recopie dans Redis');

    const other = await storeOn(url);
    expect(await other.store.setnx('notif:contact-return:alice', 'B', 120)).toBe(false);

    const { value, ttl } = await readTtl(url, 'notif:contact-return:alice');
    expect(value).toBe('A');
    expect(ttl).toBeGreaterThan(100_000);
    expect(ttl).toBeLessThanOrEqual(120_000);
  }, 45000);

  it('une écriture de la coupure se relit depuis une autre passerelle au retour, sans prolonger son échéance', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    await store.set('sleep:woke:bob', '1', 30);

    await cut.restart();
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await until(async () => (await readTtl(url, 'sleep:woke:bob')).value !== null, 5000, 'recopie dans Redis');

    const other = await storeOn(url);
    expect(await other.store.get('sleep:woke:bob')).toBe('1');
    expect((await readTtl(url, 'sleep:woke:bob')).ttl).toBeLessThanOrEqual(30_000);
  }, 45000);

  it('ne remplace jamais une clé qu’une autre passerelle a posée dans Redis, et garde le verrou local', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    expect(await store.setnx('lock:sweep', 'mine', 60)).toBe(true);

    await cut.restart();
    await writeDirectly(url, 'lock:sweep', 'theirs');
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await sleep(500);

    expect((await readTtl(url, 'lock:sweep')).value).toBe('theirs');
    expect(await store.setnx('lock:sweep', 'again', 60)).toBe(false);
  }, 45000);

  it('une VALEUR de la coupure refusée par Redis au retour est oubliée : elle ne ressuscite pas quand l’autre la retire (#21504)', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    await store.set('flag', 'memval');

    await cut.restart();
    await writeDirectly(url, 'flag', 'theirs');
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await sleep(500);

    expect(await store.getStrict('flag')).toBe('theirs');
    const other = await storeOn(url);
    await other.store.del('flag');

    expect(await store.get('flag')).toBeNull();
    expect(await store.getStrict('flag')).toBeNull();
  }, 45000);

  it('un VERROU de la coupure refusé par Redis au retour reste pris quand l’autre libère le sien (#21504)', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    expect(await store.setnx('battery:lock:x', 'mine', 60)).toBe(true);

    await cut.restart();
    await writeDirectly(url, 'battery:lock:x', 'theirs');
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await sleep(500);

    const other = await storeOn(url);
    await other.store.del('battery:lock:x');

    expect(await store.getStrict('battery:lock:x')).toBe('mine');
  }, 45000);

  it('ne recopie pas une clé expirée pendant la coupure', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000);
    const url = `redis://127.0.0.1:${port}`;
    startRedis(port);
    await writeDirectly(url, 'probe', 'up');
    const { store, client } = await storeOn(url);

    const cut = await outage(url, port);
    await until(() => client.status !== 'ready', 8000, 'coupure vue par le client');
    expect(await store.setnx('lock:short', 'x', 1)).toBe(true);
    await sleep(1200);

    await cut.restart();
    await until(() => client.status === 'ready', 10000, 'reconnexion du store');
    await sleep(500);

    expect((await readTtl(url, 'lock:short')).value).toBeNull();
  }, 45000);
});
