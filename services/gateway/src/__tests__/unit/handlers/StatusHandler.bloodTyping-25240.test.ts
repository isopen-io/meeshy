/**
 * #25240 — « la configuration fantôme ne s'applique pas au Sang » (#25217),
 * indicateur de frappe compris.
 *
 * Un sujet qui RETIENT sa frappe ne la montre qu'à ses Sangs : par leur room
 * personnelle, s'ils sont des participants VIVANTS de la conversation, sous la
 * loi des cercles et le blocage. Le `typing:stop` atteint quiconque a reçu le
 * `start`, y compris par la déconnexion et le départ de la conversation. Un
 * sujet qui ne retient rien ne paie aucune lecture de plus qu'avant.
 *
 * Le monde ÉVALUE chaque `where` (`messaging-circle-world.ts`), les niveaux se
 * lisent par la vraie loi, et les préférences par le vrai
 * `PrivacyPreferencesService` : aucune décision n'est prise par un double.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { StatusHandler } from '../../../socketio/handlers/StatusHandler';
import { bloodTypingRooms } from '../../../socketio/typingBloodAudience';
import { PrivacyPreferencesService } from '../../../services/PrivacyPreferencesService';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../helpers/messaging-circle-world';

const CONV = 'cccccc0000000000000000a5';
const TYPER = '6400000000000000000000b1';
const SANG = '6400000000000000000000b2';
const MEMBRE = '6400000000000000000000b3';
const SANG_BANNI = '6400000000000000000000b4';
const SANG_HORS = '6400000000000000000000b5';
const SANG_BLOQUEUR = '6400000000000000000000b6';
const INCONNU = '6400000000000000000000b7';
const SANG_REFUSE = '6400000000000000000000b8';
const SOCKET = 'socket-typer';

type Scenario = {
  readonly participants?: readonly string[];
  readonly squatters?: readonly string[];
  readonly links?: readonly CircleLink[];
  readonly withholding?: readonly string[];
  readonly banned?: readonly string[];
  readonly blockers?: readonly string[];
  readonly conversation?: Row;
  readonly anonymousTyper?: boolean;
  readonly failing?: 'blood-accounts' | 'blood-participation';
};

type Delivery = { readonly to: readonly string[]; readonly except: readonly string[]; readonly event: string; readonly payload: unknown };

const DEFAULT_LINKS: readonly CircleLink[] = [
  [TYPER, SANG, 'BLOOD'],
  [TYPER, MEMBRE, 'ACQUAINTANCE'],
  [TYPER, SANG_BANNI, 'BLOOD'],
  [TYPER, SANG_HORS, 'BLOOD'],
  [TYPER, SANG_BLOQUEUR, 'BLOOD'],
];

const typing = (isTyping: boolean) => ({ userId: TYPER, username: 'typer', displayName: 'Typer', conversationId: CONV, isTyping });

const counted = <A extends unknown[], R>(fn: (...args: A) => R) => jest.fn(fn);

/** Un `select` qui ne demande QUE l'état des comptes est la lecture du lien de Sang (`bloodBond.ts`) — `peopleOf` demande aussi la naissance. */
const isBloodAccountRead = (args: { select?: Record<string, unknown> }) =>
  Boolean(args.select?.deactivatedAt) && !args.select?.birthDate;

/** La lecture de participation vivante des Sangs ne projette que `userId` ; l'audience des cercles projette aussi `id`. */
const isBloodParticipationRead = (args: { select?: Record<string, unknown> }) => Boolean(args.select?.userId) && !args.select?.id;

