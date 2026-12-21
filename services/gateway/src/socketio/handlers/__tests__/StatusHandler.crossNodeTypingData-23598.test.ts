/**
 * #23598 — `socket.data` TRAVERSE l'adaptateur Redis, et un `Set` n'y
 * survivrait pas.
 *
 * ## Ce que cette suite prouve, et qu'aucun double ne peut prouver
 *
 * Le lot #23598 repose sur UNE prémisse : la réponse de l'adaptateur à
 * `fetchSockets()` porte `socket.data` des sockets des AUTRES nœuds. La suite
 * voisine (`…crossNodeTypingSuppression-23598.test.ts`) prouve la composition
 * du verdict, mais ses doubles d'`io` rendent ce qu'on leur demande : si la
 * prémisse était fausse, ils resteraient verts et la garde serait morte en
 * production — la forme exacte du défaut que #21081 a mesurée sur ce même
 * chemin, où une exclusion portée par des `socket.id` de processus ne
 * traversait pas.
 *
 * Deux instances Socket.IO INDÉPENDANTES (deux serveurs HTTP, deux `io`, aucun
 * état de processus partagé) sur un `redis-server` RÉEL — le patron de
 * `StatusHandler.crossNodeTypingAudience-21081.test.ts`.
 *
 * ## Et elle prouve la CONTRAINTE DE FORME, pas seulement le transport
 *
 * La réponse de l'adaptateur est composée par `JSON.stringify`
 * (`@socket.io/redis-adapter@8.3.0`, `dist/index.js`). Un `Set` y arrive donc
 * `{}` : PRÉSENT, tronqué, et muet. C'est pourquoi le registre de
 * `typingDeviceRegistry.ts` est un TABLEAU — et le second témoin de cette suite
 * est ce qui empêche quiconque de le « simplifier » en `Set` sur la foi de sa
 * JUMELLE du dépôt, `SOCKET_REACHABILITY`, qui en stocke un correctement parce
 * qu'elle ne se lit que LOCALEMENT.
 *
 * **Ce qu'on fait d'un `redis-server` absent n'est PAS la décision de cette
 * suite** : `describeWithRedisServer` la porte (#21126). Hors CI, elle se saute
 * en le disant ; sous CI, elle rougit.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { Server as HTTPServer, createServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import Redis from 'ioredis';

import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { attachSocketIORedisAdapter, type SocketIORedisAdapterHandle } from '../../redis-adapter';
import {
  noteTypingIn,
  readTypingConversations,
  typingPeerDevices,
  SOCKET_TYPING,
  type TypingDeviceIO,
} from '../../typingDeviceRegistry';
import { describeWithRedisServer } from '../../../__tests__/helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ALICE = '507f1f77bcf86cd799439012';
const CONV_A = '507f1f77bcf86cd799439011';
const CONV_B = '507f1f77bcf86cd799439022';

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
  if (!adapterHandle) throw new Error('attachSocketIORedisAdapter a rendu null — l’URL n’a pas été honorée');
  const port: number = await new Promise((resolve) => {
    httpServer.listen(0, () => resolve((httpServer.address() as AddressInfo).port));
  });
  return { httpServer, io, port, adapterHandle };
}

async function stopInstance(instance: Instance): Promise<void> {
  await new Promise<void>((resolve) => instance.httpServer.close(() => resolve()));
  instance.io.close();
  await instance.adapterHandle.close();
}

const openClients: ClientSocket[] = [];

/** Un appareil connecté à `instance`, dans la room personnelle d'Alice. */
async function connectDevice(instance: Instance): Promise<{ readonly serverSocketId: string; readonly write: (apply: (socket: any) => void) => void }> {
  const serverSocketPromise = new Promise<any>((resolve) => {
    instance.io.once('connection', (socket) => {
      // `join()` rend `void` sous cet adaptateur : l'envelopper (patron de la
      // suite voisine #21081) est ce qui rend l'attente valable dans les deux cas.
      void Promise.all([socket.join(ROOMS.user(ALICE))]).then(() => resolve(socket));
    });
  });
  const client: ClientSocket = ioClient(`http://localhost:${instance.port}`, {
    path: '/socket.io/',
    transports: ['websocket'],
    forceNew: true,
  });
  openClients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.on('connect', () => resolve());
    client.on('connect_error', reject);
  });
  const serverSocket = await serverSocketPromise;
  return { serverSocketId: serverSocket.id, write: (apply) => apply(serverSocket) };
}

