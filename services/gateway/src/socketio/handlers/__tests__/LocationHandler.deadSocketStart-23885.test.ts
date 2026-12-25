/**
 * #23885 — UNE SESSION DE PARTAGE EN DIRECT NE S'OUVRE PAS SUR UNE SOCKET MORTE.
 *
 * `handleLiveLocationStart` franchit SIX lectures asynchrones avant d'ouvrir sa
 * session (débit, normalisation, appartenance, admission, minorité, blocage),
 * et `handleSocketDisconnecting` est **synchrone** : il se déclenche sur
 * `disconnecting`, la dernière fenêtre où la socket est encore dans ses rooms.
 *
 * Une socket qui meurt PENDANT ces lectures a donc déjà été ramassée quand le
 * verbe revient — et la session qu'il ouvre ensuite n'appartient plus à
 * personne. Aucune déconnexion ne la retirera : son unique fin de vie est sa
 * MINUTERIE, c'est-à-dire **jusqu'à huit heures de position FIGÉE** chez les
 * pairs, qui est exactement le symptôme de l'issue.
 *
 * ─── Ce que cette suite prouve, et dans quel ORDRE ───────────────────────────
 *
 * Quatre propriétés, et la quatrième est la seule qui mesure le SYMPTÔME plutôt
 * que la garde : les trois premières disent « rien ne s'est ouvert », la
 * dernière dit « et rien ne s'annonce huit heures plus tard ». Un correctif qui
 * refuserait l'ACK en laissant l'entrée dans la carte passerait les trois
 * premières.
 *
 * ─── Pourquoi la garde est posée AVANT l'ordre de préemption ─────────────────
 *
 * Le `stopped` relayé par le démarrage ferme la paire `(fil, compte)` sur toute
 * la grappe (#23721). Refuser APRÈS l'avoir émis aurait coupé le partage VIVANT
 * d'un second appareil sans rien ouvrir à la place — un défaut PIRE que celui
 * qu'on ferme. Le dernier témoin l'exerce avec deux appareils.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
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
const SHARER = 'user-sharer-23885';
const JOINER = 'user-joiner-23885';
const DYING = 'socket-dying-23885';
const SECOND_DEVICE = 'socket-second-device-23885';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const NOW = new Date('2026-12-14T09:00:00.000Z');
/** Le plafond du verbe, et la durée du symptôme que l'issue mesure. */
const EIGHT_HOURS_MINUTES = 480;

/**
 * Le monde, avec UNE lecture tenue EN VOL.
 *
 * `user.findMany` est la dernière lecture du verbe (la résolution du blocage) :
 * la retenir place le reste du démarrage après la mort de la socket, ce qui EST
 * la fenêtre de l'issue. La retenir plus TÔT ne prouverait rien de plus — ce
 * qui compte est que `registry.open` soit atteint sur une socket déjà ramassée.
 */
function makeWorld() {
  const cluster = makeLiveLocationCluster();
  const node = cluster.addNode('A');
  // Un SECOND nœud, et il n'est pas décoratif : l'ordre de préemption voyage par
  // `serverSideEmit`, et un émetteur ne se sert jamais LUI-MÊME. Sur un nœud
  // unique, déplacer la garde après cet ordre n'a donc aucun effet observable —
  // mesuré : les six témoins restaient verts. La propriété « la garde est posée
  // AVANT la préemption » n'existe qu'entre deux nœuds.
  const nodeB = cluster.addNode('B');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [JOINER, { id: JOINER, isAnonymous: false, displayName: 'Bob' }],
  ]);
  const socketToUser = new Map<string, string>([
    [DYING, SHARER],
    [SECOND_DEVICE, SHARER],
    ['socket-joiner-23885', JOINER],
  ]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  let releaseBlockRead: (() => void) | null = null;
  const blockReadReached = { resolve: (): void => undefined };
  const reached = new Promise<void>(resolve => {
    blockReadReached.resolve = resolve;
  });

  const prisma = {
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }) },
    user: withBlockRawRead({
      ...noBlocksUserSurface(),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
      findMany: jest.fn<any>(async () => {
        blockReadReached.resolve();
        if (releaseBlockRead === null) return [];
        await new Promise<void>(resolve => {
          releaseBlockRead = resolve;
        });
        return [];
      }),
    }),
  };

  const handlerOf = (host: typeof node) =>
    new LocationHandler({
      io: host.io as any,
      prisma: prisma as any,
      connectedUsers,
      socketToUser,
      normalizeConversationId: jest.fn<any>(async (id: string) => id),
      engagement: null,
      now: () => NOW,
      interServer: host.io as any,
    });

  const handler = handlerOf(node);

  return {
    cluster,
    node,
    nodeB,
    handler,
    handlerB: handlerOf(nodeB),
    /** Arme la retenue : la prochaine lecture de blocage attendra. */
    holdBlockRead: () => {
      releaseBlockRead = () => undefined;
    },
    blockReadReached: () => reached,
    release: () => {
      const resume = releaseBlockRead;
      releaseBlockRead = null;
      resume?.();
    },
  };
}