function setup(scenario: Scenario = {}) {
  const participants = scenario.participants ?? [SANG, MEMBRE];
  const squatters = scenario.squatters ?? [];
  const members = [TYPER, ...participants];
  const everyone = [...new Set([...members, ...squatters, ...DEFAULT_LINKS.flatMap(([, b]) => b)])];
  const world = messagingWorld({
    links: scenario.links ?? DEFAULT_LINKS,
    users: everyone.map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      username: id === TYPER ? 'typer' : id,
      displayName: id === TYPER ? 'Typer' : id,
      blockedUserIds: (scenario.blockers ?? []).includes(id) ? [TYPER] : [],
    })),
    participants: members.map((id, index) => ({
      id: scenario.anonymousTyper && id === TYPER ? TYPER : `p${index}`,
      conversationId: CONV,
      userId: scenario.anonymousTyper && id === TYPER ? null : id,
      displayName: scenario.anonymousTyper && id === TYPER ? 'Typer' : id,
      nickname: null,
      isActive: true,
      ...((scenario.banned ?? []).includes(id) ? { bannedAt: new Date('2026-12-01T00:00:00.000Z') } : {}),
    })),
    conversations: [{ id: CONV, identifier: 'grp', type: 'group', encryptionMode: null, ...scenario.conversation }],
  });
  const preferences = table((scenario.withholding ?? []).map((userId) => ({ userId, privacy: { showTypingIndicator: false } })));
  const reads = {
    levels: counted(world.prisma.userRelation.findMany),
    friendRequests: counted(world.prisma.friendRequest.findMany),
    users: counted(async (args: { where?: Row; select?: Record<string, unknown> }) => {
      if (scenario.failing === 'blood-accounts' && isBloodAccountRead(args)) throw new Error('lien illisible');
      return world.users.findMany(args);
    }),
    participants: counted(async (args: { where?: Row; select?: Record<string, unknown>; take?: number }) => {
      if (scenario.failing === 'blood-participation' && isBloodParticipationRead(args)) throw new Error('participation illisible');
      return world.participant.findMany(args);
    }),
  };
  const prisma = {
    ...world.prisma,
    userRelation: { ...world.prisma.userRelation, findMany: reads.levels },
    friendRequest: { ...world.prisma.friendRequest, findMany: reads.friendRequests },
    user: { ...world.prisma.user, findMany: reads.users },
    participant: { ...world.prisma.participant, findMany: reads.participants },
    userPreferences: preferences,
    userPreference: table([]),
  };
  const privacy = new PrivacyPreferencesService(prisma as never);
  privacy.clearCache();

  const roomSockets = [...members, ...squatters].map((key) => ({
    id: key === TYPER ? SOCKET : `s-${key}`,
    data: {},
    rooms: new Set([key === TYPER ? SOCKET : `s-${key}`, ROOMS.user(key), ROOMS.conversation(CONV)]),
  }));
  const io = { in: (room: string) => ({ fetchSockets: async () => roomSockets.filter((s) => s.rooms.has(room)) }) };
  const occupying = (key: string) => roomSockets.filter((s) => s.id === `s-${key}`).map((s) => s.rooms);
  const leave = (key: string) => occupying(key).forEach((rooms) => rooms.delete(ROOMS.conversation(CONV)));
  const enter = (key: string) => occupying(key).forEach((rooms) => rooms.add(ROOMS.conversation(CONV)));

  const deliveries: Delivery[] = [];
  const target = (to: readonly string[], except: readonly string[]) => ({
    except: (rooms: readonly string[]) => target(to, [...except, ...rooms]),
    emit: (event: string, payload: unknown) => {
      deliveries.push({ to: [...to].sort(), except: [...except].sort(), event, payload });
      return true;
    },
  });
  const socket = {
    id: SOCKET,
    connected: true,
    data: {},
    to: (rooms: string | readonly string[]) => target(typeof rooms === 'string' ? [rooms] : rooms, []),
    leave: jest.fn(async () => undefined),
    emit: jest.fn(),
  };

  const handler = new StatusHandler({
    io,
    prisma: prisma as never,
    statusService: { updateLastSeen: jest.fn() } as never,
    privacyPreferencesService: privacy,
    connectedUsers: new Map([[TYPER, { id: TYPER, isAnonymous: Boolean(scenario.anonymousTyper), language: 'fr' }]]) as never,
    socketToUser: new Map([[SOCKET, TYPER]]),
    userSockets: new Map([[TYPER, new Set([SOCKET])]]),
  });
  const start = () => handler.handleTypingStart(socket as never, { conversationId: CONV });
  const stop = () => handler.handleTypingStop(socket as never, { conversationId: CONV });
  const toggleWithholding = (withholds: boolean) => {
    preferences.rows.splice(0, preferences.rows.length, ...(withholds ? [{ userId: TYPER, privacy: { showTypingIndicator: false } }] : []));
    privacy.invalidateCache(TYPER);
  };
  return { handler, prisma, socket, deliveries, reads, start, stop, toggleWithholding, leave, enter };
}

