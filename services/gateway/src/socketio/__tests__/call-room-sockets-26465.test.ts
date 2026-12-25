/**
 * Les salles d'appel sur DEUX passerelles et un Redis réel (#26465).
 *
 * Ce que ces témoins tiennent, et qu'un double ne peut pas prouver :
 *  - lire les seules sockets de ce nœud rend EXACTEMENT ce que rendait la
 *    lecture de grappe filtrée par `getUserId`, qui ne connaît que ce nœud ;
 *  - vider une salle fait sortir les sockets des DEUX nœuds ;
 *  - Redis figé (processus arrêté, connexion ouverte), rien n'attend.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as connectClient, type Socket as ClientSocket } from 'socket.io-client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';
import { startRedisServer, type RedisServerProcess } from '../../__tests__/helpers/redis-server-process';
import { attachSocketIORedisAdapter, type SocketIORedisAdapterHandle } from '../redis-adapter';
import { CALL_ROOM_READ_DEADLINE_MS, callSocketIdsOf, clusterRoomSockets, emptyCallRoom, evictAccountFromCallRoom } from '../call-room-sockets';

type Node = {
  readonly http: HTTPServer;
  readonly io: SocketIOServer;
  readonly adapter: SocketIORedisAdapterHandle;
  readonly port: number;
  readonly getUserId: (socketId: string) => string | undefined;
};

const until = async (probe: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('condition jamais atteinte');
};

/** Une passerelle : chaque client dit qui il est et dans quel appel il se trouve. */
async function startNode(redisUrl: string): Promise<Node> {
  const http = createServer();
  const io = new SocketIOServer(http);
  const adapter = attachSocketIORedisAdapter(io, redisUrl)!;
  const socketToUser = new Map<string, string>();
  io.on('connection', async (socket) => {
    const { uid, callId } = socket.handshake.auth as { uid: string; callId: string };
    socketToUser.set(socket.id, uid);
    await socket.join([ROOMS.user(uid), ROOMS.call(callId)]);
    socket.emit('ready');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  await until(() => adapter.isConnected());
  return { http, io, adapter, port: (http.address() as AddressInfo).port, getUserId: (id) => socketToUser.get(id) };
}

const inRoomHere = (node: Node, room: string) => node.io.sockets.adapter.rooms.get(room)?.size ?? 0;

describeWithRedisServer('salles d’appel sur deux passerelles', () => {
  let redis: RedisServerProcess;
  let redisPid: number;
  let a: Node;
  let b: Node;
  const clients: ClientSocket[] = [];

  const enter = async (node: Node, uid: string, callId: string): Promise<void> => {
    const client = connectClient(`http://127.0.0.1:${node.port}`, { transports: ['websocket'], auth: { uid, callId }, forceNew: true });
    clients.push(client);
    await new Promise<void>((resolve) => client.on('ready', () => resolve()));
  };

  beforeAll(async () => {
    redis = await startRedisServer();
    redisPid = Number(/process_id:(\d+)/.exec(await redis.redis.info('server'))![1]);
    const url = `redis://127.0.0.1:${redis.port}`;
    [a, b] = await Promise.all([startNode(url), startNode(url)]);
    await until(async () => ((await redis.redis.call('PUBSUB', 'NUMSUB', 'socket.io-request#/#')) as [string, number])[1] === 2);
  }, 30_000);

  afterAll(async () => {
    clients.forEach((client) => client.disconnect());
    for (const node of [a, b]) {
      await node.adapter.close();
      await new Promise<void>((resolve) => node.io.close(() => resolve()));
    }
    await redis.stop();
  });

  it('la lecture locale rend exactement ce que rendait la lecture de grappe filtrée par ce nœud', async () => {
    const callId = 'equivalence';
    await enter(a, 'alice', callId);
    await enter(a, 'alice', callId);
    await enter(a, 'carol', callId);
    await enter(b, 'bob', callId);
    await enter(b, 'alice', callId);

    const answers = await Promise.all(
      [a, b].flatMap((node) =>
        ['alice', 'bob', 'carol', 'inconnu'].map(async (userId) => {
          const cluster = await node.io.in(ROOMS.call(callId)).fetchSockets();
          const before = cluster.map((s) => s.id).filter((id) => node.getUserId(id) === userId);
          const after = await callSocketIdsOf({ io: node.io, callId, userId, getUserId: node.getUserId });
          return { read: cluster.length, before: before.sort(), after: [...after].sort() };
        })
      )
    );

    expect(answers.map(({ read }) => read)).toEqual(Array(8).fill(5));
    expect(answers.map(({ after }) => after)).toEqual(answers.map(({ before }) => before));
    // Alice, Bob, Carol, inconnu — vus de A, puis de B. Personne n'est servi depuis l'autre nœud, ni avant ni après.
    expect(answers.map(({ after }) => after.length)).toEqual([2, 0, 1, 0, 1, 1, 0, 0]);
  });

  it('vider la salle fait sortir les sockets des deux nœuds, et d’elle seule', async () => {
    await enter(a, 'alice', 'fini');
    await enter(b, 'bob', 'fini');
    await enter(b, 'carol', 'autre');

    emptyCallRoom(a.io, 'fini');

    expect(inRoomHere(a, ROOMS.call('fini'))).toBe(0);
    await until(() => inRoomHere(b, ROOMS.call('fini')) === 0);
    expect(inRoomHere(b, ROOMS.call('autre'))).toBe(1);
  });

  it('faire sortir une personne vise ses appareils sur les deux nœuds, pas ceux des autres', async () => {
    await enter(a, 'dora', 'groupe');
    await enter(b, 'dora', 'groupe');
    await enter(b, 'evan', 'groupe');

    evictAccountFromCallRoom(a.io, 'groupe', 'dora');

    expect(inRoomHere(a, ROOMS.call('groupe'))).toBe(0);
    await until(() => inRoomHere(b, ROOMS.call('groupe')) === 1);
    expect(await callSocketIdsOf({ io: b.io, callId: 'groupe', userId: 'evan', getUserId: b.getUserId })).toHaveLength(1);
  });

  it('une grappe qui répond est crue ; elle voit les deux nœuds', async () => {
    await enter(a, 'fay', 'vu');
    await enter(b, 'fay', 'vu');

    const read = await clusterRoomSockets(a.io, ROOMS.user('fay'));

    expect(read.proven).toBe(true);
    expect(read.sockets).toHaveLength(2);
  });

  it('Redis figé : le relais ne l’attend pas, la salle se vide ici aussitôt, et une lecture de grappe rend ce nœud en le disant', async () => {
    await enter(a, 'gus', 'fige');
    await enter(b, 'gus', 'fige');
    process.kill(redisPid, 'SIGSTOP');
    try {
      const startedAt = Date.now();
      expect(await callSocketIdsOf({ io: a.io, callId: 'fige', userId: 'gus', getUserId: a.getUserId })).toHaveLength(1);
      expect(Date.now() - startedAt).toBeLessThan(CALL_ROOM_READ_DEADLINE_MS / 2);

      const read = await clusterRoomSockets(a.io, ROOMS.user('gus'));
      expect(read.proven).toBe(false);
      expect(read.sockets).toHaveLength(1);
      expect(Date.now() - startedAt).toBeLessThan(CALL_ROOM_READ_DEADLINE_MS * 3);

      emptyCallRoom(a.io, 'fige');
      expect(inRoomHere(a, ROOMS.call('fige'))).toBe(0);
      expect(inRoomHere(b, ROOMS.call('fige'))).toBe(1);
    } finally {
      process.kill(redisPid, 'SIGCONT');
    }
    await until(() => inRoomHere(b, ROOMS.call('fige')) === 0);
  });
});