type World = ReturnType<typeof makeWorld>;

/**
 * Les annonces faites à la room du fil — et il y a DEUX collecteurs, pas un.
 *
 * `started` part par `socket.to(room)` (le partageur ne reçoit pas son propre
 * écho), donc il atterrit dans le sac de la SOCKET ; `stopped` part par
 * `io.to(room)`, donc dans celui du NŒUD. Le premier jet de cette suite lisait
 * le nœud pour les deux : le témoin de l'annonce ne pouvait pas tomber, et il
 * est resté VERT sous la mutation qui désarme la garde.
 */
const announcedByNode = (world: World, event: string) =>
  world.node.emissions.filter(e => e.event === event && e.room === ROOMS.conversation(CONV));

const announcedBySocket = (
  opened: { readonly broadcasts: ReadonlyArray<{ room: string; event: string }> },
  event: string,
) => opened.broadcasts.filter(e => e.event === event && e.room === ROOMS.conversation(CONV));

/**
 * Le démarrage dont les lectures se terminent APRÈS la mort de la socket —
 * exactement la fenêtre de l'issue, jouée sans `setTimeout` : la retenue est
 * levée une fois la socket ramassée.
 */
async function startWhileSocketDies(world: World, options: { readonly socketId?: string } = {}) {
  const socketId = options.socketId ?? DYING;
  const opened = world.cluster.open({ nodeId: 'A', socketId, userId: SHARER, conversationIds: [CONV] });
  const acks: Array<{ success: boolean; error?: string }> = [];

  world.holdBlockRead();
  const started = world.handler.handleLiveLocationStart(
    opened.socket as unknown as Socket,
    { conversationId: CONV, ...PARIS, durationMinutes: EIGHT_HOURS_MINUTES } as never,
    (response: any) => acks.push(response),
  );

  // On attend que le verbe soit ARRIVÉ à sa dernière lecture avant de tuer la
  // socket : tuer plus tôt le ferait refuser par une garde d'AMONT, et le témoin
  // attesterait une autre propriété que la sienne.
  await world.blockReadReached();
  // La mort, dans son ordre réel : `disconnecting` d'abord (synchrone, c'est lui
  // qui ramasse les sessions de cette socket), puis la sortie de l'adaptateur.
  world.handler.handleSocketDisconnecting(socketId);
  world.cluster.close(socketId);
  world.release();

  await started;
  return { opened, acks };
}

