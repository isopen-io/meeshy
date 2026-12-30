/**
 * Le verrou d'un numéro n'est rendu que par celui qui le tient (#26845) : la
 * comparaison et la suppression sont un seul geste, sur un `redis-server` RÉEL
 * comme sur la mémoire d'un processus sans Redis.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { RedisCacheStore, type CacheStore } from '../../../../services/CacheStore';
import { PhoneNumberBusy, phoneNumberLockKey, takePhoneNumberLock, withPhoneNumberLock } from '../../../../services/auth/phone-number-lock';
import { describeWithRedisServer } from '../../../helpers/redis-server-suite';

const lockLaw = (store: () => CacheStore, prefix: string) => {
  const number = (rank: number) => `${prefix}${rank}`;
  const expireAndHandOver = async (key: string) => {
    await store().del(key);
    await store().setnxStrict(key, 'le-suivant', 30);
  };

  it('il est libre dès que la tâche est finie, même en échec', async () => {
    expect(await withPhoneNumberLock(number(1), async () => 'fait', store())).toBe('fait');
    await expect(withPhoneNumberLock(number(1), async () => { throw new Error('écriture refusée'); }, store())).rejects.toThrow('écriture refusée');

    expect(await store().getStrict(phoneNumberLockKey(number(1)))).toBeNull();
  });

  it('expiré puis pris par un autre, il reste à cet autre', async () => {
    const key = phoneNumberLockKey(number(2));

    await withPhoneNumberLock(number(2), () => expireAndHandOver(key), store());

    expect(await store().getStrict(key)).toBe('le-suivant');
  });

  it('deux prises ne portent jamais le même jeton', async () => {
    const key = phoneNumberLockKey(number(3));
    const tokens: Array<string | null> = [];
    const record = async () => { tokens.push(await store().getStrict(key)); };

    await withPhoneNumberLock(number(3), record, store());
    await withPhoneNumberLock(number(3), record, store());

    expect(new Set(tokens).size).toBe(2);
    expect(tokens).not.toContain(null);
  });

  it('occupé, une prise sans attente lève aussitôt', async () => {
    const held = await takePhoneNumberLock(number(4), { store: store(), attempts: 1 });

    await expect(takePhoneNumberLock(number(4), { store: store(), attempts: 1 })).rejects.toBeInstanceOf(PhoneNumberBusy);

    await held.release();
    await (await takePhoneNumberLock(number(4), { store: store(), attempts: 1 })).release();
  });
};

describe('le verrou d’un numéro, sans Redis configuré', () => {
  let store: RedisCacheStore;
  beforeAll(() => { store = new RedisCacheStore(''); });
  afterAll(async () => { await store.close(); });
  lockLaw(() => store, '+3360000000');
});

describeWithRedisServer('le verrou d’un numéro, sur un vrai Redis', () => {
  let server: ChildProcessWithoutNullStreams;
  let store: RedisCacheStore;

  beforeAll(async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
    server = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'pipe' });
    const probe = new Redis(`redis://127.0.0.1:${port}`, { retryStrategy: () => 100 });
    probe.on('error', () => undefined);
    await new Promise<void>((resolve) => probe.once('ready', () => resolve()));
    probe.disconnect();
    store = new RedisCacheStore(`redis://127.0.0.1:${port}`);
    const until = Date.now() + 8000;
    while (store.getNativeClient()?.status !== 'ready' && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
  }, 20_000);
  afterAll(async () => {
    await store?.close();
    server?.kill('SIGKILL');
  });
  lockLaw(() => store, '+3361111111');
});
