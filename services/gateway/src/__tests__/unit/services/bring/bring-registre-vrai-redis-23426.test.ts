/**
 * #23426 — le registre des Brings vivants sur un `redis-server` RÉEL : ses deux scripts Lua et l'absence de durée de
 * vie ne se prouvent pas sur un double. Sous `volatile-lru`, sur une mémoire saturée de clés à durée de vie, le
 * registre reste quand la paire est évincée.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { redisBringRecipients } from '../../../../services/bring/bringRecipients';
import { describeWithRedisServer } from '../../../helpers/redis-server-suite';

const NOW = Date.parse('2026-12-18T21:00:00Z');
const state = (bringId: string) => JSON.stringify({ bringId, fromUserId: 'a', toUserId: 'b' });

describeWithRedisServer('le registre des Brings vivants sur un vrai Redis (#23426)', () => {
  let processus: ChildProcessWithoutNullStreams;
  let redis: Redis;
  let now = NOW;

  beforeAll(async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
    processus = spawn('redis-server', [
      '--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1',
      '--maxmemory', '8mb', '--maxmemory-policy', 'volatile-lru',
    ], { stdio: 'pipe' });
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

  const index = () => redisBringRecipients(redis, () => now);

  it('épingle sans durée de vie, relit l’état tant qu’il n’est pas échu', async () => {
    await index().pin({ toUserId: 'b', fromUserId: 'a', bringId: 'x1', expiresAtMs: NOW + 120_000, state: state('x1') });

    expect(await redis.ttl('bring:live:b')).toBe(-1);
    expect(await index().pinned('b', 'a')).toEqual([state('x1')]);
    now = NOW + 121_000;
    expect(await index().pinned('b', 'a')).toEqual([]);
    now = NOW;
  });

  it('un épinglage retire les entrées échues du même destinataire', async () => {
    await index().pin({ toUserId: 'c', fromUserId: 'vieux', bringId: 'v', expiresAtMs: NOW - 1, state: state('v') });
    await index().pin({ toUserId: 'c', fromUserId: 'neuf', bringId: 'n', expiresAtMs: NOW + 120_000, state: state('n') });

    expect(await redis.hkeys('bring:live:c')).toEqual(['neuf:n']);
    expect(await index().senders('c')).toEqual(['neuf']);
  });

  it('`unpin` ne retire que le Bring nommé', async () => {
    await index().pin({ toUserId: 'd', fromUserId: 'a', bringId: 'ancien', expiresAtMs: NOW + 120_000, state: state('ancien') });
    await index().pin({ toUserId: 'd', fromUserId: 'a', bringId: 'recent', expiresAtMs: NOW + 120_000, state: state('recent') });

    await index().unpin('d', 'a', 'ancien');
    expect(await index().pinned('d', 'a')).toEqual([state('recent')]);
    await index().unpin('d', 'a', 'recent');
    expect(await redis.exists('bring:live:d')).toBe(0);
  });

  it('le balayage efface un Bring qui s’est tu de lui-même, et oublie son échéance', async () => {
    await index().pin({ toUserId: 'f', fromUserId: 'a', bringId: 's', expiresAtMs: NOW + 120_000, state: state('s') });
    expect(await redis.zscore('bring:live:due', 'f')).toBe(String(NOW + 120_000));

    now = NOW + 121_000;
    await index().sweep();
    now = NOW;

    expect(await redis.exists('bring:live:f')).toBe(0);
    expect(await redis.zscore('bring:live:due', 'f')).toBeNull();
  });

  it('le balayage garde l’échéance d’un destinataire qu’un épinglage plus récent a repoussée', async () => {
    now = NOW + 121_000;
    await index().pin({ toUserId: 'g', fromUserId: 'a', bringId: 'vieux', expiresAtMs: NOW + 120_000, state: state('vieux') });
    await index().pin({ toUserId: 'g', fromUserId: 'b', bringId: 'vif', expiresAtMs: NOW + 300_000, state: state('vif') });

    await index().sweep();
    now = NOW;

    expect(await redis.hkeys('bring:live:g')).toEqual(['b:vif']);
    expect(await redis.zscore('bring:live:due', 'g')).toBe(String(NOW + 300_000));
  });

  it('sous `volatile-lru` saturée, la paire à durée de vie part et le registre reste', async () => {
    await redis.set('bring:pair:a:e', state('z'), 'EX', 120);
    await index().pin({ toUserId: 'e', fromUserId: 'a', bringId: 'z', expiresAtMs: NOW + 120_000, state: state('z') });
    const filler = 'x'.repeat(10_000);
    // L'éviction est un LRU APPROCHÉ (échantillonnage) : on remplit jusqu'à ce que la paire parte.
    for (let i = 0; i < 50_000 && (await redis.exists('bring:pair:a:e')) === 1; i += 1) {
      await redis.set(`remplissage:${i}`, filler, 'EX', 600).catch(() => undefined);
    }

    expect(await redis.exists('bring:pair:a:e')).toBe(0);
    expect(await index().pinned('e', 'a')).toEqual([state('z')]);
  }, 60000);
});