describe("#23885 — un démarrage n'ouvre pas de session sur une socket morte", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
    mockGetConnectedUser.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("l'épingle n'est jamais annoncée aux pairs", async () => {
    const world = makeWorld();

    const { opened } = await startWhileSocketDies(world);

    expect(announcedBySocket(opened, SERVER_EVENTS.LOCATION_LIVE_STARTED)).toEqual([]);
  });

  it("le verbe REFUSE, et son ACK le dit", async () => {
    const world = makeWorld();

    const { acks } = await startWhileSocketDies(world);

    expect(acks).toHaveLength(1);
    expect(acks[0].success).toBe(false);
  });

  it("le rattrapage d'un arrivant ne sert AUCUNE épingle", async () => {
    const world = makeWorld();
    await startWhileSocketDies(world);

    const { socket, direct } = world.cluster.open({
      nodeId: 'A',
      socketId: 'socket-joiner-23885',
      userId: JOINER,
      conversationIds: [CONV],
    });
    await world.handler.replayLiveLocationsTo(socket as unknown as Socket, CONV);

    expect(direct.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STARTED)).toEqual([]);
  });

  it("et HUIT HEURES plus tard, aucune minuterie n'annonce la fin d'un partage qui n'a jamais existé", async () => {
    const world = makeWorld();
    await startWhileSocketDies(world);

    jest.advanceTimersByTime(EIGHT_HOURS_MINUTES * 60_000 + 1_000);

    // C'est LE témoin du symptôme : l'entrée orpheline n'avait pas d'autre fin
    // de vie que ce `stopped`, et c'est lui qui, chez les pairs, retirait au
    // bout de huit heures une épingle figée depuis le début.
    expect(announcedByNode(world, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([]);
  });

  it("une socket qui ne DIT RIEN est refusée : la garde est fail-closed", async () => {
    const world = makeWorld();
    const opened = world.cluster.open({
      nodeId: 'A',
      socketId: DYING,
      userId: SHARER,
      conversationIds: [CONV],
    });
    // Le double est amputé exprès — c'est la seule mutation qui DISTINGUE
    // `connected !== true` (fail-closed) de `connected === false` (fail-open),
    // les deux rendant le même verdict sur une socket qui déclare.
    delete (opened.socket as unknown as Record<string, unknown>).connected;
    const acks: Array<{ success: boolean }> = [];

    await world.handler.handleLiveLocationStart(
      opened.socket as unknown as Socket,
      { conversationId: CONV, ...PARIS, durationMinutes: 60 } as never,
      (response: any) => acks.push(response),
    );

    // Ce témoin gèle une politique tournée vers les HARNAIS, et sa limite
    // s'écrit : en production `connected` est toujours posé, donc il ne décrit
    // aucun état atteignable. Sa valeur est d'être le FIL DE DÉCLENCHEMENT que
    // `location-local-sockets.ts` annonce — le jour où quelqu'un écrit un
    // dix-neuvième harnais sans le champ, c'est lui qui l'oblige à voir que la
    // garde ne s'exerce plus, au lieu de la laisser disparaître sous un vert.
    expect(acks).toEqual([expect.objectContaining({ success: false })]);
    expect(announcedBySocket(opened, SERVER_EVENTS.LOCATION_LIVE_STARTED)).toEqual([]);
  });

  it("le partage VIVANT d'un second appareil, hébergé AILLEURS, survit au démarrage refusé", async () => {
    const world = makeWorld();
    // L'appareil 2 partage depuis le nœud B. C'est la seule disposition où
    // l'ordre de préemption émis par A l'atteint : un émetteur ne se sert pas
    // lui-même, donc sur un nœud unique la propriété est INOBSERVABLE.
    const live = world.cluster.open({
      nodeId: 'B',
      socketId: SECOND_DEVICE,
      userId: SHARER,
      conversationIds: [CONV],
    });
    await world.handlerB.handleLiveLocationStart(live.socket as unknown as Socket, {
      conversationId: CONV, ...LYON, durationMinutes: 60,
    } as never);

    await startWhileSocketDies(world);

    // Le `stopped` relayé par un démarrage ferme la paire `(fil, compte)` sur
    // TOUTE la grappe (#23721). L'émettre pour un démarrage qu'on va refuser
    // retirerait ce partage-ci — un défaut PIRE que celui qu'on ferme, puisqu'il
    // éteint une épingle vivante au lieu d'en laisser une figée.
    const { socket, direct } = world.cluster.open({
      nodeId: 'B',
      socketId: 'socket-joiner-23885',
      userId: JOINER,
      conversationIds: [CONV],
    });
    await world.handlerB.replayLiveLocationsTo(socket as unknown as Socket, CONV);
    const servies = direct.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STARTED);

    expect(servies).toHaveLength(1);
    expect(servies[0].data).toMatchObject({ latitude: LYON.latitude, longitude: LYON.longitude });
  });
});
