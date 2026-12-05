/**
 * Le relais d'administration de l'agent survit à une coupure Redis plus longue que quelques tentatives (#21503).
 *
 * Vrai `redis-server` jetable et vrai client ioredis, comme `CacheStore.reconnect-21442.test.ts` : la suite coupe
 * Redis au-delà de l'ancienne limite (5 tentatives à 2 s, puis abandon définitif), le relance sur le même port, et
 * exige qu'un événement publié APRÈS le retour atteigne la room `admin:agent` sans redémarrage — donc que le client
 * en mode abonnement se soit reconnecté ET réabonné. Pendant la coupure, les erreurs de connexion ne journalisent
 * pas chacune une ligne. Sans `redis-server`, la suite se saute hors CI et rougit sous CI (`redis-server-suite.ts`).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import Redis from 'ioredis';

const warn = jest.fn();
jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: (...args: unknown[]) => warn(...args), error: jest.fn(), debug: jest.fn() },
}));

import { AgentAdminRelay } from '../../../socketio/AgentAdminRelay';
import type { ServerEmitIO } from '../../../socketio/serverEmit';
import { AGENT_ADMIN_EVENT_CHANNEL, ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { describeWithRedisServer } from '../../helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const started: ChildProcessWithoutNullStreams[] = [];
const relays: AgentAdminRelay[] = [];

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
    await sleep(100);
  }
}

async function publishUntilRelayed(url: string, received: () => number, before: number): Promise<void> {
  const publisher = new Redis(url, { retryStrategy: () => 100, lazyConnect: true });
  publisher.on('error', () => undefined);
  try {
    await until(async () => {
      try {
        if (publisher.status === 'wait' || publisher.status === 'end') await publisher.connect();
        await publisher.publish(AGENT_ADMIN_EVENT_CHANNEL, JSON.stringify({ kind: 'delivery-queue' }));
      } catch {
        return false;
      }
      await sleep(100);
      return received() > before;
    }, 20000, 'événement relayé vers admin:agent');
  } finally {
    publisher.disconnect();
  }
}

function recordingIo(): { io: ServerEmitIO; emitted: Array<{ room: string; event: string }> } {
  const emitted: Array<{ room: string; event: string }> = [];
  const io = {
    to: (room: string) => ({ emit: (event: string) => { emitted.push({ room, event }); return true; } }),
  } as unknown as ServerEmitIO;
  return { io, emitted };
}

afterEach(async () => {
  await Promise.all(relays.splice(0).map((relay) => relay.stop()));
  await Promise.all(started.splice(0).map(stopRedis));
  delete process.env.REDIS_URL;
  warn.mockClear();
});

describeWithRedisServer('AgentAdminRelay — reconnexion après une coupure Redis (#21503)', () => {
  it('relaie de nouveau un événement publié après une coupure plus longue que l’ancienne limite', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const url = `redis://127.0.0.1:${port}`;
    let redis = startRedis(port);
    process.env.REDIS_URL = url;
    const { io, emitted } = recordingIo();
    const relayed = () => emitted.filter((e) => e.room === ROOMS.adminAgent() && e.event === SERVER_EVENTS.AGENT_ADMIN_EVENT).length;

    const relay = new AgentAdminRelay(io);
    relays.push(relay);
    await until(async () => {
      try {
        await relay.start();
        return true;
      } catch {
        await relay.stop();
        return false;
      }
    }, 8000, 'démarrage du relais');
    await publishUntilRelayed(url, relayed, 0);

    await stopRedis(redis);
    await sleep(14000);
    const warningsDuringOutage = warn.mock.calls.length;
    redis = startRedis(port);

    await publishUntilRelayed(url, relayed, relayed());
    expect(relayed()).toBeGreaterThanOrEqual(2);
    expect(warningsDuringOutage).toBeLessThanOrEqual(2);
  }, 60000);

  it('s’abonne dès que Redis arrive quand il manquait au démarrage de la passerelle', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const url = `redis://127.0.0.1:${port}`;
    process.env.REDIS_URL = url;
    const { io, emitted } = recordingIo();
    const relayed = () => emitted.filter((e) => e.room === ROOMS.adminAgent() && e.event === SERVER_EVENTS.AGENT_ADMIN_EVENT).length;

    const relay = new AgentAdminRelay(io);
    relays.push(relay);
    await relay.start().catch(() => undefined);
    await sleep(1500);
    startRedis(port);

    await publishUntilRelayed(url, relayed, 0);
    expect(relayed()).toBeGreaterThanOrEqual(1);
  }, 60000);
});
