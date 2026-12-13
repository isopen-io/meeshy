/**
 * #23722 — UN BLOCAGE COUPE LE PARTAGE DE POSITION HÉBERGÉ PAR UN AUTRE NŒUD.
 *
 * `cutPair` (#16794) fait deux choses, et une seule traversait la grappe :
 * poser l'exclusion dans `blockRelated` de chaque session de la paire ne
 * touchait que le nœud qui SERT LA ROUTE. Un partage hébergé ailleurs gardait
 * donc son filtre d'avant jusqu'au pas suivant — `BLOCK_SET_REFRESH_MS`, une
 * minute — et `LOCATION_LIVE_UPDATE` plafonne à 120 points par minute :
 * **jusqu'à 120 positions GPS successives servies à un compte qui vient de
 * bloquer le partageur. Une trajectoire, pas un instant.**
 *
 * CE QUE CETTE SUITE MESURE, ET QUI N'EST PAS L'EXTINCTION. Les trois formes de
 * #23711 ferment une SESSION ; celle-ci n'en ferme aucune — le partage continue
 * pour les autres membres du fil. Ce qui change est le FILTRE D'ANNONCE, et il
 * ne s'observe que sur l'audience d'un `live-update` : `socket.to(room)
 * .except(rooms)`. C'est pour cela que le fixture a reçu son membre `to`.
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
const SHARER = 'user-sharer-23722';
const BLOCKER = 'user-blocker-23722';
const BYSTANDER = 'user-bystander-23722';
const HOST_SOCKET = 'socket-sharer-host-23722';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const NOW = new Date('2026-12-13T08:00:00.000Z');

type World = ReturnType<typeof makeWorld>;

function makeWorld(options: { readonly channel?: 'grappe' | 'aucun' } = {}) {
  const cluster = makeLiveLocationCluster();
  const nodeA = cluster.addNode('A');
  const nodeB = cluster.addNode('B');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [BLOCKER, { id: BLOCKER, isAnonymous: false, displayName: 'Bob' }],
    [BYSTANDER, { id: BYSTANDER, isAnonymous: false, displayName: 'Carol' }],
  ]);
  const socketToUser = new Map<string, string>([[HOST_SOCKET, SHARER]]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  /** Aucun blocage EN BASE : seule la coupure ajoute le pair, donc elle seule peut fermer le filtre. */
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
      // `aucun` est le comportement d'AVANT ce lot, et celui d'un déploiement
      // mono-nœud : c'est le témoin de dégradation MONOTONE.
      interServer: options.channel === 'aucun' ? null : (node.io as any),
    });

  return { cluster, nodeA, nodeB, handlerA: makeHandler(nodeA), handlerB: makeHandler(nodeB) };
}

/** Le partage est HÉBERGÉ par le nœud B : c'est là que vit la socket qui l'a démarré. */
async function shareHostedOnB(world: World) {
  const opened = world.cluster.open({
    nodeId: 'B',
    socketId: HOST_SOCKET,
    userId: SHARER,
    conversationIds: [CONV],
  });
  await world.handlerB.handleLiveLocationStart(opened.socket as unknown as Socket, {
    conversationId: CONV,
    ...PARIS,
    durationMinutes: 60,
  } as never);
  return opened;
}

/** Un point de plus, émis par la socket hôte : c'est son audience qu'on mesure. */
async function pointFromHost(world: World, opened: { socket: unknown }) {
  await world.handlerB.handleLiveLocationUpdate(opened.socket as Socket, {
    conversationId: CONV,
    ...LYON,
  } as never);
}

const updatesOf = (broadcasts: ReadonlyArray<{ event: string; except: readonly string[] }>) =>
  broadcasts.filter(b => b.event === SERVER_EVENTS.LOCATION_LIVE_UPDATED);

const retractedPinsOf = (direct: ReadonlyArray<{ event: string; data: unknown }>) =>
  direct.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STOPPED);

/**
 * La QUEUE de la coupure est DÉTACHÉE par contrat (`cutPairLocally` rend
 * `void`), donc le retrait d'épingle d'un nœud qui reçoit l'ordre ne s'observe
 * qu'après avoir rendu la main à la boucle d'événements. Rien dans ce chemin ne
 * dépend d'un minuteur : deux tours suffisent, et c'est ce qui rend le témoin
 * déterministe plutôt que temporisé.
 */
