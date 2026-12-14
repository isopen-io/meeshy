/**
 * #23880 — LES VERBES `location:live-*` D'UNE SOCKET S'APPLIQUENT DANS L'ORDRE
 * OÙ ELLE LES A ÉMIS.
 *
 * `handleLiveLocationStart` franchit SIX lectures asynchrones avant d'ouvrir sa
 * session (débit, normalisation, appartenance, admission, minorité, blocage) ;
 * `handleLiveLocationStop` n'en franchit que TROIS. Un arrêt émis APRÈS un
 * démarrage, sur la même socket, se terminait donc AVANT lui — et il ne fermait
 * rien, puisque au moment où il cherche la session, le démarrage ne l'a pas
 * encore ouverte.
 *
 * L'ordre d'ARRIVÉE est pourtant garanti : Socket.IO délivre les événements
 * d'une socket dans l'ordre d'émission. Ce qui ne l'était pas, c'est l'ordre
 * d'APPLICATION — chaque verbe partait dans sa propre course, et la plus courte
 * gagnait.
 *
 * ─── CE QUE L'INVERSION COÛTE ───────────────────────────────────────────────
 *
 * Elle laisse une session OUVERTE que personne ne suit, et c'est le symptôme de
 * #23864 : le client iOS arrête par prudence quand l'accusé du démarrage tarde
 * au-delà de 8 s, sans attendre d'accusé pour cet arrêt. L'épingle reste alors
 * figée chez les pairs jusqu'au terme serveur — **jusqu'à huit heures** — et le
 * seul `stopped` qu'ils reçoivent est parti AVANT le `started` qui la pose.
 *
 * ─── POURQUOI LA FILE EST PAR SOCKET, ET NON PAR (FIL, COMPTE) ──────────────
 *
 * Le critère de fin de l'issue dit « (conversation, compte) ». La file est par
 * SOCKET, et c'est strictement plus fort pour la propriété visée, pour une
 * raison de MÉCANIQUE et non de goût :
 *
 * 1. **Une file ne préserve l'ordre d'arrivée que si l'on y entre AVANT le
 *    premier `await`.** Le fil normalisé (`normalizeConversationId`) est
 *    asynchrone : keyer dessus obligerait à résoudre la clé dans une course,
 *    donc à laisser deux verbes entrer dans la file dans l'ordre inverse de leur
 *    arrivée. La clé doit être calculable SYNCHRONEMENT, et `socket.id` l'est.
 * 2. **Entre deux sockets, il n'y a aucun ordre d'émission à préserver** — rien
 *    ne dit laquelle a parlé la première. La course entre deux appareils d'un
 *    même compte est un AUTRE défaut, de propriété et non d'ordre (#23858,
 *    #23879), et une file ne la corrigerait pas.
 *
 * D'où le dernier témoin : deux sockets ne s'attendent pas. Une file globale, ou
 * keyée sur le compte, passerait les trois premiers témoins et ferait d'un
 * appareil lent le frein de tous les autres.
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
const SHARER = 'user-sharer-23880';
const JOINER = 'user-joiner-23880';
const PHONE = 'socket-phone-23880';
const TABLET = 'socket-tablet-23880';
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const NOW = new Date('2026-12-14T09:00:00.000Z');
/** Le plafond du verbe, et la durée du symptôme que l'issue mesure. */
const EIGHT_HOURS_MINUTES = 480;

/**
 * Le monde, avec la DERNIÈRE lecture du démarrage tenue en vol.
 *
 * `user.findMany` (la résolution du blocage) est la sixième et dernière lecture
 * de `handleLiveLocationStart` : la retenir place `_openSession` après tout ce
 * qu'une autre émission peut faire entre-temps, ce qui EST la fenêtre de
 * l'issue. Aucun `setTimeout` n'est nécessaire — l'arrêt, lui, ne franchit que
 * des lectures qui résolvent au microtask près.
 */