const toBlood = (isTyping: boolean, readers: readonly string[] = [SANG]): Delivery => ({
  to: readers.map((id) => ROOMS.user(id)).sort(),
  except: [],
  event: isTyping ? 'typing:start' : 'typing:stop',
  payload: typing(isTyping),
});

const toRoom = (isTyping: boolean, except: readonly string[] = []): Delivery => ({
  to: [ROOMS.conversation(CONV)],
  except: except.map((id) => ROOMS.user(id)).sort(),
  event: isTyping ? 'typing:start' : 'typing:stop',
  payload: typing(isTyping),
});

describe('#25240 — une frappe RETENUE n\'atteint que les Sangs, par leur room personnelle', () => {
  it('en groupe : le Sang reçoit, le membre ordinaire non, et rien ne part dans la room de la conversation', async () => {
    const world = setup({ withholding: [TYPER] });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('en fil direct avec un Sang : il reçoit', async () => {
    const world = setup({ withholding: [TYPER], participants: [SANG], conversation: { type: 'direct' } });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('en fil direct avec un membre ordinaire : rien ne part', async () => {
    const world = setup({ withholding: [TYPER], participants: [MEMBRE], conversation: { type: 'direct' } });
    await world.start();
    expect(world.deliveries).toEqual([]);
  });

  it('un Sang BANNI de la conversation, encore dans la room, ne reçoit rien (participation vivante)', async () => {
    const world = setup({ withholding: [TYPER], participants: [SANG, MEMBRE, SANG_BANNI], banned: [SANG_BANNI] });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('un Sang qui occupe la room SANS participation ne reçoit rien', async () => {
    const world = setup({ withholding: [TYPER], squatters: [SANG_HORS] });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('un Sang qui a bloqué le sujet ne reçoit rien (le blocage reste au-dessus)', async () => {
    const world = setup({ withholding: [TYPER], participants: [SANG, MEMBRE, SANG_BLOQUEUR], blockers: [SANG_BLOQUEUR] });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('lien illisible ⇒ rien ne part, à personne', async () => {
    const world = setup({ withholding: [TYPER], failing: 'blood-accounts' });
    await world.start();
    expect(world.reads.users.mock.calls.some(([args]) => isBloodAccountRead(args))).toBe(true);
    expect(world.deliveries).toEqual([]);
  });

  it('participation des Sangs illisible ⇒ rien ne part, à personne', async () => {
    const world = setup({ withholding: [TYPER], failing: 'blood-participation' });
    await world.start();
    expect(world.reads.participants.mock.calls.some(([args]) => isBloodParticipationRead(args))).toBe(true);
    expect(world.deliveries).toEqual([]);
  });
});

describe('#25240 — le typing:stop d\'une frappe retenue est SYMÉTRIQUE', () => {
  it('typing:stop explicite : il atteint les mêmes Sangs, et eux seuls', async () => {
    const world = setup({ withholding: [TYPER] });
    await world.start();
    await world.stop();
    expect(world.deliveries).toEqual([toBlood(true), toBlood(false)]);
  });

  it('départ de la conversation : la rétraction atteint les Sangs', async () => {
    const world = setup({ withholding: [TYPER] });
    await world.start();
    await world.handler.retractTypingIn(world.socket as never, CONV);
    expect(world.deliveries).toEqual([toBlood(true), toBlood(false)]);
  });

  it('déconnexion : l\'arrêt automatique part vers la room personnelle de chaque Sang, jamais vers la conversation', async () => {
    const world = setup({ withholding: [TYPER] });
    await world.start();
    const broadcasts: unknown[][] = [];
    await world.handler.handleSocketDisconnecting(SOCKET, (...args) => broadcasts.push(args), undefined, world.socket);
    expect(broadcasts).toEqual([[ROOMS.user(SANG), 'typing:stop', typing(false), undefined]]);
  });

  it('une rafale montrée à la room puis retenue en cours de route se rétracte dans la ROOM : qui a vu le start voit le stop', async () => {
    const world = setup();
    await world.start();
    world.toggleWithholding(true);
    await world.start();
    await world.stop();
    expect(world.deliveries).toEqual([toRoom(true), toRoom(false)]);
  });

  it('un Sang arrivé après la coupure n\'a vu que le début retenu : la fin l\'atteint, et l\'arrivé qui n\'a rien vu en est exclu (#26558)', async () => {
    const world = setup({ participants: [SANG, MEMBRE, SANG_HORS] });
    world.leave(SANG_HORS);
    world.leave(MEMBRE);
    await world.start();
    world.toggleWithholding(true);
    world.enter(SANG_HORS);
    world.enter(MEMBRE);
    world.handler.clearTypingThrottle(TYPER);
    await world.start();
    await world.stop();
    expect(world.deliveries).toEqual([toRoom(true), toBlood(true, [SANG, SANG_HORS]), toRoom(false, [MEMBRE])]);
  });

  it('une rafale retenue puis montrée en cours de route se rétracte dans la ROOM : la portée la plus large l\'emporte', async () => {
    const world = setup({ withholding: [TYPER] });
    await world.start();
    world.toggleWithholding(false);
    world.handler.clearTypingThrottle(TYPER);
    await world.start();
    await world.stop();
    expect(world.deliveries).toEqual([toBlood(true), toRoom(true), toRoom(false)]);
  });
});

describe('#25240 — seuls les lecteurs que la LOI admet peuvent recevoir une frappe retenue', () => {
  it('bloodTypingRooms : un Sang lié et participant vivant, mais non admis, ne reçoit rien', async () => {
    const world = setup();
    const rooms = (admittedUserIds: readonly string[]) =>
      bloodTypingRooms(world.prisma as never, { typerUserId: TYPER, conversationId: CONV, admittedUserIds, onError: () => undefined });
    expect({ admis: await rooms([SANG]), nonAdmis: await rooms([]) }).toEqual({ admis: [ROOMS.user(SANG)], nonAdmis: [] });
  });

  it('un Sang que la loi des cercles refuse, sans blocage ni compte inutilisable, ne reçoit rien', async () => {
    const world = setup({
      withholding: [TYPER],
      participants: [SANG, MEMBRE, SANG_REFUSE],
      links: [...DEFAULT_LINKS, [TYPER, SANG_REFUSE, 'BLOOD']],
    });
    const law = world.handler as unknown as { _typingDeniedAmong: (typerId: string, viewerIds: readonly string[]) => Promise<Set<string>> };
    jest.spyOn(law, '_typingDeniedAmong').mockResolvedValue(new Set([SANG_REFUSE]));
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });
});

describe('#25240 — le lecteur qui retient sa propre frappe', () => {
  it('reçoit celle de son Sang qui retient la sienne', async () => {
    const world = setup({ withholding: [TYPER, SANG] });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });

  it('reçoit celle de son Sang qui la montre (aucune réciprocité côté lecteur ne le retire)', async () => {
    const world = setup({ withholding: [SANG] });
    await world.start();
    expect(world.deliveries).toEqual([toRoom(true)]);
  });
});

describe('#25240 — non-régression : ce que le lot ne change pas', () => {
  it('chemin nominal : AUCUNE lecture de niveau, de relation, de compte ou de participation de plus qu\'avant', async () => {
    const world = setup({ participants: [SANG, MEMBRE, INCONNU] });
    await world.start();
    await world.stop();
    expect(world.deliveries).toEqual([toRoom(true, [INCONNU]), toRoom(false, [INCONNU])]);
    expect({
      levels: world.reads.levels.mock.calls.length,
      friendRequests: world.reads.friendRequests.mock.calls.length,
      users: world.reads.users.mock.calls.length,
      participants: world.reads.participants.mock.calls.length,
    }).toEqual(NOMINAL_READS);
  });

  it('chemin retenu : la participation des Sangs ne se lit que si un Sang est admis', async () => {
    const sansSang = setup({ withholding: [TYPER], participants: [MEMBRE, INCONNU] });
    await sansSang.start();
    const avecSang = setup({ withholding: [TYPER] });
    await avecSang.start();
    const reads = (world: ReturnType<typeof setup>) => ({
      levels: world.reads.levels.mock.calls.length,
      users: world.reads.users.mock.calls.length,
      bloodParticipation: world.reads.participants.mock.calls.filter(([args]) => isBloodParticipationRead(args)).length,
    });
    expect(sansSang.deliveries).toEqual([]);
    expect({ sansSang: reads(sansSang), avecSang: reads(avecSang) }).toEqual(RETAINED_READS);
  });

  it('conversation chiffrée de bout en bout : rien ne part, et le lien n\'est jamais lu', async () => {
    const world = setup({ withholding: [TYPER], conversation: { encryptionMode: 'e2ee' } });
    await world.start();
    expect(world.deliveries).toEqual([]);
    expect(world.reads.levels).not.toHaveBeenCalled();
    expect(world.reads.users).not.toHaveBeenCalled();
  });

  it('invité de lien (pas de cercle) : la room, sous le seul blocage, sans aucune lecture de niveau', async () => {
    const world = setup({ anonymousTyper: true, participants: [SANG, INCONNU] });
    await world.start();
    expect(world.deliveries).toEqual([{ ...toRoom(true), payload: { ...typing(true), username: 'Typer' } }]);
    expect(world.reads.levels).not.toHaveBeenCalled();
  });

  it('salon global, frappe montrée : la room, sous la loi des cercles, comme avant', async () => {
    const world = setup({ participants: [SANG, MEMBRE, INCONNU], conversation: { type: 'global', identifier: 'meeshy' } });
    await world.start();
    expect(world.deliveries).toEqual([toRoom(true, [INCONNU])]);
  });

  it('salon global, frappe retenue : la règle du Sang vaut comme ailleurs', async () => {
    const world = setup({ withholding: [TYPER], participants: [SANG, MEMBRE, INCONNU], conversation: { type: 'global', identifier: 'meeshy' } });
    await world.start();
    expect(world.deliveries).toEqual([toBlood(true)]);
  });
});

/**
 * Mesuré sur le code d'AVANT #25240 (sortie gardée avec le lot) : un `start`
 * puis un `stop` nominaux paient chacun la loi des cercles — une lecture de
 * niveaux, une d'acceptations, deux de comptes (blocage, personnes), une de
 * participation. Le lot n'en ajoute aucune. Depuis #26459 le `stop` ne relit plus
 * la participation : il repose la loi à ceux que le `start` a atteints.
 * Depuis #14478 le verdict par paire est mis en cache : le `stop` réutilise
 * celui du `start` (une lecture de niveaux, une d'acceptations, deux de
 * comptes au total) — moins, jamais plus.
 */
const NOMINAL_READS = { levels: 1, friendRequests: 1, users: 2, participants: 1 };

/**
 * Le chemin RETENU, mesuré avec le lot : la loi des cercles (une lecture de
 * niveaux, deux de comptes) puis le lien (`bloodBondedAmong` : une de niveaux,
 * deux de comptes). La participation vivante ne se lit que si un Sang est admis.
 */
const RETAINED_READS = {
  sansSang: { levels: 2, users: 4, bloodParticipation: 0 },
  avecSang: { levels: 2, users: 4, bloodParticipation: 1 },
};
