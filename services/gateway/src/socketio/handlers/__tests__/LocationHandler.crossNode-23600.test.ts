/**
 * #23600 — LE RATTRAPAGE DES PARTAGES EN DIRECT TRAVERSE LES NŒUDS.
 *
 * `LocationHandler.sessions` est une `Map` d'INSTANCE : à deux nœuds,
 * `replayLiveLocationsTo` ne parcourait que la sienne, donc un pair qui ouvre
 * le fil ne voyait pas une position pourtant vivante — et ce rattrapage est le
 * SEUL qui existe, `location:live-started` n'ayant pas de variante
 * « instantané ».
 *
 * Les deux handlers de cette suite partagent une population de sockets et rien
 * d'autre : c'est la séparation des CARTES qu'on éprouve, et le double
 * SÉRIALISE les sockets distantes comme l'adaptateur le fait.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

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
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { noBlocksUserSurface } from '../../__tests__/helpers/no-blocks';
import { makeLiveLocationCluster } from './live-location-cluster-fixture';
import { readLiveLocationSessions } from '../../liveLocationDeviceRegistry';

const CONV = '507f1f77bcf86cd799439011';
const SHARER = 'user-sharer-23600';
const SHARER_SOCKET = 'socket-sharer-23600';
const JOINER = 'user-joiner-23600';
const JOINER_SOCKET = 'socket-joiner-23600';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const NOW = new Date('2026-12-13T06:00:00.000Z');

type World = ReturnType<typeof makeWorld>;

function makeWorld(options: { readonly blockedOf?: Record<string, readonly string[]> } = {}) {
  const cluster = makeLiveLocationCluster();
  const nodeA = cluster.addNode('A');
  const nodeB = cluster.addNode('B');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [JOINER, { id: JOINER, isAnonymous: false, displayName: 'Bob' }],
  ]);
  const socketToUser = new Map<string, string>([
    [SHARER_SOCKET, SHARER],
    [JOINER_SOCKET, JOINER],
  ]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  const blocked = options.blockedOf ?? {};
  const prisma = () => ({
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }) },
    user: {
      ...noBlocksUserSurface(),
      findUnique: jest.fn<any>(async ({ where }: any) => ({ blockedUserIds: blocked[where.id] ?? [] })),
      findMany: jest.fn<any>(async ({ where }: any) =>
        Object.keys(blocked)
          .filter(id => (blocked[id] ?? []).includes(where.blockedUserIds.has))
          .map(id => ({ id }))),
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
    });

  return {
    cluster,
    nodeA,
    nodeB,
    handlerA: makeHandler(nodeA),
    handlerB: makeHandler(nodeB),
  };
}

/** Le partageur ouvre son partage sur le nœud B. */
async function shareOnB(world: World, coordinates = PARIS) {
  const { socket } = world.cluster.open({
    nodeId: 'B',
    socketId: SHARER_SOCKET,
    userId: SHARER,
    conversationIds: [CONV],
  });
  await world.handlerB.handleLiveLocationStart(socket as unknown as Socket, {
    conversationId: CONV,
    ...coordinates,
    durationMinutes: 60,
  } as never);
  return socket;
}

/** L'arrivant ouvre le fil sur le nœud A, et c'est A qui le rattrape. */
async function joinOnA(world: World) {
  const { socket, direct } = world.cluster.open({
    nodeId: 'A',
    socketId: JOINER_SOCKET,
    userId: JOINER,
    conversationIds: [CONV],
  });
  await world.handlerA.replayLiveLocationsTo(socket as unknown as Socket, CONV);
  return direct;
}

