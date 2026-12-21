/**
 * #23600 — LE REGISTRE DES PARTAGES EN DIRECT TRAVERSE LA GRAPPE, prouvé
 * contre un VRAI `redis-server` et deux instances Socket.IO INDÉPENDANTES.
 *
 * Aucun double ne peut rendre ce verdict : la propriété n'est pas dans notre
 * code, elle est dans `@socket.io/redis-adapter`, qui répond à `FETCH_SOCKETS`
 * par `JSON.stringify({ id, handshake, rooms: [...socket.rooms], data })`.
 *
 * Son aîné du regard (#23599) y a prouvé le piège du `Set`, qui arrive `{}`.
 * Celui qu'on prouve ici est la `Date`, et il est pire : elle n'arrive pas
 * vide, elle arrive en CHAÎNE ISO — une valeur qui a l'air d'une date, que tout
 * contrôle de forme laisse passer, et qui rend `false` à la comparaison de
 * vivacité sans lever. C'est la raison, la SEULE, pour laquelle le registre
 * porte des épochs.
 *
 * Qu'un `redis-server` manquant saute ou ROUGISSE n'est pas la décision de
 * cette suite : `describeWithRedisServer` en est le site unique (#21126).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { Server as HTTPServer, createServer } from 'http';
import { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import Redis from 'ioredis';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { attachSocketIORedisAdapter, type SocketIORedisAdapterHandle } from '../redis-adapter';
import {
  SOCKET_LIVE_LOCATION,
  clusterLiveLocationsOf,
  writeLiveLocationSessions,
  type LiveLocationWireSession,
} from '../liveLocationDeviceRegistry';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CONV = 'conv-23600';
const OTHER_CONV = 'conv-23600-ailleurs';
const ALICE = 'alice-23600';

const SESSION: LiveLocationWireSession = {
  conversationId: CONV,
  userId: ALICE,
  username: 'Alice',
  latitude: 48.8566,
  longitude: 2.3522,
  durationMinutes: 60,
  startedAtMs: 1_796_000_000_000,
  expiresAtMs: 1_796_003_600_000,
};

type Instance = {
  httpServer: HTTPServer;
  io: SocketIOServer;
  port: number;
  adapterHandle: SocketIORedisAdapterHandle;
};

async function startInstance(redisUrl: string): Promise<Instance> {
  const httpServer = createServer();
  const io = new SocketIOServer(httpServer, { path: '/socket.io/' });
  const adapterHandle = attachSocketIORedisAdapter(io, redisUrl);
  if (!adapterHandle) throw new Error('attachSocketIORedisAdapter returned null — the URL was not honored');
  const port: number = await new Promise((resolve) => {
    httpServer.listen(0, () => resolve((httpServer.address() as AddressInfo).port));
  });
  return { httpServer, io, port, adapterHandle };
}

async function stopInstance(instance: Instance): Promise<void> {
  // `io.close()` après la fermeture HTTP, et Redis en dernier : l'adaptateur
  // écrit du ménage de rooms à chaque déconnexion.
  await new Promise<void>((resolve) => instance.httpServer.close(() => resolve()));
  instance.io.close();
  await instance.adapterHandle.close();
}

describeWithRedisServer('#23600 — les partages en direct traversent la grappe (vrai Redis)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let instanceA: Instance;
  let instanceB: Instance;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    const redisPort = 20000 + Math.floor(Math.random() * 10000);
    const redisUrl = `redis://127.0.0.1:${redisPort}`;
    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' },
    );

    await new Promise<void>((resolve, reject) => {
      const probe = new Redis(redisUrl, { retryStrategy: (times) => (times > 50 ? null : 100), lazyConnect: true });
      const timeout = setTimeout(() => {
        probe.disconnect();
        reject(new Error(`Spawned redis-server on port ${redisPort} never became reachable`));
      }, 8000);
      probe.on('ready', () => {
        clearTimeout(timeout);
        probe.disconnect();
        resolve();
      });
      probe.on('error', () => undefined);
      probe.connect().catch(() => undefined);
    });

    [instanceA, instanceB] = await Promise.all([startInstance(redisUrl), startInstance(redisUrl)]);
    const deadline = Date.now() + 5000;
    while (!instanceA.adapterHandle.isConnected() || !instanceB.adapterHandle.isConnected()) {
      if (Date.now() > deadline) throw new Error('Redis adapter clients never became ready');
      await sleep(50);
    }
  }, 20000);

  afterAll(async () => {
    clients.forEach((client) => client.close());
    await Promise.all([stopInstance(instanceA), stopInstance(instanceB)]);
    redisProcess.kill('SIGKILL');
  }, 20000);

  const shareOn = (instance: Instance, rooms: readonly string[]) =>
    new Promise<void>((resolve, reject) => {
      instance.io.once('connection', (socket) => {
        void socket.join(ROOMS.user(ALICE));
        rooms.forEach((room) => void socket.join(room));
        writeLiveLocationSessions(socket, [SESSION]);
        resolve();
      });
      const client = ioClient(`http://127.0.0.1:${instance.port}`, { path: '/socket.io/', transports: ['websocket'] });
      clients.push(client);
      client.on('connect_error', reject);
    });

  it('le nœud VOISIN voit un partage qu’il n’héberge pas, position et termes compris', async () => {
    await shareOn(instanceA, [ROOMS.conversation(CONV)]);

    // La question est posée depuis l'instance B, qui n'a jamais vu cette
    // socket : seul l'adaptateur peut la lui rendre, avec son sac.
    const outcome = await clusterLiveLocationsOf({
      io: instanceB.io as never,
      conversationId: CONV,
      onError: (error) => {
        throw error;
      },
    });

    expect(outcome.kind).toBe('sessions');
    expect((outcome as { sessions: readonly LiveLocationWireSession[] }).sessions).toEqual([SESSION]);
  }, 20000);

  it('et la lecture est BORNÉE À LA ROOM : une autre conversation ne le voit pas', async () => {
    const outcome = await clusterLiveLocationsOf({
      io: instanceB.io as never,
      conversationId: OTHER_CONV,
      onError: (error) => {
        throw error;
      },
    });
    expect(outcome).toEqual({ kind: 'sessions', sessions: [] });
  }, 20000);

  it('une `Date` dans le sac arrive en CHAÎNE par ce transport — la raison des épochs', async () => {
    const [local] = await instanceA.io.in(ROOMS.conversation(CONV)).fetchSockets();
    // La forme NAÏVE : celle qu'on écrit en recopiant la session du handler.
    (local.data as Record<string, unknown>)[SOCKET_LIVE_LOCATION] = [
      { ...SESSION, expiresAt: new Date(SESSION.expiresAtMs), startedAt: new Date(SESSION.startedAtMs) },
    ];

    const [vuDeB] = await instanceB.io.in(ROOMS.conversation(CONV)).fetchSockets();
    const [entree] = (vuDeB.data as Record<string, Array<Record<string, unknown>>>)[SOCKET_LIVE_LOCATION];

    expect(typeof entree.expiresAt).toBe('string');
    expect(entree.expiresAt instanceof Date).toBe(false);
    // Elle ne lève pas, et elle exclut : `Date < chaîne ISO` compare un nombre
    // à `NaN`. Un filtre de vivacité écrit dessus jette TOUTE entrée distante.
    const now = new Date(SESSION.startedAtMs + 1_000);
    expect(now < (entree.expiresAt as unknown as Date)).toBe(false);

    // Chez le nœud qui ÉCRIT, rien ne se voit : la lecture locale ne sérialise
    // pas. C'est tout l'écart, et c'est pourquoi un double mono-nœud ne peut
    // pas rendre ce verdict.
    expect((local.data as Record<string, Array<Record<string, unknown>>>)[SOCKET_LIVE_LOCATION][0].expiresAt)
      .toBeInstanceOf(Date);

    writeLiveLocationSessions(local as never, [SESSION]);
  }, 20000);

  it('une socket DISPARUE ne partage plus rien : l’adaptateur ne la rend pas', async () => {
    clients.forEach((client) => client.close());
    // L'adaptateur retire la socket de ses rooms au `disconnect` ; on attend
    // que la grappe l'ait vu plutôt que de le supposer.
    const deadline = Date.now() + 5000;
    for (;;) {
      const outcome = await clusterLiveLocationsOf({
        io: instanceB.io as never,
        conversationId: CONV,
        onError: (error) => {
          throw error;
        },
      });
      if ((outcome as { sessions: readonly LiveLocationWireSession[] }).sessions.length === 0) break;
      if (Date.now() > deadline) throw new Error('la socket fermée était encore rendue par la grappe');
      await sleep(50);
    }
  }, 20000);
});
