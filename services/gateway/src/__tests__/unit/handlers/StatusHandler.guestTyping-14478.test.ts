/**
 * #14478 — la frappe d'un inscrit ne parvient pas à un invité de lien qu'il
 * ne connaît pas, comme un inscrit PUBLIC.
 *
 * Un lecteur invité de lien (ligne `Participant.userId` nulle, donc sans
 * compte ni cercle) occupe la room sous sa clé `Participant.id`. Le seuil
 * `dm.typing` est ACQUAINTANCE et aucun niveau n'est atteignable sans compte :
 * pour un frappeur inscrit, l'invité-lecteur est donc TOUJOURS exclu, par
 * `ROOMS.user(Participant.id)`, sur toute la grappe. Un frappeur invité de
 * lien, lui, garde la règle d'avant : blocage seul.
 *
 * Le monde évalue chaque `where` (`messaging-circle-world.ts`) : la borne
 * d'audience doit ramener les lignes d'invités (`id in boundedKeys`), sinon
 * aucun témoin ci-dessous ne peut passer.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { StatusHandler, type StatusHandlerDependencies } from '../../../socketio/handlers/StatusHandler';
import { ADULT_BIRTH, messagingWorld, type CircleLink } from '../../helpers/messaging-circle-world';

const CONV = 'cccccc0000000000000000c9';
const TYPER = '6400000000000000000000c1';
const CONNAISSANCE = '6400000000000000000000c2';
const INCONNU = '6400000000000000000000c3';
const BLOQUEUR = '6400000000000000000000c4';
const GUEST = '6500000000000000000000d1';
const GUEST2 = '6500000000000000000000d2';
const SOCKET = 'socket-typer';

type Delivery = { readonly event: string; readonly except: readonly string[] };

type Scenario = {
  readonly typerIsGuest?: boolean;
  readonly links?: readonly CircleLink[];
  readonly registeredViewers?: readonly string[];
  /** La ligne de la Connaissance porte `id === userId` : collision User/Participant. */
  readonly connaissanceIdEqualsUserId?: boolean;
  /** La première lecture des occupants de la room de conversation tombe. */
  readonly failFirstConversationFetch?: boolean;
};

function setup(scenario: Scenario = {}) {
  const typerKey = scenario.typerIsGuest ? GUEST : TYPER;
  const guestViewerKey = scenario.typerIsGuest ? GUEST2 : GUEST;
  const registeredViewers = scenario.registeredViewers ?? [CONNAISSANCE, INCONNU, BLOQUEUR];
  const occupantKeys = [typerKey, ...registeredViewers, guestViewerKey];

  const participantRow = (id: string, userId: string | null) => ({
    id,
    conversationId: CONV,
    userId,
    displayName: id,
    nickname: null,
    isActive: true,
  });

  const world = messagingWorld({
    links: scenario.links ?? [
      [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
      [TYPER, BLOQUEUR, 'FRIEND'],
    ],
    users: [TYPER, CONNAISSANCE, INCONNU, BLOQUEUR].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      username: id,
      displayName: id,
      blockedUserIds: id === BLOQUEUR ? [typerKey] : [],
    })),
    participants: [
      scenario.typerIsGuest ? participantRow(GUEST, null) : participantRow('p-typer', TYPER),
      ...registeredViewers.map((id) =>
        participantRow(scenario.connaissanceIdEqualsUserId && id === CONNAISSANCE ? CONNAISSANCE : `p-${id}`, id),
      ),
      participantRow(guestViewerKey, null),
    ],
    conversations: [{ id: CONV, identifier: 'grp', type: 'group', encryptionMode: null }],
  });

  const levels = jest.fn((...args: Parameters<typeof world.prisma.userRelation.findMany>) =>
    world.prisma.userRelation.findMany(...args),
  );
  const prisma = {
    ...world.prisma,
    userRelation: { ...world.prisma.userRelation, findMany: levels },
  };

  let conversationFetchFailed = false;
  const roomSockets = occupantKeys.map((key) => ({
    id: key === typerKey ? SOCKET : `s-${key}`,
    data: {} as Record<string, unknown>,
    rooms: new Set([key === typerKey ? SOCKET : `s-${key}`, ROOMS.user(key), ROOMS.conversation(CONV)]),
  }));
  const io = {
    in: (room: string) => ({
      fetchSockets: async () => {
        if (scenario.failFirstConversationFetch && room === ROOMS.conversation(CONV) && !conversationFetchFailed) {
          conversationFetchFailed = true;
          throw new Error('lecture des occupants tombée');
        }
        return roomSockets.filter((s) => s.rooms.has(room));
      },
    }),
  };

  const deliveries: Delivery[] = [];
  const target = (except: readonly string[]) => ({
    except: (rooms: readonly string[]) => target([...except, ...rooms]),
    emit: (event: string) => {
      deliveries.push({ event, except: [...except] });
      return true;
    },
  });
  const socket = {
    id: SOCKET,
    connected: true,
    data: {} as Record<string, unknown>,
    to: (rooms: string | readonly string[]) => target([]),
    emit: jest.fn(),
  };

  const deps: StatusHandlerDependencies = {
    io,
    prisma: prisma as never,
    statusService: { updateLastSeen: jest.fn() } as never,
    privacyPreferencesService: { shouldShowTypingIndicator: jest.fn(async () => true) } as never,
    connectedUsers: new Map([[typerKey, { id: typerKey, isAnonymous: Boolean(scenario.typerIsGuest), language: 'fr' }]]) as never,
    socketToUser: new Map([[SOCKET, typerKey]]),
    userSockets: new Map([[typerKey, new Set([SOCKET])]]),
  };
  const handler = new StatusHandler(deps);
  return {
    handler,
    socket,
    deliveries,
    levels,
    start: () => handler.handleTypingStart(socket as never, { conversationId: CONV }),
    stop: () => handler.handleTypingStop(socket as never, { conversationId: CONV }),
  };
}

