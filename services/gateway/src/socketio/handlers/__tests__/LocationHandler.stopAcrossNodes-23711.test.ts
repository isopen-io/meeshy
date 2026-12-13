/**
 * #23711 — L'ARRÊT D'UN PARTAGE DE POSITION ATTEINT LE NŒUD QUI L'HÉBERGE.
 *
 * #23600 a fait traverser la grappe à la LECTURE du registre ; l'ÉCRITURE
 * restait par nœud. Les trois fins de vie qui n'arrivent pas par la socket du
 * partageur touchaient donc la carte du nœud qui reçoit le verbe, jamais celle
 * de l'hôte — et les trois coûtent DEUX choses différentes :
 *
 * - `location:live-stop` d'un SECOND appareil : la rétractation part bien à la
 *   room, donc les clients retirent l'épingle. Ce qui survit est l'entrée
 *   RÉSIDUELLE, que le rattrapage rejoue à tout arrivant depuis #23600 ;
 * - la CLÔTURE du fil et la SORTIE d'un membre : la boucle ne voit rien
 *   localement, donc il ne part AUCUNE rétractation. L'épingle reste sur une
 *   position réelle jusqu'au terme, soit jusqu'à huit heures.
 *
 * D'où un ordre en TROIS formes, et la moitié de cette suite ne mesure pas
 * l'extinction mais la différence entre elles.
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
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { noBlocksUserSurface } from '../../__tests__/helpers/no-blocks';
import { makeLiveLocationCluster } from './live-location-cluster-fixture';
import { LIVE_LOCATION_STOP_RELAY } from '../../liveLocationStopRelay';

const CONV = '507f1f77bcf86cd799439011';
/** Le salon GLOBAL : `normalizeConversationId` rend l'identifiant tel quel quand il ne résout pas. */
const GLOBAL_CONV = 'meeshy';
const SHARER = 'user-sharer-23711';
const HOST_SOCKET = 'socket-sharer-host-23711';
const SECOND_DEVICE = 'socket-sharer-second-23711';
const JOINER = 'user-joiner-23711';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const NOW = new Date('2026-12-13T08:00:00.000Z');

type World = ReturnType<typeof makeWorld>;

function makeWorld(options: { readonly channel?: 'grappe' | 'aucun' } = {}) {
  const cluster = makeLiveLocationCluster();
  const nodeA = cluster.addNode('A');
  const nodeB = cluster.addNode('B');
  const nodeC = cluster.addNode('C');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [JOINER, { id: JOINER, isAnonymous: false, displayName: 'Bob' }],
  ]);
  const socketToUser = new Map<string, string>([
    [HOST_SOCKET, SHARER],
    [SECOND_DEVICE, SHARER],
    ['socket-joiner-a', JOINER],
    ['socket-joiner-b', JOINER],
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
      // `aucun` est le comportement d'AVANT ce lot — et celui d'un déploiement
      // mono-nœud, où aucun adaptateur de grappe n'est posé.
      interServer: options.channel === 'aucun' ? null : (node.io as any),
    });

  return {
    cluster,
    nodeA,
    nodeB,
    nodeC,
    handlerA: makeHandler(nodeA),
    handlerB: makeHandler(nodeB),
    handlerC: makeHandler(nodeC),
  };
}

/** Le partage est HÉBERGÉ par le nœud B — c'est là que vit la socket qui l'a démarré. */
async function shareHostedOnB(world: World, conversationId = CONV) {
  const { socket } = world.cluster.open({
    nodeId: 'B',
    socketId: HOST_SOCKET,
    userId: SHARER,
    conversationIds: [conversationId],
  });
  await world.handlerB.handleLiveLocationStart(socket as unknown as Socket, {
    conversationId,
    ...PARIS,
    durationMinutes: 60,
  } as never);
  return socket;
}

/** Le SECOND appareil du même compte, servi par le nœud A, demande l'arrêt. */
async function stopFromSecondDeviceOnA(world: World, conversationId = CONV) {
  const { socket } = world.cluster.open({
    nodeId: 'A',
    socketId: SECOND_DEVICE,
    userId: SHARER,
    conversationIds: [conversationId],
  });
  await world.handlerA.handleLiveLocationStop(socket as unknown as Socket, { conversationId } as never);
}

