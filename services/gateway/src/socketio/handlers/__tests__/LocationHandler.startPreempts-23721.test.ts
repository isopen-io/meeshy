/**
 * #23721 — UN DÉMARRAGE PRÉEMPTE LE PARTAGE DU MÊME COMPTE HÉBERGÉ AILLEURS.
 *
 * `registry.open` appelle déjà `registry.closeSilently(key)` avant d'écrire, et son
 * commentaire décrit EXACTEMENT ce défaut : « un redémarrage remplace la session
 * précédente : sa minuterie doit mourir avec elle, sinon l'ancien terme
 * retirerait le NOUVEAU partage ». Les deux ne touchaient que la carte
 * d'INSTANCE, donc la préemption s'arrêtait au nœud du second appareil.
 *
 * C'est le jumeau de #23711 côté DÉPART, et il coûte DEUX choses distinctes, que
 * cette suite sépare.
 *
 * ─── LA PREMIÈRE N'EST PAS CELLE QUE L'ISSUE DÉCRIT ─────────────────────────
 *
 * #23721 annonce « un arrivant reçoit DEUX `location:live-started` pour le même
 * `userId`, et l'ordre dépend de celui que `fetchSockets()` rend — donc non
 * déterministe ». **Mesuré : faux sur une grappe à deux nœuds.**
 * `LiveLocationReplay._liveSessionsOf` DÉDOUBLONNE par `userId` et pose le LOCAL
 * d'abord, avec sa raison écrite sur place — « le premier gagne, et le local est
 * posé d'abord […] sans cette clé, un partage local serait rejoué deux fois ».
 *
 * Le défaut réel est donc PLUS NET, et pire à sa façon : **l'épingle qu'un
 * arrivant voit dépend du NŒUD QUI LE SERT**, et le nœud qui héberge l'entrée
 * PÉRIMÉE sert la position figée — déterministement, parce que le local gagne.
 * La non-détermination que l'issue décrit n'existe que sur un TROISIÈME nœud,
 * qui n'héberge ni l'une ni l'autre et prend ce que la grappe rend en premier.
 *
 * > La clé de déduplication avait été posée pour une AUTRE raison que celle-ci,
 * > et elle masque le symptôme que l'issue annonce tout en laissant vivre un
 * > symptôme voisin que l'issue ne nomme pas. Une prémisse d'issue est une
 * > affirmation : celle-ci se vérifie en lisant le résolveur, pas en le supposant.
 *
 * ─── LA SECONDE EST EXACTEMENT CELLE QUE L'ISSUE DÉCRIT ─────────────────────
 *
 * L'entrée orpheline porte sa propre MINUTERIE : à son terme elle diffuse un
 * `stopped` qui retire l'épingle du partage ENCORE VIVANT de l'appareil 2.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockGetConnectedUser = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

jest.mock('../../../utils/socket-rate-limiter.js', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter.js'),
    probes: { allowed: async () => true },
  });
});

import { LocationHandler } from '../LocationHandler';
import type { Socket } from 'socket.io';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { noBlocksUserSurface } from '../../__tests__/helpers/no-blocks';
import { makeLiveLocationCluster } from './live-location-cluster-fixture';

const CONV = '507f1f77bcf86cd799439011';
const SHARER = 'user-sharer-23721';
const JOINER = 'user-joiner-23721';
const AUTRE = 'user-autre-23721';
const DEVICE_ONE = 'socket-device-1-23721';
const DEVICE_TWO = 'socket-device-2-23721';
/** L'appareil 1 part de Paris et s'y FIGE ; l'appareil 2 part de Lyon. */
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const NOW = new Date('2026-12-13T08:00:00.000Z');

type World = ReturnType<typeof makeWorld>;