describeWithRedisServer('#23598 — le registre de frappe d’une socket se lit depuis l’AUTRE nœud (Redis réel, deux instances)', () => {
  let redisProcess: ChildProcessWithoutNullStreams;
  let redisUrl: string;
  let nodeA: Instance;
  let nodeB: Instance;

  beforeAll(async () => {
    const redisPort = 20000 + Math.floor(Math.random() * 10000);
    redisUrl = `redis://127.0.0.1:${redisPort}`;
    redisProcess = spawn(
      'redis-server',
      ['--port', String(redisPort), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'],
      { stdio: 'pipe' },
    );

    await new Promise<void>((resolve, reject) => {
      const probe = new Redis(redisUrl, { retryStrategy: (times) => (times > 50 ? null : 100), lazyConnect: true });
      const timeout = setTimeout(() => {
        probe.disconnect();
        reject(new Error(`redis-server sur ${redisPort} n’est jamais devenu joignable`));
      }, 8000);
      probe.on('ready', () => {
        clearTimeout(timeout);
        probe.disconnect();
        resolve();
      });
      probe.on('error', () => { /* retryStrategy réessaie ; seul le timeout abandonne */ });
      probe.connect().catch(() => { /* idem — `ready` est la source de vérité */ });
    });

    [nodeA, nodeB] = await Promise.all([startInstance(redisUrl), startInstance(redisUrl)]);
    const deadline = Date.now() + 5000;
    while (!nodeA.adapterHandle.isConnected() || !nodeB.adapterHandle.isConnected()) {
      if (Date.now() > deadline) throw new Error('les clients de l’adaptateur Redis ne sont jamais devenus prêts');
      await sleep(50);
    }
  }, 30000);

  // Et PAS en fin de corps de test : une assertion qui tombe saute tout ce qui
  // la suit, donc les appareils du témoin précédent restent dans la room
  // personnelle et le suivant en compte trois au lieu d'un. Mesuré en écrivant
  // cette suite — le ROUGE sortait alors sur une cardinalité, c'est-à-dire sous
  // un verdict qui ne nomme pas son défaut.
  afterEach(async () => {
    while (openClients.length > 0) openClients.pop()?.disconnect();
    // Laisser l'adaptateur publier le nettoyage d'appartenance avant la suite.
    await sleep(150);
  });

  afterAll(async () => {
    while (openClients.length > 0) openClients.pop()?.disconnect();
    await sleep(100);
    await Promise.all([nodeA, nodeB].filter(Boolean).map(stopInstance));
    if (redisProcess) {
      redisProcess.kill('SIGKILL');
      await new Promise<void>((resolve) => redisProcess.once('exit', () => resolve()));
    }
  }, 15000);

  it('le nœud A lit les conversations que l’appareil du nœud B frappe, et s’exclut lui-même', async () => {
    const surA = await connectDevice(nodeA);
    const surB = await connectDevice(nodeB);
    // L'adaptateur publie l'appartenance aux rooms par Redis : laisser un
    // battement avant d'interroger la room depuis le nœud A.
    await sleep(300);

    surA.write((socket) => noteTypingIn(socket, CONV_A));
    surB.write((socket) => noteTypingIn(socket, CONV_B));

    const vuDepuisA = await typingPeerDevices({
      io: nodeA.io as unknown as TypingDeviceIO,
      personalRoomKey: ALICE,
      exceptSocketId: surA.serverSocketId,
      onError: (error) => { throw error; },
    });

    expect(vuDepuisA.kind).toBe('read');
    if (vuDepuisA.kind !== 'read') return;
    // CONV_B vient de l'autre nœud : c'est la prémisse du lot.
    expect(vuDepuisA.conversationIds.has(CONV_B)).toBe(true);
    // CONV_A est la frappe de la socket qui POSE la question : s'exclure
    // soi-même est ce qui permet à une rétraction de partir (sans quoi une
    // socket se verrait toujours frapper, et ne rétracterait jamais rien).
    expect(vuDepuisA.conversationIds.has(CONV_A)).toBe(false);
    expect(vuDepuisA.conversationIds.size).toBe(1);

    // Et la lecture est SYMÉTRIQUE : depuis B, c'est la frappe de A qu'on voit.
    const vuDepuisB = await typingPeerDevices({
      io: nodeB.io as unknown as TypingDeviceIO,
      personalRoomKey: ALICE,
      exceptSocketId: surB.serverSocketId,
      onError: (error) => { throw error; },
    });
    expect(vuDepuisB.kind === 'read' && vuDepuisB.conversationIds.has(CONV_A)).toBe(true);
  }, 20000);

  it('un `Set` posé dans `socket.data` arrive `{}` à l’autre nœud — le registre DOIT être un tableau', async () => {
    // Le témoin de la CONTRAINTE DE FORME. Il ne garde pas un comportement : il
    // garde la raison d'un choix, et il est ce qui rougira le jour où
    // quelqu'un alignera ce registre sur sa jumelle `SOCKET_REACHABILITY`, qui
    // stocke un `Set` sans dommage parce qu'elle ne se lit que localement.
    const surA = await connectDevice(nodeA);
    const surB = await connectDevice(nodeB);
    await sleep(300);

    surB.write((socket) => {
      socket.data = { ...(socket.data ?? {}), [SOCKET_TYPING]: new Set([CONV_B]) };
    });

    const distantes = (await (nodeA.io as any).in(ROOMS.user(ALICE)).fetchSockets())
      .filter((socket: any) => socket.id === surB.serverSocketId);
    expect(distantes).toHaveLength(1);

    // Le `Set` a bien TRAVERSÉ — la clé est là — mais il est arrivé VIDE.
    // C'est le pire des trois états possibles : ni absent (on l'aurait vu), ni
    // intact, mais présent et muet.
    expect(distantes[0].data[SOCKET_TYPING]).toEqual({});
    expect(readTypingConversations(distantes[0])).toEqual([]);

    // La même frappe, écrite par le registre du dépôt, arrive LISIBLE.
    surB.write((socket) => {
      socket.data = {};
      noteTypingIn(socket, CONV_B);
    });
    const relues = (await (nodeA.io as any).in(ROOMS.user(ALICE)).fetchSockets())
      .filter((socket: any) => socket.id === surB.serverSocketId);
    expect(readTypingConversations(relues[0])).toEqual([CONV_B]);
  }, 20000);
});