const flushCutTail = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('#23722 — un blocage reçu par un nœud ferme le filtre du partage hébergé ailleurs', () => {
  beforeEach(() => {
    mockGetConnectedUser.mockReset();
  });

  it('le point SUIVANT n’atteint plus la room personnelle du bloqueur — sans attendre la minute', async () => {
    const world = makeWorld();
    const opened = await shareHostedOnB(world);

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    await pointFromHost(world, opened);

    const [update] = updatesOf(opened.broadcasts);
    expect(update).toBeDefined();
    expect(update.except).toContain(ROOMS.user(BLOCKER));
  });

  it('et il atteint toujours les AUTRES membres du fil : une coupure n’arrête pas le partage', async () => {
    const world = makeWorld();
    const opened = await shareHostedOnB(world);

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    await pointFromHost(world, opened);

    const [update] = updatesOf(opened.broadcasts);
    expect(update.except).not.toContain(ROOMS.user(BYSTANDER));
    expect(update.room).toBe(ROOMS.conversation(CONV));
  });

  it('SANS canal, le filtre reste celui d’avant — la dégradation est MONOTONE', async () => {
    const world = makeWorld({ channel: 'aucun' });
    const opened = await shareHostedOnB(world);

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    await pointFromHost(world, opened);

    // C'est le défaut que #23722 décrit, et le témoin de RANG du premier : sans
    // lui, « le bloqueur est exclu » pourrait tenir pour une raison étrangère
    // au canal.
    expect(updatesOf(opened.broadcasts)[0].except).not.toContain(ROOMS.user(BLOCKER));
  });

  it('l’épingle est retirée chez le bloqueur, pour un partage qu’il n’héberge pas', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);
    const blocker = world.cluster.open({ nodeId: 'A', socketId: 'socket-blocker-a', userId: BLOCKER, conversationIds: [CONV] });

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    await flushCutTail();

    // Le nœud A n'a AUCUNE session de cette paire : avant ce lot sa boucle ne
    // voyait rien, donc il ne partait AUCUNE rétractation — ni par lui, ni par
    // l'hôte, qui n'apprenait rien. C'est l'hôte qui la diffuse désormais, sur
    // l'ordre reçu, et elle part SUR LA SOCKET du pair (`_retractPinFrom` lit
    // sa room personnelle puis émet socket par socket) — jamais par `io.to`,
    // d'où l'assertion sur `direct` et non sur `emissions`.
    expect(retractedPinsOf(blocker.direct)).toHaveLength(1);
  });

  it('SANS canal, aucune épingle n’est retirée : l’hôte n’apprend rien', async () => {
    const world = makeWorld({ channel: 'aucun' });
    await shareHostedOnB(world);
    const blocker = world.cluster.open({ nodeId: 'A', socketId: 'socket-blocker-a', userId: BLOCKER, conversationIds: [CONV] });

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    await flushCutTail();

    expect(retractedPinsOf(blocker.direct)).toEqual([]);
  });

  it('l’ordre ne porte QUE les deux identifiants de la paire — aucune liste de blocage sur le fil', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);
    const vus: unknown[] = [];
    (world.nodeB.io as any).on(LIVE_LOCATION_STOP_RELAY, (payload: unknown) => vus.push(payload));

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });

    const coupures = vus.filter((o): o is Record<string, unknown> =>
      typeof o === 'object' && o !== null && (o as { kind?: unknown }).kind === 'block-cut');
    expect(coupures).toHaveLength(1);
    expect(Object.keys(coupures[0]).sort()).toEqual(['kind', 'userA', 'userB']);
    expect(JSON.stringify(coupures[0])).not.toContain(BYSTANDER);
  });

  it('un ordre n’engendre pas un ordre, QUEUE ASYNCHRONE COMPRISE', async () => {
    const world = makeWorld();
    await shareHostedOnB(world);

    await world.handlerA.cutPair({ userA: BLOCKER, userB: SHARER });
    // Largement plus de tours que la queue n'en demande : c'est ce qui laisse
    // un ping-pong ASYNCHRONE se construire. Un relais posé dans la queue de
    // l'effet — la seule façon de boucler ici, le verrou couvrant la part
    // synchrone — ne serait vu par aucune borne de PROFONDEUR, puisque chaque
    // aller-retour est un microtask propre.
    for (let tour = 0; tour < 200; tour += 1) await Promise.resolve();

    expect(world.cluster.interServerLoopsSeen()).toEqual([]);
  });

  it('une coupure qui ne concerne personne ici est un NO-OP, pas une erreur', async () => {
    const world = makeWorld();
    const opened = await shareHostedOnB(world);

    await world.handlerA.cutPair({ userA: 'inconnu-a', userB: 'inconnu-b' });
    await pointFromHost(world, opened);

    expect(updatesOf(opened.broadcasts)[0].except).toEqual([]);
  });
});