function makeWorld(options: { readonly channel?: 'grappe' | 'aucun' } = {}) {
  const cluster = makeLiveLocationCluster();
  const nodeA = cluster.addNode('A');
  const nodeB = cluster.addNode('B');
  /** Un nœud qui n'héberge RIEN : le seul où la non-détermination existait. */
  const nodeC = cluster.addNode('C');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [JOINER, { id: JOINER, isAnonymous: false, displayName: 'Bob' }],
    [AUTRE, { id: AUTRE, isAnonymous: false, displayName: 'Carol' }],
  ]);
  const socketToUser = new Map<string, string>([
    [DEVICE_ONE, SHARER],
    [DEVICE_TWO, SHARER],
    ['socket-joiner-a', JOINER],
    ['socket-joiner-b', JOINER],
    ['socket-joiner-c', JOINER],
    ['socket-autre-23721', AUTRE],
  ]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  const prisma = () => ({
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }) },
    user: {
      ...noBlocksUserSurface(),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  });

  const makeHandler = (node: typeof nodeA) =>
    new LocationHandler({
      io: node.io as any,
      prisma: prisma() as any,
      connectedUsers,
      socketToUser,
      normalizeConversationId: jest.fn<any>(async (id: string) => id),
      engagement: null,
      now: () => NOW,
      interServer: options.channel === 'aucun' ? null : (node.io as any),
    });

  return { cluster, nodeA, nodeB, nodeC, handlerA: makeHandler(nodeA), handlerB: makeHandler(nodeB), handlerC: makeHandler(nodeC) };
}

/** L'appareil 1, servi par le nœud B, démarre le partage depuis PARIS. */
async function deviceOneStartsOnB(world: World, minutes = 60) {
  const opened = world.cluster.open({ nodeId: 'B', socketId: DEVICE_ONE, userId: SHARER, conversationIds: [CONV] });
  await world.handlerB.handleLiveLocationStart(opened.socket as unknown as Socket, {
    conversationId: CONV, ...PARIS, durationMinutes: minutes,
  } as never);
  return opened;
}

/** L'appareil 2 du MÊME compte, servi par le nœud A, démarre dans le MÊME fil. */
async function deviceTwoStartsOnA(world: World) {
  const opened = world.cluster.open({ nodeId: 'A', socketId: DEVICE_TWO, userId: SHARER, conversationIds: [CONV] });
  await world.handlerA.handleLiveLocationStart(opened.socket as unknown as Socket, {
    conversationId: CONV, ...LYON, durationMinutes: 60,
  } as never);
  return opened;
}

/** Ce que le rattrapage d'un nœud sert à un arrivant. */
async function replayedBy(world: World, node: 'A' | 'B' | 'C') {
  const socketId = `socket-joiner-${node.toLowerCase()}`;
  const { socket, direct } = world.cluster.open({ nodeId: node, socketId, userId: JOINER, conversationIds: [CONV] });
  const handler = node === 'A' ? world.handlerA : node === 'B' ? world.handlerB : world.handlerC;
  await handler.replayLiveLocationsTo(socket as unknown as Socket, CONV);
  return direct.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STARTED);
}

const retractionsOf = (node: { emissions: Array<{ room: string; event: string }> }) =>
  node.emissions.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STOPPED && e.room === ROOMS.conversation(CONV));