const exceptedRooms = (delivery: Delivery | undefined): readonly string[] => delivery?.except ?? [];

describe('#14478 — un invité de lien ne reçoit pas la frappe d\'un inscrit', () => {
  it('exclut l\'invité-lecteur même quand tous les inscrits sont au moins Connaissance', async () => {
    const world = setup({
      links: [
        [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
        [TYPER, INCONNU, 'CLOSE'],
        [TYPER, BLOQUEUR, 'FRIEND'],
      ],
    });
    await world.start();

    expect(world.deliveries).toHaveLength(1);
    expect(world.deliveries[0]?.event).toBe('typing:start');
    // Le bloqueur reste exclu (blocage) ; l'invité, lui, par absence de cercle.
    expect([...exceptedRooms(world.deliveries[0])].sort()).toEqual(
      [ROOMS.user(GUEST), ROOMS.user(BLOQUEUR)].sort(),
    );
  });

  it('exclut l\'invité-lecteur en plus de l\'inconnu et du bloqueur', async () => {
    const world = setup();
    await world.start();

    expect(world.deliveries).toHaveLength(1);
    expect([...exceptedRooms(world.deliveries[0])].sort()).toEqual(
      [ROOMS.user(GUEST), ROOMS.user(INCONNU), ROOMS.user(BLOQUEUR)].sort(),
    );
  });

  it('exclut l\'invité-lecteur quand il est le SEUL lecteur — la borne doit ramener sa ligne', async () => {
    const world = setup({ registeredViewers: [] });
    await world.start();

    expect(world.deliveries).toHaveLength(1);
    expect(world.deliveries[0]?.event).toBe('typing:start');
    expect(exceptedRooms(world.deliveries[0])).toEqual([ROOMS.user(GUEST)]);
  });

  it('une ligne inscrite dont l\'id égale son userId n\'est pas rétrogradée en invité (userId d\'abord)', async () => {
    const world = setup({
      connaissanceIdEqualsUserId: true,
      links: [
        [TYPER, CONNAISSANCE, 'ACQUAINTANCE'],
        [TYPER, INCONNU, 'CLOSE'],
        [TYPER, BLOQUEUR, 'FRIEND'],
      ],
    });
    await world.start();

    expect(world.deliveries).toHaveLength(1);
    expect([...exceptedRooms(world.deliveries[0])].sort()).toEqual(
      [ROOMS.user(GUEST), ROOMS.user(BLOQUEUR)].sort(),
    );
  });

  it('un frappeur invité de lien garde la règle d\'avant : seul le blocage exclut, autres invités compris', async () => {
    const world = setup({ typerIsGuest: true });
    await world.start();

    expect(world.deliveries).toHaveLength(1);
    expect(world.deliveries[0]?.event).toBe('typing:start');
    // L'inconnu inscrit et l'autre invité reçoivent ; le bloqueur seul est exclu.
    expect(exceptedRooms(world.deliveries[0])).toEqual([ROOMS.user(BLOQUEUR)]);
  });
});

describe('#14478 — la rétractation suit l\'audience du début', () => {
  it('start puis stop n\'atteignent pas l\'invité-lecteur (audience mémorisée)', async () => {
    const world = setup();
    await world.start();
    await world.stop();

    expect(world.deliveries.map((d) => d.event)).toEqual(['typing:start', 'typing:stop']);
    const expected = [ROOMS.user(GUEST), ROOMS.user(INCONNU), ROOMS.user(BLOQUEUR)];
    expect([...exceptedRooms(world.deliveries[0])].sort()).toEqual([...expected].sort());
    expect([...exceptedRooms(world.deliveries[1])].sort()).toEqual([...expected].sort());
  });

  it('sans audience mémorisée (début retenu), le stop rejoue le verdict et exclut l\'invité-lecteur', async () => {
    const world = setup({ failFirstConversationFetch: true });
    await world.start();
    expect(world.deliveries).toEqual([]);

    await world.stop();

    expect(world.deliveries).toHaveLength(1);
    expect(world.deliveries[0]?.event).toBe('typing:stop');
    expect([...exceptedRooms(world.deliveries[0])].sort()).toEqual(
      [ROOMS.user(GUEST), ROOMS.user(INCONNU), ROOMS.user(BLOQUEUR)].sort(),
    );
  });
});

describe('#14478 — le verdict par paire n\'est pas relu à chaque frappe', () => {
  it('start, stop, start : la deuxième frappe ne relit pas les niveaux', async () => {
    const world = setup();
    await world.start();
    const readsAfterFirstStart = world.levels.mock.calls.length;
    expect(readsAfterFirstStart).toBeGreaterThan(0);

    await world.stop();
    await world.start();

    expect(world.deliveries.map((d) => d.event)).toEqual(['typing:start', 'typing:stop', 'typing:start']);
    expect(world.levels.mock.calls.length).toBe(readsAfterFirstStart);
  });
});
