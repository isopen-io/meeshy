/**
 * #21081 — la loi des cercles de la frappe traverse les NŒUDS.
 *
 * `_getBlockedSocketIdsInRoom` composait la liste des lecteurs à TAIRE depuis
 * deux cartes de PROCESSUS : l'énumération partait de `connectedUsers`,
 * l'exclusion de `userSockets`. Le dépôt écrit lui-même la portée de ces
 * cartes (`socket-helpers.ts` : « un compte connecté à un autre nœud n'y a pas
 * d'entrée »), et l'ÉMISSION, elle, traverse les nœuds —
 * `attachSocketIORedisAdapter` est posé dès que `REDIS_URL` l'est, ce que fait
 * la production.
 *
 * Bob, qui a bloqué Alice ou qui est hors de son cercle `dm.typing` (#14107,
 * MSG-05), connecté au nœud **B** pendant qu'Alice tape sur le nœud **A** :
 * sur A il n'a d'entrée dans aucune des deux cartes, donc l'énumération ne le
 * voit pas, donc l'exclusion est VIDE — et le nœud B lui remet `typing:start`
 * avec le `userId`, le `username` et le `displayName` d'Alice. **La loi est
 * contournée par la seule topologie.**
 *
 * ## Ce que cette suite prouve, et qu'aucun double ne peut prouver
 *
 * Deux instances Socket.IO INDÉPENDANTES (deux serveurs HTTP, deux `io`, aucun
 * état de processus partagé) sur un `redis-server` RÉEL — le même patron que
 * `redis-adapter-cross-instance.test.ts`, qui prouve la fan-out ; celle-ci
 * prouve l'EXCLUSION à travers elle. Un double d'`io` ne pourrait pas : il
 * rendrait l'exclusion que le code lui demande, et la question est justement
 * de savoir si l'adaptateur la fait respecter chez le VOISIN.
 *
 * Le témoin de CONTRÔLE (Carol, sur le même nœud B, que la loi admet) est ce
 * qui le rend non vacueux : sans lui, « Bob ne reçoit rien » serait aussi vrai
 * d'une diffusion qui n'atteint personne.
 *
 * Le cliquet `jest-ci-hidden-suites` interdit de faire grossir le tas des
 * suites que la CI ne joue jamais, donc elle ne peut pas vivre sous
 * `src/__tests__/integration/`.
 *
 * **Ce qu'on fait d'un `redis-server` absent n'est PAS la décision de cette
 * suite** : `describeWithRedisServer` la porte (#21126). Hors CI, elle se saute
 * en le disant. **Sous CI, elle rougit** — la CI installe le binaire depuis
 * #21126, et jusqu'à ce lot cette suite s'y sautait elle-même, laissant sa
 * propriété de sécurité gardée par personne tout en restant verte.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, jest } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { Server as HTTPServer, createServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer, type Socket as ServerSocket } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import Redis from 'ioredis';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;
const mockPairAccessAmong = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...args: unknown[]) => mockResolveParticipant(...args),
}));

jest.mock('../../../services/relations/pairAccess', () => ({
  pairAccessAmong: (...args: unknown[]) => mockPairAccessAmong(...args),
}));

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketTypingSchema: {},
}));

import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { attachSocketIORedisAdapter, type SocketIORedisAdapterHandle } from '../../redis-adapter';
import { StatusHandler } from '../StatusHandler';
import { describeWithRedisServer } from '../../../__tests__/helpers/redis-server-suite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CONV_ID = '507f1f77bcf86cd799439011';
const ALICE = '507f1f77bcf86cd799439012';
const BOB = '507f1f77bcf86cd799439013';
const CAROL = '507f1f77bcf86cd799439014';

const ALICE_ROW = { id: ALICE, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };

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

/** Un client connecté, ses rooms rejointes côté serveur, et ce qu'il a reçu. */
type Peer = {
  readonly client: ClientSocket;
  readonly serverSocket: ServerSocket;
  readonly received: unknown[];
};

/**
 * Les pairs ouverts par le test courant, fermés par `afterEach`.
 *
 * Et PAS en fin de corps de test : une assertion qui tombe saute tout ce qui
 * la suit, donc trois clients restaient connectés, donc `io.close()` du
 * démontage attendait des sockets que personne ne libérait — le ROUGE du
 * défaut sortait alors accompagné d'un « Exceeded timeout for a hook » qui a
 * l'air d'être le vrai verdict. Un témoin doit tomber en NOMMANT son défaut.
 */