describe('#23721 — un démarrage préempte le partage du même compte hébergé ailleurs', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(NOW);
    mockGetConnectedUser.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('le rattrapage ne sert plus QU’UNE épingle, et c’est celle de l’appareil 2', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);

    await deviceTwoStartsOnA(world);

    const servies = await replayedBy(world, 'A');
    expect(servies).toHaveLength(1);
    expect(servies[0].data).toMatchObject({ latitude: LYON.latitude, longitude: LYON.longitude });
  });

  it('l’HÔTE de l’entrée périmée sert désormais la position VIVANTE, pas la figée', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);

    await deviceTwoStartsOnA(world);

    // Le nœud B est celui qui PORTAIT l'entrée : c'est son rattrapage qui
    // rejouait la position figée, et lui seul pouvait la fermer.
    const servies = await replayedBy(world, 'B');
    expect(servies).toHaveLength(1);
    expect(servies[0].data).toMatchObject({ latitude: LYON.latitude, longitude: LYON.longitude });
  });

  it('la MINUTERIE de l’entrée préemptée meurt avec elle : son terme ne retire pas le partage vivant', async () => {
    const world = makeWorld();
    // Dix minutes pour l'appareil 1, soixante pour l'appareil 2 : au terme du
    // premier, le second est encore vivant. C'est la seule forme où « l'ancien
    // terme retire le NOUVEAU partage » soit observable.
    await deviceOneStartsOnB(world, 10);

    await deviceTwoStartsOnA(world);
    await jest.advanceTimersByTimeAsync(11 * 60 * 1000);

    expect(retractionsOf(world.nodeB)).toEqual([]);
    expect(retractionsOf(world.nodeA)).toEqual([]);
  });

  it('SANS canal, les DEUX défauts sont là — c’est le comportement d’AVANT le lot', async () => {
    const world = makeWorld({ channel: 'aucun' });
    await deviceOneStartsOnB(world, 10);

    await deviceTwoStartsOnA(world);

    // Défaut 1 — l'épingle dépend du nœud qui sert : B rend la position FIGÉE
    // de l'appareil 1, parce que le local gagne la déduplication.
    const parB = await replayedBy(world, 'B');
    expect(parB).toHaveLength(1);
    expect(parB[0].data).toMatchObject({ latitude: PARIS.latitude });

    // Défaut 2 — au terme de l'entrée périmée, un `stopped` part et retire
    // l'épingle du partage ENCORE VIVANT.
    await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
    expect(retractionsOf(world.nodeB)).toHaveLength(1);
  });

  it('la préemption est SILENCIEUSE : aucun `stopped` ne suit le `started` du démarrage', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);

    await deviceTwoStartsOnA(world);

    // Un `stopped` diffusé arriverait APRÈS le `started` de l'appareil 2 et
    // retirerait l'épingle qu'il vient de poser. La forme `stopped` du canal
    // ferme EN SILENCE pour cette raison exacte.
    expect(retractionsOf(world.nodeA)).toEqual([]);
    expect(retractionsOf(world.nodeB)).toEqual([]);
  });

  it('un démarrage n’engendre pas un ordre en cascade', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);

    await deviceTwoStartsOnA(world);
    for (let tour = 0; tour < 200; tour += 1) await Promise.resolve();

    expect(world.cluster.interServerLoopsSeen()).toEqual([]);
  });

  it('un démarrage d’un AUTRE compte ne préempte rien', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);
    const autre = world.cluster.open({ nodeId: 'A', socketId: 'socket-autre-23721', userId: AUTRE, conversationIds: [CONV] });

    await world.handlerA.handleLiveLocationStart(autre.socket as unknown as Socket, {
      conversationId: CONV, ...LYON, durationMinutes: 60,
    } as never);

    // L'arrivant doit être un TIERS : le rattrapage saute le partage de celui
    // qu'il sert (`session.userId === joinerUserId`), donc un arrivant qui est
    // lui-même l'un des deux partageurs n'en verrait jamais qu'un — et le témoin
    // passerait pour la mauvaise raison.
    expect(await replayedBy(world, 'A')).toHaveLength(2);
  });

  it('un TROISIÈME nœud, qui n’héberge ni l’une ni l’autre, ne voit plus qu’une épingle', async () => {
    const world = makeWorld();
    await deviceOneStartsOnB(world);

    await deviceTwoStartsOnA(world);

    // C'est le seul cas où la non-détermination que l'issue décrit existait
    // vraiment : un nœud sans session locale prend ce que la grappe rend en
    // premier, et la grappe rendait deux sacs.
    const parC = await replayedBy(world, 'C');
    expect(parC).toHaveLength(1);
    expect(parC[0].data).toMatchObject({ latitude: LYON.latitude });
  });
});
