/**
 * #24988 — l'index des détenteurs sur un `redis-server` RÉEL. Le double en mémoire range ensembles
 * simples et triés à part : il ne peut pas rendre le `WRONGTYPE` qu'un `ZADD` sur l'ancienne clé
 * de #24979 aurait levé sans fin, ni l'ordre des arguments de `ZADD GT` et `ZMSCORE`.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';
import { redisSharedLocationKv } from '../../../../services/sharedLocation/sharedLocationKv';
import { forgetSharedLocationFor, noteSharedLocationHeld, sharedLocationForgottenFor } from '../../../../services/sharedLocation/sharedLocationForget';
import { describeWithRedisServer } from '../../../helpers/redis-server-suite';

const EMETTEUR = '6300000000000000000000e1';
const AMI = '6300000000000000000000a1';
const DAY = 86_400_000;
const T0 = Date.parse('2026-12-01T10:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

describeWithRedisServer('les détenteurs d’une position sur un vrai Redis (#24988)', () => {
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

  it('un ancien ensemble simple de #24979 ne bloque ni la note ni l’oubli, et n’est pas réarmé', async () => {
    const kv = redisSharedLocationKv(redis);
    await redis.sadd(`shared-location-held:{${EMETTEUR}}`, 'ancien');
    await redis.expire(`shared-location-held:{${EMETTEUR}}`, 60);
    await noteSharedLocationHeld(kv, EMETTEUR, [{ readerId: AMI, servedAt: iso(T0) }], T0);
    const deps = { store: kv, io: undefined, now: () => T0 + DAY, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [AMI] });
    expect(await sharedLocationForgottenFor(deps, AMI)).toEqual([{ userId: EMETTEUR, at: iso(T0) }]);
    expect(await redis.ttl(`shared-location-held:{${EMETTEUR}}`)).toBeLessThanOrEqual(60);
  });

  it('une note ne recule pas, et un détenteur servi il y a plus de sept jours sort de l’index', async () => {
    const kv = redisSharedLocationKv(redis);
    const lecteur = '6300000000000000000000a2';
    await noteSharedLocationHeld(kv, EMETTEUR, [{ readerId: lecteur, servedAt: iso(T0) }], T0);
    await noteSharedLocationHeld(kv, EMETTEUR, [{ readerId: lecteur, servedAt: iso(T0 - DAY) }], T0);
    const deps = { store: kv, io: undefined, now: () => T0 + DAY, report: () => undefined };
    await forgetSharedLocationFor(deps, { emitterId: EMETTEUR, readerIds: [lecteur] });
    expect(await sharedLocationForgottenFor(deps, lecteur)).toEqual([{ userId: EMETTEUR, at: iso(T0) }]);

    const tardif = '6300000000000000000000a3';
    await noteSharedLocationHeld(kv, EMETTEUR, [{ readerId: tardif, servedAt: iso(T0) }], T0);
    const plusTard = { store: kv, io: undefined, now: () => T0 + 8 * DAY, report: () => undefined };
    await forgetSharedLocationFor(plusTard, { emitterId: EMETTEUR, readerIds: [tardif] });
    expect(await sharedLocationForgottenFor(plusTard, tardif)).toEqual([]);
  });
});
