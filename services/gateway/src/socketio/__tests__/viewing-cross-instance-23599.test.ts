/**
 * #23599 — LE SAC D'UNE SOCKET TRAVERSE LA GRAPPE, ET IL TRAVERSE
 * `JSON.stringify`. Prouvé contre un VRAI `redis-server` et deux instances
 * Socket.IO INDÉPENDANTES.
 *
 * Aucun double ne peut rendre ce verdict : la propriété n'est pas dans notre
 * code, elle est dans `@socket.io/redis-adapter`, qui répond à `FETCH_SOCKETS`
 * par `JSON.stringify({ id, handshake, rooms: [...socket.rooms], data })`. Un
 * `Set` rangé dans ce sac arrive donc `{}` — présent, tronqué, MUET — et c'est
 * la raison, la SEULE, pour laquelle le registre est un TABLEAU.
 *
 * Son voisin `SOCKET_REACHABILITY` range un `ReadonlySet` dans ce même sac,
 * correctement, parce que `liveSocketsOf` ne lit que le namespace local : **la
 * forme sérialisable d'une donnée de `socket.data` dépend de qui la LIT, pas de
 * qui l'écrit.** Ce témoin existe pour que cette phrase soit vérifiée plutôt
 * que crue.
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
import { clusterViewersOf, noteViewing, SOCKET_VIEWING, viewingPeerDevices } from '../viewingDeviceRegistry';
import { describeWithRedisServer } from '../../__tests__/helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CONV = 'conv-23599';
const ALICE = 'alice-23599';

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
  // écrit du ménage de rooms à chaque déconnexion, et couper Redis avant ce
  // ménage en ferait une commande rejetée que personne n'attend.
  await new Promise<void>((resolve) => instance.httpServer.close(() => resolve()));
  instance.io.close();
  await instance.adapterHandle.close();
}

describeWithRedisServer('#23599 — le registre des regards traverse la grappe (vrai Redis)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redisUrl: string;
  let instanceA: Instance;
  let instanceB: Instance;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    const redisPort = 20000 + Math.floor(Math.random() * 10000);
    redisUrl = `redis://127.0.0.1:${redisPort}`;
    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' },
    );

    await new Promise<void>((resolve, reject) => {
      // On écoute `ready`, pas la promesse de `.connect()` : avec un
      // `retryStrategy`, ioredis continue de se reconnecter en arrière-plan
      // après que la PREMIÈRE tentative a déjà settle.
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

  const connectTo = (instance: Instance) =>
    new Promise<void>((resolve, reject) => {
      instance.io.once('connection', (socket) => {
        void socket.join(ROOMS.user(ALICE));
        void socket.join(ROOMS.conversation(CONV));
        noteViewing(socket, CONV);
        resolve();
      });
      const client = ioClient(`http://127.0.0.1:${instance.port}`, { path: '/socket.io/', transports: ['websocket'] });
      clients.push(client);
      client.on('connect_error', reject);
    });

  it('le nœud VOISIN nomme un lecteur qu’il n’héberge pas', async () => {
    await connectTo(instanceA);

    // La question est posée depuis l'instance B, qui n'a jamais vu cette
    // socket : seul l'adaptateur peut la lui rendre, avec son sac.
    const viewers = await clusterViewersOf({
      io: instanceB.io as never,
      conversationId: CONV,
      onError: (error) => {
        throw error;
      },
    });
    expect(viewers.kind).toBe('viewers');
    expect([...(viewers as { userIds: ReadonlySet<string> }).userIds]).toEqual([ALICE]);
  }, 20000);

  it('un `Set` dans le sac arrive MUET par ce même transport — la raison du TABLEAU', async () => {
    // La socket est déjà connectée à A par le témoin précédent ; on remplace
    // son registre par la forme NAÏVE, celle qu'un lot voisin écrirait en
    // copiant `SOCKET_REACHABILITY`.
    const [local] = await instanceA.io.in(ROOMS.conversation(CONV)).fetchSockets();
    (local.data as Record<string, unknown>)[SOCKET_VIEWING] = new Set([CONV]);

    const vuDeB = await clusterViewersOf({
      io: instanceB.io as never,
      conversationId: CONV,
      onError: (error) => {
        throw error;
      },
    });
    expect([...(vuDeB as { userIds: ReadonlySet<string> }).userIds]).toEqual([]);

    // Et il n'est pas muet CHEZ LUI : la lecture locale ne sérialise rien, donc
    // le piège est invisible au nœud qui écrit. C'est tout l'écart entre cette
    // donnée et sa jumelle de la joignabilité.
    expect(local.data[SOCKET_VIEWING] instanceof Set).toBe(true);

    (local.data as Record<string, unknown>)[SOCKET_VIEWING] = [CONV];
  }, 20000);

  it('la room PERSONNELLE rend les conversations des appareils distants', async () => {
    const peers = await viewingPeerDevices({
      io: instanceB.io as never,
      personalRoomKey: ALICE,
      exceptSocketIds: new Set(),
      onError: (error) => {
        throw error;
      },
    });
    expect(peers.kind).toBe('read');
    expect([...(peers as { conversationIds: ReadonlySet<string> }).conversationIds]).toEqual([CONV]);
  }, 20000);
});