describe('#23600 — un partage hébergé par un AUTRE nœud est rattrapé', () => {
  beforeEach(() => {
    mockGetConnectedUser.mockReset();
  });

  it('le nœud A rejoue le partage que le nœud B héberge', async () => {
    const world = makeWorld();
    await shareOnB(world);

    const direct = await joinOnA(world);

    expect(direct).toEqual([
      {
        event: SERVER_EVENTS.LOCATION_LIVE_STARTED,
        data: expect.objectContaining({
          conversationId: CONV,
          userId: SHARER,
          username: 'Alice',
          latitude: PARIS.latitude,
          longitude: PARIS.longitude,
          durationMinutes: 60,
        }),
      },
    ]);
  });

  it('les DATES rejouées sont des `Date`, pas les chaînes que le transport a rendues', async () => {
    const world = makeWorld();
    await shareOnB(world);

    const direct = await joinOnA(world);
    const data = direct[0].data as { startedAt: unknown; expiresAt: unknown };

    expect(data.startedAt).toBeInstanceOf(Date);
    expect(data.expiresAt).toBeInstanceOf(Date);
    expect((data.startedAt as Date).toISOString()).toBe(NOW.toISOString());
    expect((data.expiresAt as Date).getTime()).toBe(NOW.getTime() + 60 * 60 * 1000);
  });

  it('la DERNIÈRE position connue voyage, pas celle du départ', async () => {
    const world = makeWorld();
    const sharer = await shareOnB(world);
    await world.handlerB.handleLiveLocationUpdate(sharer as unknown as Socket, {
      conversationId: CONV,
      ...LYON,
    } as never);

    const direct = await joinOnA(world);

    expect(direct[0].data).toEqual(expect.objectContaining({ latitude: LYON.latitude, longitude: LYON.longitude }));
  });

  it('un partage ARRÊTÉ sur son nœud ne se rejoue plus ailleurs', async () => {
    const world = makeWorld();
    const sharer = await shareOnB(world);
    await world.handlerB.handleLiveLocationStop(sharer as unknown as Socket, { conversationId: CONV } as never);

    expect(await joinOnA(world)).toEqual([]);
  });

  it('la mort du socket du partageur retire son partage de la grappe', async () => {
    const world = makeWorld();
    await shareOnB(world);

    world.handlerB.handleSocketDisconnecting(SHARER_SOCKET);
    world.cluster.close(SHARER_SOCKET);

    expect(await joinOnA(world)).toEqual([]);
  });

  it('la CLÔTURE du fil éteint le partage pour les arrivants des autres nœuds', async () => {
    const world = makeWorld();
    await shareOnB(world);

    world.handlerB.endSessionsForClosedConversation(CONV);

    expect(await joinOnA(world)).toEqual([]);
  });

  it('LE BLOCAGE SE LIT TOUJOURS DU CÔTÉ DE L’ARRIVANT, partage distant compris', async () => {
    const world = makeWorld({ blockedOf: { [JOINER]: [SHARER] } });
    await shareOnB(world);

    expect(await joinOnA(world)).toEqual([]);
  });

  it('une lecture de grappe TOMBÉE rend exactement la liste d’AVANT le lot — la dégradation est MONOTONE', async () => {
    const world = makeWorld();
    await shareOnB(world);

    // Le nœud A ne peut plus interroger la grappe : il ne lui reste que sa
    // propre carte, qui est VIDE — le comportement d'avant #23600.
    (world.nodeA.io as { in: unknown }).in = () => ({
      fetchSockets: async () => {
        throw new Error('PUBSUB NUMSUB refused');
      },
    });

    expect(await joinOnA(world)).toEqual([]);
  });

  it('et sur un partage LOCAL, la lecture tombée ne retire RIEN', async () => {
    const world = makeWorld();
    // Cette fois le partage est hébergé par le nœud A lui-même.
    const { socket } = world.cluster.open({
      nodeId: 'A',
      socketId: SHARER_SOCKET,
      userId: SHARER,
      conversationIds: [CONV],
    });
    await world.handlerA.handleLiveLocationStart(socket as unknown as Socket, {
      conversationId: CONV,
      ...PARIS,
      durationMinutes: 60,
    } as never);

    (world.nodeA.io as { in: unknown }).in = () => ({
      fetchSockets: async () => {
        throw new Error('PUBSUB NUMSUB refused');
      },
    });

    const direct = await joinOnA(world);
    expect(direct).toHaveLength(1);
    expect(direct[0].data).toEqual(expect.objectContaining({ userId: SHARER }));
  });

  it('un partage LOCAL n’est pas rejoué DEUX fois, bien que la lecture de grappe le rende aussi', async () => {
    const world = makeWorld();
    const { socket } = world.cluster.open({
      nodeId: 'A',
      socketId: SHARER_SOCKET,
      userId: SHARER,
      conversationIds: [CONV],
    });
    await world.handlerA.handleLiveLocationStart(socket as unknown as Socket, {
      conversationId: CONV,
      ...PARIS,
      durationMinutes: 60,
    } as never);

    expect(await joinOnA(world)).toHaveLength(1);
  });

  it('le miroir du sac SUIT la carte : il porte le partage, puis plus rien', async () => {
    const world = makeWorld();
    const sharer = await shareOnB(world);

    expect(readLiveLocationSessions(sharer).map(s => s.conversationId)).toEqual([CONV]);

    await world.handlerB.handleLiveLocationStop(sharer as unknown as Socket, { conversationId: CONV } as never);
    expect(readLiveLocationSessions(sharer)).toEqual([]);
  });

  it('le miroir ne porte NI l’ensemble de blocage NI son horloge — seuls les champs SERVIS voyagent', async () => {
    const world = makeWorld({ blockedOf: { [SHARER]: ['carol-23600'] } });
    const sharer = await shareOnB(world);

    const [entry] = (sharer.data as Record<string, Array<Record<string, unknown>>>).meeshyLiveLocation;
    expect(Object.keys(entry).sort()).toEqual([
      'conversationId',
      'durationMinutes',
      'expiresAtMs',
      'latitude',
      'longitude',
      'startedAtMs',
      'userId',
      'username',
    ]);
    expect(JSON.stringify(sharer.data)).not.toContain('carol-23600');
  });
});