function makeWorld() {
  const cluster = makeLiveLocationCluster();
  const node = cluster.addNode('A');

  const connectedUsers = new Map<string, any>([
    [SHARER, { id: SHARER, isAnonymous: false, displayName: 'Alice' }],
    [JOINER, { id: JOINER, isAnonymous: false, displayName: 'Bob' }],
  ]);
  const socketToUser = new Map<string, string>([
    [PHONE, SHARER],
    [TABLET, SHARER],
    ['socket-joiner-23880', JOINER],
  ]);
  mockGetConnectedUser.mockImplementation((key: string) => {
    const user = connectedUsers.get(key);
    return user ? { user, realUserId: user.id } : null;
  });

  /** Les démarrages retenus, chacun avec le relâchement qui le reprend. */
  const held: Array<() => void> = [];
  let holdNext = false;
  const arrivals: Array<() => void> = [];

  const prisma = {
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1' }) },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ isActive: true, closedAt: null }) },
    user: {
      ...noBlocksUserSurface(),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
      findMany: jest.fn<any>(async () => {
        arrivals.shift()?.();
        // La retenue est à UN COUP : sans cela, le démarrage de la seconde
        // socket serait retenu lui aussi, et le dernier témoin attesterait la
        // retenue du harnais au lieu de l'indépendance des files.
        if (!holdNext) return [];
        holdNext = false;
        await new Promise<void>(resolve => {
          held.push(resolve);
        });
        return [];
      }),
    },
  };

  const handler = new LocationHandler({
    io: node.io as any,
    prisma: prisma as any,
    connectedUsers,
    socketToUser,
    normalizeConversationId: jest.fn<any>(async (id: string) => id),
    engagement: null,
    now: () => NOW,
    interServer: node.io as any,
  });

  return {
    cluster,
    node,
    handler,
    /** Arme la retenue du PROCHAIN démarrage qui atteint la lecture de blocage. */
    holdNextStart: () => {
      holdNext = true;
    },
    /**
     * Laisse le verbe émis en second franchir TOUTES ses lectures.
     *
     * `setImmediate` n'est pas simulé (`doNotFake`), donc y céder vide la file
     * de microtasks en entier : c'est la seule façon de placer l'arrêt au bout
     * de ses trois lectures sans compter les ticks à la main. Sans cette
     * attente, le relâchement arrivait AVANT que l'arrêt ait commencé, et les
     * trois premiers témoins passaient au vert en n'exerçant aucune course.
     */
    settleShortVerb: () => new Promise<void>(resolve => setImmediate(resolve)),
    /** Rend la main quand la lecture de blocage a été atteinte. */
    blockReadReached: () =>
      new Promise<void>(resolve => {
        arrivals.push(resolve);
      }),
    releaseAll: () => {
      holdNext = false;
      held.splice(0).forEach(resume => resume());
    },
  };
}

type World = ReturnType<typeof makeWorld>;

/** Ce que les PAIRS reçoivent de cette socket, dans l'ordre où elle l'a diffusé. */
const peerSequence = (opened: {
  readonly broadcasts: ReadonlyArray<{ room: string; event: string }>;
}) =>
  opened.broadcasts
    .filter(e => e.room === ROOMS.conversation(CONV))
    .map(e => e.event)
    .filter(
      event =>
        event === SERVER_EVENTS.LOCATION_LIVE_STARTED || event === SERVER_EVENTS.LOCATION_LIVE_STOPPED,
    );

const announcedByNode = (world: World, event: string) =>
  world.node.emissions.filter(e => e.event === event && e.room === ROOMS.conversation(CONV));

/**
 * Le démarrage LENT, puis l'arrêt, émis dans cet ordre sur la MÊME socket —
 * exactement ce que fait le client iOS quand l'accusé du démarrage tarde.
 *
 * L'arrêt est émis pendant que le démarrage est retenu : c'est la seule
 * disposition où l'inversion est observable, et elle n'a rien d'artificiel —
 * c'est la fenêtre que six lectures contre trois ouvrent à chaque partage.
 */
