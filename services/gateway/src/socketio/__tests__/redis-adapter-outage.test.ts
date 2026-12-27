/**
 * Redis suspendu (SIGSTOP : processus figé, connexion ouverte), deux passerelles
 * réelles : aucun appel ne pend, rien ne s'accumule sans borne, et un ordre donné
 * pendant la panne n'est pas perdu (#26468).
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, jest } from '@jest/globals';

const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog } }));

import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { Server as SocketIOServer } from 'socket.io';
import { io as connectClient, type Socket as ClientSocket } from 'socket.io-client';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import { startRedisServer, type RedisServerProcess } from '../../__tests__/helpers/redis-server-process';
import { attachSocketIORedisAdapter, type SocketIORedisAdapterHandle } from '../redis-adapter';

type Node = { readonly io: SocketIOServer; readonly http: HTTPServer; readonly adapter: SocketIORedisAdapterHandle; readonly port: number };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const until = async (probe: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 400; i += 1) {
    if (await probe()) return;
    await sleep(20);
  }
  throw new Error('condition jamais atteinte');
};

async function startNode(redisUrl: string): Promise<Node> {
  const http = createServer();
  const io = new SocketIOServer(http);
  const adapter = attachSocketIORedisAdapter(io, redisUrl)!;
  io.on('connection', async (socket) => {
    await socket.join('salle');
    socket.emit('ready');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  await until(() => adapter.isConnected());
  return { io, http, adapter, port: (http.address() as AddressInfo).port };
}

const stopNode = async (node: Node): Promise<void> => {
  await node.adapter.close();
  await new Promise<void>((resolve) => node.io.close(() => resolve()));
};

const enter = async (node: Node): Promise<ClientSocket> => {
  const client = connectClient(`http://127.0.0.1:${node.port}`, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((resolve) => client.on('ready', () => resolve()));
  return client;
};

const settled = async (work: Promise<readonly unknown[]>): Promise<{ readonly verdict: string; readonly ms: number }> => {
  const startedAt = Date.now();
  const verdict = await Promise.race([
    work.then((sockets) => `rend ${sockets.length}`, () => 'rejette'),
    sleep(4_000).then(() => 'pend encore'),
  ]);
  return { verdict, ms: Date.now() - startedAt };
};

const retainedMegabytes = (): number => {
  setFlagsFromString('--expose-gc');
  (runInNewContext('gc') as () => void)();
  return process.memoryUsage().arrayBuffers / 1024 / 1024;
};

const occupants = (node: Node): number => node.io.sockets.adapter.rooms.get('salle')?.size ?? 0;

describeWithRedisServer('adaptateur Redis de Socket.IO — Redis suspendu', () => {
  let redis: RedisServerProcess;
  let redisPid: number;
  let url: string;

  const frozen = async <T>(work: () => Promise<T>): Promise<T> => {
    process.kill(redisPid, 'SIGSTOP');
    try {
      return await work();
    } finally {
      process.kill(redisPid, 'SIGCONT');
    }
  };
  const instances = async (count: number): Promise<void> =>
    until(async () => ((await redis.redis.call('PUBSUB', 'NUMSUB', 'socket.io-request#/#')) as [string, number])[1] === count);

  beforeAll(async () => {
    redis = await startRedisServer();
    redisPid = Number(/process_id:(\d+)/.exec(await redis.redis.info('server'))![1]);
    url = `redis://127.0.0.1:${redis.port}`;
  }, 30_000);

  afterAll(async () => {
    await redis.stop();
  });

  describe('une seule passerelle', () => {
    let node: Node;
    let client: ClientSocket | null = null;

    afterEach(async () => {
      client?.disconnect();
      client = null;
      await stopNode(node);
      await instances(0);
    });

    it('déjà comptée seule, une lecture de salle rend ses sockets sans attendre le retour de Redis', async () => {
      node = await startNode(url);
      client = await enter(node);
      await instances(1);
      expect(await settled(node.io.in('salle').fetchSockets())).toMatchObject({ verdict: 'rend 1' });

      const [first, second] = await frozen(async () => [
        await settled(node.io.in('salle').fetchSockets()),
        await settled(node.io.in('salle').fetchSockets()),
      ]);

      expect(first.verdict).toBe('rend 1');
      expect(first.ms).toBeLessThan(2_000);
      // La panne est connue : personne ne repaie l'attente.
      expect(second.verdict).toBe('rend 1');
      expect(second.ms).toBeLessThan(300);
    }, 30_000);

    it('jamais comptée, elle ne prétend pas être seule : la lecture échoue', async () => {
      node = await startNode(url);

      const read = await frozen(() => settled(node.io.in('salle').fetchSockets()));

      expect(read.verdict).toBe('rejette');
      expect(read.ms).toBeLessThan(2_000);
    }, 30_000);
  });

  describe('deux passerelles', () => {
    let a: Node;
    let b: Node;
    let remote: ClientSocket;
    const heard: string[] = [];

    beforeAll(async () => {
      [a, b] = await Promise.all([startNode(url), startNode(url)]);
      await instances(2);
      remote = await enter(b);
      remote.on('nouvelle', (id: string) => heard.push(id));
    }, 30_000);

    afterAll(async () => {
      remote.disconnect();
      await Promise.all([stopNode(a), stopNode(b)]);
    });

    it('la lecture échoue vite au lieu de prendre ce nœud pour la grappe, puis relit les deux au retour', async () => {
      expect(await settled(a.io.in('salle').fetchSockets())).toMatchObject({ verdict: 'rend 1' });

      const read = await frozen(() => settled(a.io.in('salle').fetchSockets()));

      expect(read.verdict).toBe('rejette');
      expect(read.ms).toBeLessThan(2_000);
      await until(async () => (await settled(a.io.in('salle').fetchSockets())).verdict === 'rend 1');
    }, 30_000);

    it('une pause courte ne perd aucune diffusion', async () => {
      const ids = Array.from({ length: 200 }, (_, i) => `pause-${i}`);

      await frozen(async () => {
        ids.forEach((id) => a.io.to('salle').emit('nouvelle', id));
        await sleep(1_500);
      });

      await until(() => heard.length === ids.length);
      expect(heard).toEqual(ids);
    }, 30_000);

    it('une panne longue ne retient qu’un volume borné, et l’ordre de sortie donné ensuite arrive quand même', async () => {
      const body = 'x'.repeat(2_000);
      expect(occupants(b)).toBe(1);
      const broadcast = async (thousands: number) => {
        for (let batch = 0; batch < thousands; batch += 1) {
          for (let i = 0; i < 1_000; i += 1) a.io.to('salle').emit('volume', body);
          await sleep(5);
        }
        return retainedMegabytes();
      };

      await frozen(async () => {
        const full = await broadcast(20);
        // Le plafond atteint, 20 000 diffusions de plus ne pèsent rien (156 Mo sans lui).
        expect((await broadcast(20)) - full).toBeLessThan(4);
        a.io.in('salle').socketsLeave('salle');
      });

      await until(() => occupants(b) === 0);
      // Une ligne par panne, pas une par diffusion.
      expect(mockLog.error.mock.calls.length + mockLog.warn.mock.calls.length).toBeLessThan(10);
    }, 60_000);
  });
});