/** Ce que le rattrapage d'un nœud sert à un arrivant. */
async function replayedBy(
  world: World,
  node: 'A' | 'B',
  conversationId = CONV,
): Promise<Array<{ event: string; data: unknown }>> {
  const socketId = node === 'A' ? 'socket-joiner-a' : 'socket-joiner-b';
  const { socket, direct } = world.cluster.open({ nodeId: node, socketId, userId: JOINER, conversationIds: [conversationId] });
  const handler = node === 'A' ? world.handlerA : world.handlerB;
  await handler.replayLiveLocationsTo(socket as unknown as Socket, conversationId);
  return direct;
}

const retractionsOf = (node: { emissions: Array<{ room: string; event: string; data: unknown }> }, conversationId = CONV) =>
  node.emissions.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STOPPED && e.room === ROOMS.conversation(conversationId));

describe('#23711 — l’arrêt reçu par un nœud atteint le registre de l’hôte', () => {
  beforeEach(() => {
    mockGetConnectedUser.mockReset();
  });

  it('l’arrêt venu d’un SECOND appareil retire le partage que l’autre nœud héberge', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    await stopFromSecondDeviceOnA(world);

    // Les deux nœuds, parce que le défaut se voyait par le rattrapage et que
    // le rattrapage de l'HÔTE est celui qui le voyait déjà avant #23600.
    expect(await replayedBy(world, 'A')).toEqual([]);
    expect(await replayedBy(world, 'B')).toEqual([]);
  });

  it('SANS canal — le comportement d’avant le lot — l’entrée résiduelle est rejouée par les DEUX nœuds', async () => {
    const world = makeWorld({ channel: 'aucun' });
    await shareHostedOnB(world);

    await stopFromSecondDeviceOnA(world);

    // La rétractation est bien partie à la room (les clients retirent
    // l'épingle) ; ce qui survit est l'entrée, et le rattrapage la ressuscite.
    expect(await replayedBy(world, 'A')).toEqual([
      expect.objectContaining({ event: SERVER_EVENTS.LOCATION_LIVE_STARTED }),
    ]);
    expect(await replayedBy(world, 'B')).toEqual([
      expect.objectContaining({ event: SERVER_EVENTS.LOCATION_LIVE_STARTED }),
    ]);
  });

  it('et l’hôte ne rediffuse PAS la rétractation : elle est déjà sur le fil', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    await stopFromSecondDeviceOnA(world);

    // `handleLiveLocationStop` émet depuis le socket (`socket.to`), que
    // l'adaptateur fait traverser la grappe. Un `io.to` de l'hôte annoncerait
    // une seconde fois la même fin — c'est pourquoi l'ordre a trois formes et
    // non un drapeau.
    expect(retractionsOf(world.nodeB)).toEqual([]);
    expect(retractionsOf(world.nodeA)).toEqual([]);
  });

  it('la CLÔTURE reçue par un nœud qui n’héberge rien fait DIFFUSER la rétractation par l’hôte', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    world.handlerA.endSessionsForClosedConversation(CONV);

    // Ici, à l'inverse de l'arrêt explicite, PERSONNE n'a encore rétracté :
    // la boucle du nœud A n'a vu aucune session locale.
    expect(retractionsOf(world.nodeB)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ conversationId: CONV, userId: SHARER }) }),
    ]);
    expect(await replayedBy(world, 'A')).toEqual([]);
  });

  it('SANS canal, une clôture reçue ailleurs ne rétracte RIEN et l’épingle survit', async () => {
    const world = makeWorld({ channel: 'aucun' });
    await shareHostedOnB(world);

    world.handlerA.endSessionsForClosedConversation(CONV);

    expect(retractionsOf(world.nodeB)).toEqual([]);
    expect(retractionsOf(world.nodeA)).toEqual([]);
    expect(await replayedBy(world, 'A')).toEqual([
      expect.objectContaining({ event: SERVER_EVENTS.LOCATION_LIVE_STARTED }),
    ]);
  });

  it('la SORTIE d’un membre reçue ailleurs éteint son partage chez l’hôte, rétractation comprise', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    world.handlerA.endSessionsForDepartedMember(CONV, SHARER);

    expect(retractionsOf(world.nodeB)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ conversationId: CONV, userId: SHARER }) }),
    ]);
    expect(await replayedBy(world, 'A')).toEqual([]);
  });

  it('une sortie ne touche que le partage NOMMÉ, pas les autres membres du fil', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    world.handlerA.endSessionsForDepartedMember(CONV, JOINER);

    expect(retractionsOf(world.nodeB)).toEqual([]);
    expect(await replayedBy(world, 'A')).toEqual([
      expect.objectContaining({ event: SERVER_EVENTS.LOCATION_LIVE_STARTED }),
    ]);
  });

  /**
   * UN ORDRE N'ENGENDRE PAS UN ORDRE — sur les TROIS formes.
   *
   * La première version de ce témoin ne couvrait que `stopped`, et c'est l'audit
   * adversarial du lot qui l'a mesuré : un relais posé dans `expireMember`
   * mettait **170 ordres** sur le canal avec **11 témoins verts**. Les deux
   * formes qui manquaient sont celles qui DIFFUSENT, donc celles où une boucle
   * coûte en plus des rétractations répétées.
   *
   * Et le témoin lit DEUX choses, parce qu'aucune ne subsume l'autre : le
   * NOMBRE d'ordres sur le fil (une boucle en met beaucoup) et les boucles que
   * le harnais a VUES (son `throw` est attrapé en chemin par le `try/catch` de
   * `relayLiveLocationStop` — cf. le fixture).
   */
  it.each([
    ['l’arrêt explicite', async (world: World) => stopFromSecondDeviceOnA(world), { kind: 'stopped', conversationId: CONV, userId: SHARER }],
    ['la sortie d’un membre', async (world: World) => world.handlerA.endSessionsForDepartedMember(CONV, SHARER), { kind: 'expire-member', conversationId: CONV, userId: SHARER }],
    ['la clôture du fil', async (world: World) => world.handlerA.endSessionsForClosedConversation(CONV), { kind: 'expire-conversation', conversationId: CONV }],
  ])('un ordre ne BOUCLE pas — %s', async (_forme, declencher, attendu) => {
    const world = makeWorld();
    await shareHostedOnB(world);
    const vus: unknown[] = [];
    (world.nodeC.io as any).on(LIVE_LOCATION_STOP_RELAY, (payload: unknown) => vus.push(payload));

    await declencher(world);

    // Un seul passage sur le fil : l'hôte APPLIQUE l'ordre, il ne le relaie pas.
    expect(vus).toEqual([attendu]);
    expect(world.cluster.interServerLoopsSeen()).toEqual([]);
  });

  it('un identifiant de fil qui n’est pas un ObjectId passe le canal — le salon GLOBAL', async () => {
    const world = makeWorld();
    await shareHostedOnB(world, GLOBAL_CONV);

    await stopFromSecondDeviceOnA(world, GLOBAL_CONV);

    expect(await replayedBy(world, 'A', GLOBAL_CONV)).toEqual([]);
  });

  it('un ordre MALFORMÉ est jeté, et le partage n’est pas éteint sur un doute', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    [
      { kind: 'stopped', conversationId: CONV },
      { kind: 'stopped', conversationId: CONV, userId: '' },
      { kind: 'inconnu', conversationId: CONV, userId: SHARER },
      { conversationId: CONV, userId: SHARER },
      null,
      'stop',
    ].forEach(payload => (world.nodeA.io as any).serverSideEmit(LIVE_LOCATION_STOP_RELAY, payload));

    expect(await replayedBy(world, 'A')).toEqual([
      expect.objectContaining({ event: SERVER_EVENTS.LOCATION_LIVE_STARTED }),
    ]);
  });

  it('`dispose` retire l’écoute du canal', () => {
    const world = makeWorld();
    expect(world.cluster.interServerListenerCount('B', LIVE_LOCATION_STOP_RELAY)).toBe(1);

    world.handlerB.dispose();

    expect(world.cluster.interServerListenerCount('B', LIVE_LOCATION_STOP_RELAY)).toBe(0);
  });
});