const openPeers: Peer[] = [];

async function connectPeer(instance: Instance, personalRoomKey: string): Promise<Peer> {
  const serverSocketPromise = new Promise<ServerSocket>((resolve) => {
    instance.io.once('connection', (socket) => {
      void Promise.all([
        socket.join(ROOMS.user(personalRoomKey)),
        socket.join(ROOMS.conversation(CONV_ID)),
      ]).then(() => resolve(socket));
    });
  });

  const client: ClientSocket = ioClient(`http://localhost:${instance.port}`, {
    path: '/socket.io/',
    transports: ['websocket'],
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    client.on('connect', () => resolve());
    client.on('connect_error', reject);
  });

  const received: unknown[] = [];
  client.on(SERVER_EVENTS.TYPING_START, (payload: unknown) => received.push(payload));

  const serverSocket = await serverSocketPromise;
  const peer = { client, serverSocket, received };
  openPeers.push(peer);
  return peer;
}

describeWithRedisServer('#21081 — la frappe respecte la loi des cercles À TRAVERS les nœuds (Redis réel, deux instances)', () => {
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

  afterAll(async () => {
    await Promise.all([nodeA, nodeB].filter(Boolean).map(stopInstance));
    if (redisProcess) {
      redisProcess.kill('SIGKILL');
      await new Promise<void>((resolve) => redisProcess.once('exit', () => resolve()));
    }
  }, 15000);

  afterEach(async () => {
    while (openPeers.length > 0) openPeers.pop()?.client.disconnect();
    // Laisser l'adaptateur publier le nettoyage d'appartenance AVANT que la
    // suite ne ferme Redis (la raison écrite dans `stopInstance` de la suite
    // voisine : fermer les clients Redis d'abord transforme ce nettoyage en
    // commande rejetée sur une connexion morte).
    await sleep(100);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: ALICE, isAnonymous: false, socketId: 'alice-socket', language: 'fr', resolvedLanguages: ['fr'] },
      realUserId: ALICE,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-alice', userId: ALICE, isAnonymous: false, displayName: 'Alice',
    });
    // La loi MSG-05 : Bob est REFUSÉ, Carol est admise. Mockée parce que la
    // question de cette suite n'est pas « la loi juge-t-elle juste ? » (c'est
    // celle de `pairAccess`) mais « son verdict atteint-il le nœud voisin ? ».
    mockPairAccessAmong.mockResolvedValue(
      new Map([
        [BOB, { allowed: false }],
        [CAROL, { allowed: true }],
      ]),
    );
  });

  it('ne remet AUCUN typing:start au lecteur refusé connecté sur l’AUTRE nœud, et le remet à celui que la loi admet', async () => {
    const alice = await connectPeer(nodeA, ALICE);
    const bob = await connectPeer(nodeB, BOB);
    const carol = await connectPeer(nodeB, CAROL);
    // L'adaptateur publie l'appartenance aux rooms par Redis : laisser un
    // battement avant d'interroger la room depuis le nœud A.
    await sleep(300);

    // Les cartes de PROCESSUS du nœud A : Alice SEULE y figure. C'est le fait
    // de production que la suite reproduit — Bob et Carol sont connectés
    // ailleurs, donc invisibles à tout ce que ce nœud tient en mémoire.
    const connectedUsers = new Map([[ALICE, {
      id: ALICE, socketId: alice.serverSocket.id, isAnonymous: false, language: 'fr', resolvedLanguages: ['fr'],
    }]]);

    const handler = new StatusHandler({
      io: nodeA.io,
      prisma: {
        conversation: { findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'conv' }) },
        participant: {
          findUnique: jest.fn<any>().mockResolvedValue(null),
          findMany: jest.fn<any>().mockResolvedValue([{ userId: ALICE }, { userId: BOB }, { userId: CAROL }]),
        },
        user: {
          findUnique: jest.fn<any>().mockResolvedValue(ALICE_ROW),
          findMany: jest.fn<any>().mockResolvedValue([]),
        },
      } as any,
      statusService: { updateLastSeen: jest.fn() } as any,
      privacyPreferencesService: { shouldShowTypingIndicator: jest.fn<any>().mockResolvedValue(true) } as any,
      connectedUsers: connectedUsers as any,
      socketToUser: new Map([[alice.serverSocket.id, ALICE]]),
      userSockets: new Map([[ALICE, new Set([alice.serverSocket.id])]]),
    });

    await handler.handleTypingStart(alice.serverSocket as any, { conversationId: CONV_ID });
    // La remise traverse Redis : attendre franchement plus que l'aller-retour.
    await sleep(600);

    expect(carol.received).toHaveLength(1);
    expect(carol.received[0]).toEqual(expect.objectContaining({ userId: ALICE, conversationId: CONV_ID, isTyping: true }));
    expect(bob.received).toEqual([]);

    handler.destroy();
  }, 30000);

  /**
   * #16800 — le MÉCANISME, prouvé dans les deux sens, pour les QUATRE familles
   * d'un coup.
   *
   * L'issue nomme trois exclusions de blocage du salon (frappe, regard,
   * position en direct) et demande « un témoin qui simule DEUX adaptateurs […]
   * et prouve qu'un pair bloqué attaché au second nœud ne reçoit aucune des
   * annonces des trois familles ». Elle énumère aussi les deux formes
   * possibles, et tranche : « exclure par IDENTITÉ […] un `room`-par-compte »
   * est « la seule qui soit réellement sans état ».
   *
   * Le témoin de tête prouve la famille FRAPPE de bout en bout, à travers son
   * handler. Celui-ci prouve ce dont les quatre dépendent désormais, sans
   * passer par aucune : qu'une room personnelle exclut un socket DISTANT, et
   * qu'un `socket.id` de ce nœud ne peut pas. La seconde moitié est le
   * CONTRÔLE, et c'est elle qui fait du lot une correction plutôt qu'une
   * réécriture — sans elle, « Bob ne reçoit rien » ne dirait pas pourquoi la
   * forme d'avant échouait.
   *
   * La QUATRIÈME famille n'est pas dans #16800 : la diffusion de présence
   * (`user:status`, `MeeshySocketIOManager._broadcastUserStatus`) composait son
   * exclusion depuis la même carte, et l'énumération de trois handlers ne
   * l'atteignait pas — son site n'est pas un handler.
   */
  it('une ROOM PERSONNELLE exclut un socket distant ; un socket.id local ne peut pas (le mécanisme des quatre familles)', async () => {
    const bob = await connectPeer(nodeB, BOB);
    const carol = await connectPeer(nodeB, CAROL);
    const alice = await connectPeer(nodeA, ALICE);
    await sleep(300);

    const room = ROOMS.conversation(CONV_ID);

    // 1. L'EXCLUSION PAR ROOM — la forme que ce lot adopte.
    nodeA.io.to(room).except(ROOMS.user(BOB)).emit(SERVER_EVENTS.TYPING_START, {
      userId: ALICE, username: 'alice', displayName: 'Alice', conversationId: CONV_ID, isTyping: true,
    });
    await sleep(500);

    expect(bob.received).toEqual([]);
    expect(carol.received).toHaveLength(1);
    // Alice reçoit : l'émission part du SERVEUR (`io.to`), qui n'exclut pas sa
    // socket comme le ferait `socket.to`. Les deux étapes se mesurent donc sur
    // des compteurs REMIS À ZÉRO — sans quoi l'étape 2 lit le reliquat de la 1
    // et l'assertion porte sur autre chose que ce qu'elle nomme.
    expect(alice.received).toHaveLength(1);
    [alice, bob, carol].forEach((peer) => { peer.received.length = 0; });

    // 2. LE CONTRÔLE — l'exclusion par `socket.id` tel que le nœud A peut le
    //    nommer. Le nœud A ne connaît AUCUNE socket de Bob : c'est exactement
    //    ce que `userSockets` lui rendait, un ensemble vide, donc une
    //    exclusion vide. Alice est ici la seule socket qu'il puisse nommer.
    nodeA.io.to(room).except(alice.serverSocket.id).emit(SERVER_EVENTS.TYPING_START, {
      userId: ALICE, username: 'alice', displayName: 'Alice', conversationId: CONV_ID, isTyping: true,
    });
    await sleep(500);

    // Bob reçoit : nommer la socket d'Alice n'a aucun effet sur un nœud qui ne
    // la porte pas, et le nœud A ne pouvait nommer AUCUNE socket de Bob.
    expect(bob.received).toHaveLength(1);
    expect(carol.received).toHaveLength(1);
    // Et l'exclusion par socket.id fonctionne LÀ OÙ la socket vit : c'est ce
    // qui rend la forme d'avant crédible, et insuffisante.
    expect(alice.received).toEqual([]);
  }, 30000);
});