async function startThenStopWhileStartIsSlow(world: World) {
  const opened = world.cluster.open({
    nodeId: 'A',
    socketId: PHONE,
    userId: SHARER,
    conversationIds: [CONV],
  });
  const acks: Array<{ success: boolean; error?: string }> = [];

  const reached = world.blockReadReached();
  world.holdNextStart();
  const started = world.handler.handleLiveLocationStart(
    opened.socket as unknown as Socket,
    { conversationId: CONV, ...PARIS, durationMinutes: EIGHT_HOURS_MINUTES } as never,
    (response: any) => acks.push(response),
  );

  await reached;
  const stopped = world.handler.handleLiveLocationStop(opened.socket as unknown as Socket, {
    conversationId: CONV,
  } as never);

  // L'arrêt ne franchit que TROIS lectures, toutes résolues au microtask près :
  // lui céder la main ici le fait arriver au bout AVANT que le démarrage
  // reprenne, ce qui est précisément la course que l'issue décrit.
  await world.settleShortVerb();
  world.releaseAll();
  await Promise.all([started, stopped]);
  return { opened, acks };
}

describe("#23880 — un arrêt émis après un démarrage s'applique après lui", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
    mockGetConnectedUser.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("les pairs voient le départ PUIS la fin, jamais l'inverse", async () => {
    const world = makeWorld();

    const { opened } = await startThenStopWhileStartIsSlow(world);

    // Le témoin le plus proche du symptôme : dans l'ordre inversé, le `stopped`
    // arrive AVANT le `started`, donc il ne retire rien et c'est l'épingle qui
    // reste — un client qui applique les deux dans l'ordre reçu garde la
    // position affichée.
    expect(peerSequence(opened)).toEqual([
      SERVER_EVENTS.LOCATION_LIVE_STARTED,
      SERVER_EVENTS.LOCATION_LIVE_STOPPED,
    ]);
  });

  it("aucune session ne survit à l'arrêt : le rattrapage d'un arrivant ne sert rien", async () => {
    const world = makeWorld();
    await startThenStopWhileStartIsSlow(world);

    const { socket, direct } = world.cluster.open({
      nodeId: 'A',
      socketId: 'socket-joiner-23880',
      userId: JOINER,
      conversationIds: [CONV],
    });
    await world.handler.replayLiveLocationsTo(socket as unknown as Socket, CONV);

    expect(direct.filter(e => e.event === SERVER_EVENTS.LOCATION_LIVE_STARTED)).toEqual([]);
  });

  it("et HUIT HEURES plus tard, aucune minuterie n'annonce la fin d'un partage déjà arrêté", async () => {
    const world = makeWorld();
    await startThenStopWhileStartIsSlow(world);

    jest.advanceTimersByTime(EIGHT_HOURS_MINUTES * 60_000 + 1_000);

    // La session orpheline n'avait pas d'autre fin de vie que sa minuterie :
    // c'est elle qui, chez les pairs, retirait au bout de huit heures une
    // épingle que l'utilisateur croyait avoir retirée tout de suite.
    expect(announcedByNode(world, SERVER_EVENTS.LOCATION_LIVE_STOPPED)).toEqual([]);
  });

  it("deux sockets ne s'attendent pas : la file est par socket, pas par compte", async () => {
    const world = makeWorld();
    const phone = world.cluster.open({
      nodeId: 'A',
      socketId: PHONE,
      userId: SHARER,
      conversationIds: [CONV],
    });
    const tablet = world.cluster.open({
      nodeId: 'A',
      socketId: TABLET,
      userId: SHARER,
      conversationIds: [CONV],
    });

    // Le téléphone est retenu sur sa lecture de blocage, et ne sera JAMAIS
    // relâché avant que la tablette ait fini. Sous une file globale ou keyée sur
    // le compte, le démarrage de la tablette n'arriverait jamais à sa lecture.
    const reached = world.blockReadReached();
    world.holdNextStart();
    const slow = world.handler.handleLiveLocationStart(
      phone.socket as unknown as Socket,
      { conversationId: CONV, ...PARIS, durationMinutes: 60 } as never,
      () => undefined,
    );
    await reached;

    const acks: Array<{ success: boolean }> = [];
    await world.handler.handleLiveLocationStart(
      tablet.socket as unknown as Socket,
      { conversationId: CONV, ...PARIS, durationMinutes: 60 } as never,
      (response: any) => acks.push(response),
    );

    expect(acks).toEqual([expect.objectContaining({ success: true })]);

    world.releaseAll();
    await slow;
  });
});
