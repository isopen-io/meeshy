/**
 * « Épie la conversation » (#26256) — le contrat de `ConversationPeekingHandler`,
 * avec le VRAI `ConversationViewingHandler` à côté : « est dans la conversation »
 * l'emporte toujours, et les deux partagent leurs gardes d'audience.
 *
 * Le monde ÉVALUE chaque `where` (`messaging-circle-world.ts`) ; la grappe est
 * celle des harnais du regard. L'horloge est factice : les délais du contrat
 * (15 s de relais, 30 s d'oubli) se franchissent, ils ne se supposent pas.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { CLIENT_EVENTS, PEEKING_TIMING, ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationPeekingHandler } from '../ConversationPeekingHandler';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { normalizeConversationId } from '../../utils/socket-helpers';
import { makeViewingCluster, type Emission } from './viewing-cluster-fixture';
import { ADULT_BIRTH, circleLink, messagingWorld } from '../../../__tests__/helpers/messaging-circle-world';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../../utils/socket-rate-limiter';

const CONV = 'cccccc0000000000000000f1';
const AUTRE = 'cccccc0000000000000000f2';
const TROISIEME = 'cccccc0000000000000000f3';
const QUATRIEME = 'cccccc0000000000000000f4';
const ANA = '6500000000000000000000a1';
const BOB = '6500000000000000000000b2';
const SANG = '6500000000000000000000c3';
const ETRANGER = '6500000000000000000000d4';
const CONVERSATIONS = [CONV, AUTRE, TROISIEME, QUATRIEME];

type Direct = ReadonlyArray<{ event: string; data: unknown }>;

function setup(options: { readonly members?: readonly string[] } = {}) {
  const members = options.members ?? [ANA, BOB, SANG];
  const base = messagingWorld({
    links: [[ANA, SANG, 'BLOOD']],
    users: [...new Set([...members, ANA, BOB, SANG, ETRANGER])].map(id => ({ id, birthDate: ADULT_BIRTH })),
    participants: CONVERSATIONS.flatMap((conversationId, c) =>
      members.map((userId, index) => ({
        id: `pf${c}${String(index).padStart(21, '0')}`, conversationId, userId, displayName: userId, nickname: null, isActive: true, bannedAt: null,
      })),
    ),
  });
  const cluster = makeViewingCluster();
  /** `gate` retient la lecture des réglages : ce qui arrive pendant ce temps est l'entrelacement qu'on éprouve. */
  const privacy: { ghosts: Set<string>; gate?: Promise<void> } = { ghosts: new Set() };
  const connectedUsers = new Map<string, unknown>();

  /** Une passerelle : ses propres registres, son propre `io`, la même base et la même grappe. */
  const gateway = (node: { io: unknown; emissions: Emission[] }) => {
    const socketToUser = new Map<string, string>();
    const deps = {
      io: node.io as never,
      prisma: base.prisma as never,
      privacyPreferencesService: {
        shouldShowOnlineStatus: async () => true,
        shouldShareTrace: async (userId: string) => {
          await privacy.gate;
          return !privacy.ghosts.has(userId);
        },
      },
      connectedUsers: connectedUsers as never,
      socketToUser,
    };
    const later: { peeking?: ConversationPeekingHandler } = {};
    const viewing = new ConversationViewingHandler({
      ...deps,
      onOpened: opening => later.peeking?.opened(opening),
      onClosed: conversationIds => later.peeking?.closed(conversationIds),
    });
    const peeking = new ConversationPeekingHandler({ ...deps, viewing });
    later.peeking = peeking;
    const authenticate = (userId: string, socketId: string) => {
      connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
      socketToUser.set(socketId, userId);
    };
    const connect = (userId: string, socketId = `s-${userId}`) => {
      authenticate(userId, socketId);
      const { socket, direct } = cluster.open(userId, socketId, CONVERSATIONS);
      return { socket: socket as never, direct: direct as Direct, id: socketId };
    };
    const beat = (peer: { socket: never }, conversationId = CONV) => peeking.handleStart(peer.socket, { conversationId });
    return { viewing, peeking, connect, authenticate, beat, emissions: node.emissions };
  };

  const block = (blocker: string, blocked: string) =>
    base.users.updateMany({ where: { id: blocker }, data: { blockedUserIds: [blocked] } });
  const main = gateway(cluster);
  return { ...main, base, privacy, block, cluster, gateway: () => gateway(cluster.node()) };
}

const peeks = (emissions: readonly Emission[]) => emissions.filter(e => e.event.startsWith('peeking:'));
const starts = (emissions: readonly Emission[]) => emissions.filter(e => e.event === SERVER_EVENTS.PEEKING_START);
const stops = (emissions: readonly Emission[]) => emissions.filter(e => e.event === SERVER_EVENTS.PEEKING_STOP);
const snapshots = (direct: Direct) => direct.filter(d => d.event === SERVER_EVENTS.PEEKING_SNAPSHOT).map(d => d.data);
const payload = { userId: ANA, conversationId: CONV };
/** Toute la conversation : ceux qui sont dans sa room, et ceux qui en ont fermé l'écran et la voient dans leur liste. */
const everyMember = (conversationId = CONV) => [ROOMS.conversation(conversationId), ROOMS.conversationClosed(conversationId)];
const roomWide = (event: string, ...excluded: string[]) => ({
  room: everyMember(), except: [ANA, ...excluded].map(id => ROOMS.user(id)), event, data: payload,
});
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const T = PEEKING_TIMING;
const ANNOUNCEMENTS = SOCKET_RATE_LIMITS.CONVERSATION_PEEKING_ANNOUNCED;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
});
afterEach(async () => {
  await Promise.all([ANA, BOB, SANG, ETRANGER].flatMap(id => [
    getSocketRateLimiter().reset(id, SOCKET_RATE_LIMITS.CONVERSATION_PEEKING),
    ...CONVERSATIONS.map(conversationId => getSocketRateLimiter().reset(`${conversationId}:${id}`, ANNOUNCEMENTS)),
  ]));
  jest.useRealTimers();
});

describe('annoncer, renouveler, finir', () => {
  it('annonce aux membres, sauf à soi, sans heure ni présence', async () => {
    const w = setup();
    await w.beat(w.connect(ANA));
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START)]);
  });

  it('fermer l’aperçu l’éteint ; un second arrêt ne dit rien', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('renouvelé toutes les 10 s : jamais éteint, relayé au plus une fois par 15 s et toujours avant l’oubli du client', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    const at: number[] = [];
    const t0 = Date.now();
    for (let i = 0; i < 13; i++) {
      const before = starts(w.emissions).length;
      await w.beat(ana);
      if (starts(w.emissions).length > before) at.push(Date.now() - t0);
      await wait(T.renewMs);
    }
    const gaps = at.slice(1).map((value, index) => value - at[index]);
    expect(gaps.length).toBeGreaterThan(3);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(T.relayMs);
    expect(Math.max(...gaps)).toBeLessThan(T.clientExpiryMs);
    expect(stops(w.emissions)).toEqual([]);
  });

  it('muet 30 s : éteint, et pas avant', async () => {
    const w = setup();
    await w.beat(w.connect(ANA));
    await wait(T.serverExpiryMs - 1);
    expect(stops(w.emissions)).toEqual([]);
    await wait(1);
    expect(stops(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('déconnexion : éteint, et l’échéance ne redit rien ensuite', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    await w.peeking.handleGone(ana.id);
    await wait(2 * T.serverExpiryMs);
    expect(stops(w.emissions)).toHaveLength(1);
  });

  it('une déconnexion arrivée PENDANT le jugement ne laisse personne allumé', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await Promise.all([w.beat(ana), w.peeking.handleGone(ana.id)]);
    expect(peeks(w.emissions).map(e => e.event)).toEqual([SERVER_EVENTS.PEEKING_START, SERVER_EVENTS.PEEKING_STOP]);
    await wait(2 * T.serverExpiryMs);
    expect(peeks(w.emissions)).toHaveLength(2);
  });

  it('borne : une quatrième conversation éteint la plus ancienne', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    for (const id of [CONV, AUTRE, TROISIEME, QUATRIEME]) await w.beat(ana, id);
    expect(starts(w.emissions)).toHaveLength(4);
    expect(stops(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it.each([undefined, null, {}, { conversationId: '' }, { conversationId: 12 }, { conversationId: 'x'.repeat(129) }])(
    'une charge malformée (%j) ne fait rien',
    async data => {
      const w = setup();
      const ana = w.connect(ANA);
      await w.peeking.handleStart(ana.socket, data);
      await w.peeking.handleStop(ana.socket, data);
      expect(peeks(w.emissions)).toEqual([]);
    },
  );

  it('au-delà du budget, un script n’annonce plus rien', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    for (let i = 0; i < 60; i++) await w.beat(ana, AUTRE);
    await w.beat(ana, CONV);
    expect(starts(w.emissions).some(e => e.room[0] === ROOMS.conversation(CONV))).toBe(false);
  });

  it('un script qui alterne début et fin épuise ses annonces, jamais ses arrêts ; un battement plus tard, 👀 revient', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    for (let i = 0; i < 40; i++) {
      await w.beat(ana);
      await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    }
    expect(starts(w.emissions)).toHaveLength(ANNOUNCEMENTS.maxRequests);
    expect(stops(w.emissions)).toHaveLength(ANNOUNCEMENTS.maxRequests);
    await w.beat(ana, AUTRE);
    expect(starts(w.emissions).at(-1)?.room).toEqual(everyMember(AUTRE));
    await wait(ANNOUNCEMENTS.windowMs);
    await w.beat(ana);
    expect(starts(w.emissions)).toHaveLength(ANNOUNCEMENTS.maxRequests + 2);
  });

  it('un arrêt sur des identifiants inventés ne lit pas la base', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    const findUnique = jest.fn(async () => null);
    Object.assign(w.base.prisma, { conversation: { findUnique } });
    for (let i = 0; i < 50; i++) await w.peeking.handleStop(ana.socket, { conversationId: `x${i}` });
    expect(findUnique).not.toHaveBeenCalled();
    expect(stops(w.emissions)).toEqual([]);
  });

  it('un épiage nommé par l’identifiant lisible de la conversation s’éteint par ce même nom', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    Object.assign(w.base.prisma, { conversation: { findUnique: async () => ({ id: CONV, identifier: 'amis-26256' }) } });
    await w.beat(ana, 'amis-26256');
    await w.peeking.handleStop(ana.socket, { conversationId: 'amis-26256' });
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START), roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('un épiage nommé par l’identifiant lisible s’éteint par ce même nom après éviction du cache global', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    const findUnique = jest.fn(async () => ({ id: CONV, identifier: 'amis-26256-eviction' }));
    Object.assign(w.base.prisma, { conversation: { findUnique } });
    await w.beat(ana, 'amis-26256-eviction');
    expect(findUnique).toHaveBeenCalledTimes(1);

    // Le trafic résout 4000 autres identifiants : l'entrée du `start` est évincée.
    for (let i = 0; i < 4000; i++) {
      const identifier = `eviction-26256-${i}`;
      await normalizeConversationId(identifier, async ({ identifier: wanted }) => ({
        id: (Number(wanted.slice('eviction-26256-'.length)) + 1).toString(16).padStart(24, '0'),
        identifier: wanted,
      }));
    }
    findUnique.mockClear();

    await w.peeking.handleStop(ana.socket, { conversationId: 'amis-26256-eviction' });

    expect(findUnique).not.toHaveBeenCalled();
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START), roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('un épiage retenu sous sa forme brute non résolue s’éteint par ce même nom', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    // L'appartenance passe sous ce nom brut, comme dans les harnais où la
    // résolution rend l'entrée telle quelle : aucun alias n'est retenu
    // (requested === conversationId) et le cache ne connaît pas ce nom.
    w.base.participant.rows.push({
      id: 'p-brut-26256', conversationId: 'brut-26256', userId: ANA, displayName: ANA, nickname: null, isActive: true, bannedAt: null,
    });
    await w.beat(ana, 'brut-26256');
    await w.peeking.handleStop(ana.socket, { conversationId: 'brut-26256' });
    const rawWide = (event: string) => ({
      room: everyMember('brut-26256'), except: [ROOMS.user(ANA)], event, data: { userId: ANA, conversationId: 'brut-26256' },
    });
    expect(peeks(w.emissions)).toEqual([rawWide(SERVER_EVENTS.PEEKING_START), rawWide(SERVER_EVENTS.PEEKING_STOP)]);
  });
});

describe('qui a le droit de le voir', () => {
  it('non-membre : rien n’est annoncé, et l’instantané ne vient pas', async () => {
    const w = setup();
    await w.beat(w.connect(ETRANGER));
    expect(peeks(w.emissions)).toEqual([]);
  });

  it.each([
    ['l’épieur a bloqué', ANA, BOB],
    ['l’épieur est bloqué', BOB, ANA],
  ])('blocage, %s : le pair n’a ni l’arrivée, ni l’arrêt, ni l’instantané', async (_label, blocker, blocked) => {
    const w = setup();
    await w.block(blocker, blocked);
    const ana = w.connect(ANA);
    await w.beat(ana);
    const bob = w.connect(BOB);
    await w.peeking.afterAuthentication(bob.socket);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START, BOB), roomWide(SERVER_EVENTS.PEEKING_STOP, BOB)]);
    expect(snapshots(bob.direct)).toEqual([]);
  });

  it('blocage posé PENDANT l’épiage : au relais suivant, le pair perd 👀 puis ne reçoit plus rien', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    w.connect(BOB);
    await w.beat(ana);
    await w.block(ANA, BOB);
    await wait(T.renewMs);
    await w.beat(ana);
    await wait(T.renewMs);
    await w.beat(ana);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    expect(peeks(w.emissions)).toEqual([
      roomWide(SERVER_EVENTS.PEEKING_START),
      roomWide(SERVER_EVENTS.PEEKING_START, BOB),
      { room: ROOMS.user(BOB), except: [ROOMS.user(ANA)], event: SERVER_EVENTS.PEEKING_STOP, data: payload },
      roomWide(SERVER_EVENTS.PEEKING_STOP, BOB),
    ]);
  });

  it('un compte bloqué pendant l’épiage qui n’est PAS membre n’apprend rien de la conversation', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    w.connect(ETRANGER);
    await w.beat(ana);
    await w.block(ANA, ETRANGER);
    await wait(2 * T.renewMs);
    await w.beat(ana);
    expect(w.emissions.filter(e => e.room === ROOMS.user(ETRANGER))).toEqual([]);
  });

  it('blocages illisibles : rien n’est annoncé, l’instantané se tait, et le battement suivant réessaie', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    const readable = w.base.prisma.user.findUnique;
    const unreadable = async () => { throw new Error('base muette'); };
    Object.assign(w.base.prisma.user, { findUnique: unreadable });
    await w.beat(ana);
    expect(peeks(w.emissions)).toEqual([]);
    Object.assign(w.base.prisma.user, { findUnique: readable });
    await wait(T.renewMs);
    await w.beat(ana);
    expect(starts(w.emissions)).toHaveLength(1);
    const bob = w.connect(BOB);
    Object.assign(w.base.prisma.user, { findUnique: unreadable });
    await w.peeking.afterAuthentication(bob.socket);
    expect(snapshots(bob.direct)).toEqual([]);
  });

  it('fantôme : ses Sangs seuls, du début à la fin et à la connexion', async () => {
    const w = setup();
    w.privacy.ghosts.add(ANA);
    const ana = w.connect(ANA);
    await w.beat(ana);
    const [sang, bob] = [w.connect(SANG), w.connect(BOB)];
    await w.peeking.afterAuthentication(sang.socket);
    await w.peeking.afterAuthentication(bob.socket);
    await wait(2 * T.renewMs);
    await w.beat(ana);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    const toSang = (event: string) => ({ room: ROOMS.user(SANG), except: [ROOMS.user(ANA)], event, data: payload });
    expect(peeks(w.emissions)).toEqual([
      toSang(SERVER_EVENTS.PEEKING_START), toSang(SERVER_EVENTS.PEEKING_START), toSang(SERVER_EVENTS.PEEKING_STOP),
    ]);
    expect(snapshots(sang.direct)).toEqual([{ conversationId: CONV, userIds: [ANA] }]);
    expect(snapshots(bob.direct)).toEqual([]);
  });

  it('un fantôme n’entre pas dans le registre que lisent les autres passerelles', async () => {
    const w = setup();
    w.privacy.ghosts.add(ANA);
    const ana = w.connect(ANA);
    await w.beat(ana);
    expect(w.cluster.sockets.get(ana.id)?.data).toEqual({});
  });

  it('devenir fantôme PENDANT l’épiage l’éteint pour la conversation ; le Sang continue de le voir', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    w.privacy.ghosts.add(ANA);
    await wait(2 * T.renewMs);
    await w.beat(ana);
    expect(peeks(w.emissions).map(e => [e.room, e.event])).toEqual([
      [everyMember(), SERVER_EVENTS.PEEKING_START],
      [everyMember(), SERVER_EVENTS.PEEKING_STOP],
      [ROOMS.user(SANG), SERVER_EVENTS.PEEKING_START],
    ]);
  });

  it('membre retiré : éteint aussitôt sans son client, et son battement suivant ne le rallume pas', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    await w.base.participant.updateMany({ where: { userId: ANA, conversationId: CONV }, data: { isActive: false } });
    w.peeking.retractPeekingForDepartedMember(CONV, ANA);
    await w.beat(ana);
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START), roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('membre retiré sans que ce registre l’apprenne : le relais suivant le constate et éteint', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    await w.base.participant.updateMany({ where: { userId: ANA, conversationId: CONV }, data: { bannedAt: new Date() } });
    await wait(2 * T.renewMs);
    await w.beat(ana);
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START), roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('grand groupe : une seule émission, quelle que soit la taille, et l’instantané nomme chaque épieur', async () => {
    const crowd = Array.from({ length: 300 }, (_, i) => `66${String(i).padStart(22, '0')}`);
    const w = setup({ members: [ANA, BOB, ...crowd] });
    for (const id of [ANA, ...crowd.slice(0, 40)]) await w.beat(w.connect(id));
    expect(starts(w.emissions)).toHaveLength(41);
    const bob = w.connect(BOB);
    await w.peeking.afterAuthentication(bob.socket);
    expect(snapshots(bob.direct)).toEqual([{ conversationId: CONV, userIds: [ANA, ...crowd.slice(0, 40)] }]);
  });
});

describe('plusieurs appareils et « est dans la conversation »', () => {
  it('deux appareils épient : un seul relais par pas, et l’arrêt attend le dernier', async () => {
    const w = setup();
    const [phone, tablet] = [w.connect(ANA, 'tel'), w.connect(ANA, 'tab')];
    await w.beat(phone);
    await wait(5_000);
    await w.beat(tablet);
    expect(starts(w.emissions)).toHaveLength(1);
    await w.peeking.handleStop(phone.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toEqual([]);
    await w.peeking.handleStop(tablet.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toHaveLength(1);
  });

  it('deux appareils d’un fantôme : un seul relais par pas pour ses Sangs', async () => {
    const w = setup();
    w.privacy.ghosts.add(ANA);
    const [phone, tablet] = [w.connect(ANA, 'tel'), w.connect(ANA, 'tab')];
    await w.beat(phone);
    await w.beat(tablet);
    await wait(2 * T.renewMs);
    await w.beat(phone);
    await w.beat(tablet);
    expect(starts(w.emissions)).toHaveLength(2);
  });

  it.each([['par la même socket', 'tel'], ['par un autre appareil', 'tab']])(
    'ouvrir la conversation %s éteint l’épiage AVANT d’annoncer « ici »',
    async (_label, opener) => {
      const w = setup();
      const devices = { tel: w.connect(ANA, 'tel'), tab: w.connect(ANA, 'tab') } as Record<string, { socket: never }>;
      await w.beat(devices.tel);
      await w.viewing.handleStart(devices[opener].socket, { conversationId: CONV });
      await wait(2 * T.renewMs);
      await w.beat(devices.tel);
      expect(w.emissions.map(e => e.event)).toEqual([
        SERVER_EVENTS.PEEKING_START, SERVER_EVENTS.PEEKING_STOP, SERVER_EVENTS.VIEWING_START,
      ]);
    },
  );

  const heldJudgement = async (during: (w: ReturnType<typeof setup>, phone: { socket: never }) => Promise<unknown>) => {
    const w = setup();
    const phone = w.connect(ANA, 'tel');
    const gate: { open?: () => void } = {};
    w.privacy.gate = new Promise<void>(resolve => { gate.open = resolve; });
    const judged = w.beat(phone);
    await wait(10);
    w.privacy.gate = undefined;
    await during(w, phone);
    gate.open?.();
    await judged;
    return w;
  };

  it('ouvrir PENDANT que l’épiage se juge : jamais annoncé', async () => {
    const w = await heldJudgement(peer => peer.viewing.handleStart(peer.connect(ANA, 'tab').socket, { conversationId: CONV }));
    expect(w.emissions.map(e => e.event)).toEqual([SERVER_EVENTS.VIEWING_START]);
  });

  it('être retiré PENDANT que l’épiage se juge : jamais annoncé', async () => {
    const w = await heldJudgement(async peer => peer.peeking.retractPeekingForDepartedMember(CONV, ANA));
    expect(w.emissions).toEqual([]);
  });

  it('un fantôme qui ouvre éteint son épiage chez ses Sangs, et n’y revient pas', async () => {
    const w = setup();
    w.privacy.ghosts.add(ANA);
    const [phone, tablet] = [w.connect(ANA, 'tel'), w.connect(ANA, 'tab')];
    await w.beat(phone);
    await w.viewing.handleStart(tablet.socket, { conversationId: CONV });
    const seenBySang = [[ROOMS.user(SANG), SERVER_EVENTS.PEEKING_START], [ROOMS.user(SANG), SERVER_EVENTS.PEEKING_STOP]];
    expect(peeks(w.emissions).map(e => [e.room, e.event])).toEqual(seenBySang);
    await wait(2 * T.renewMs);
    await w.beat(phone);
    expect(peeks(w.emissions).map(e => [e.room, e.event])).toEqual(seenBySang);
  });

  it.each([
    ['membres', 'ouverte d’abord', false], ['membres', 'épiée d’abord', false],
    ['Sangs d’un fantôme', 'ouverte d’abord', true], ['Sangs d’un fantôme', 'épiée d’abord', true],
  ])('la conversation refermée ailleurs, un aperçu toujours ouvert se rallume aussitôt (%s, %s)', async (_who, order, ghost) => {
    const w = setup();
    if (ghost) w.privacy.ghosts.add(ANA);
    const [phone, tablet] = [w.connect(ANA, 'tel'), w.connect(ANA, 'tab')];
    if (order === 'épiée d’abord') await w.beat(phone);
    await w.viewing.handleStart(tablet.socket, { conversationId: CONV });
    if (order === 'ouverte d’abord') await w.beat(phone);
    const before = starts(w.emissions).length;
    await wait(500);
    await w.viewing.handleStop(tablet.socket, { conversationId: CONV });
    await wait(10);
    expect(starts(w.emissions)).toHaveLength(before + 1);
    expect(w.emissions.at(-2)?.event).toBe(SERVER_EVENTS.VIEWING_STOP);
    expect(w.emissions.at(-1)?.event).toBe(SERVER_EVENTS.PEEKING_START);
  });

  it('la tablette qui ouvrait se déconnecte : l’aperçu du téléphone se rallume, et un arrêt sans regard tenu ne rejuge rien', async () => {
    const w = setup();
    const [phone, tablet] = [w.connect(ANA, 'tel'), w.connect(ANA, 'tab')];
    await w.viewing.handleStart(tablet.socket, { conversationId: CONV });
    await w.beat(phone);
    const judged = jest.spyOn(w.viewing, 'isOpen');
    for (let i = 0; i < 20; i++) await w.viewing.handleStop(phone.socket, { conversationId: CONV });
    await wait(10);
    expect(judged).not.toHaveBeenCalled();
    await w.viewing.handleSocketDisconnecting(tablet.id);
    await wait(10);
    expect(starts(w.emissions)).toHaveLength(1);
  });

  it('refermée sur une AUTRE passerelle : l’aperçu se rallume au battement suivant, sans attendre le pas de relais', async () => {
    const w = setup();
    const other = w.gateway();
    const phone = w.connect(ANA, 'tel');
    const tablet = other.connect(ANA, 'tab');
    await other.viewing.handleStart(tablet.socket, { conversationId: CONV });
    await w.beat(phone);
    await other.viewing.handleStop(tablet.socket, { conversationId: CONV });
    await wait(T.renewMs);
    await w.beat(phone);
    expect(starts(w.emissions)).toHaveLength(1);
  });

  it('un autre compte qui épie reste allumé quand le premier finit', async () => {
    const w = setup();
    const [ana, bob, sang] = [w.connect(ANA), w.connect(BOB), w.connect(SANG)];
    await w.beat(ana);
    await w.beat(bob);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    await w.peeking.afterAuthentication(sang.socket);
    expect(snapshots(sang.direct)).toEqual([{ conversationId: CONV, userIds: [BOB] }]);
  });
});

describe('connexion et reconnexion', () => {
  it('l’instantané nomme qui épie, jamais soi, et rien quand personne n’épie', async () => {
    const w = setup();
    await w.beat(w.connect(ANA));
    const bob = w.connect(BOB);
    const anaTablet = w.connect(ANA, 'tab');
    await w.peeking.afterAuthentication(bob.socket);
    await w.peeking.afterAuthentication(anaTablet.socket);
    expect(snapshots(bob.direct)).toEqual([{ conversationId: CONV, userIds: [ANA] }]);
    expect(snapshots(anaTablet.direct)).toEqual([]);
  });

  it('un blocage levé, puis l’instantané nomme l’épieur : ce lecteur reçoit ensuite l’arrêt', async () => {
    const w = setup();
    await w.block(ANA, BOB);
    const ana = w.connect(ANA);
    await w.beat(ana);
    await w.base.users.updateMany({ where: { id: ANA }, data: { blockedUserIds: [] } });
    const bob = w.connect(BOB);
    await w.peeking.afterAuthentication(bob.socket);
    expect(snapshots(bob.direct)).toEqual([{ conversationId: CONV, userIds: [ANA] }]);
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_STOP)]);
  });

  it('un aperçu ouvert avant la fin de l’authentification s’annonce ensuite ; fermé entre-temps, non', async () => {
    const w = setup();
    const { socket } = w.cluster.open(null, 'neuve', CONVERSATIONS);
    await w.beat({ socket: socket as never });
    await w.beat({ socket: socket as never }, AUTRE);
    await w.peeking.handleStop(socket as never, { conversationId: AUTRE });
    expect(peeks(w.emissions)).toEqual([]);
    w.authenticate(ANA, 'neuve');
    await w.peeking.afterAuthentication(socket as never);
    expect(peeks(w.emissions)).toEqual([roomWide(SERVER_EVENTS.PEEKING_START)]);
  });

  it('reconnexion avec l’aperçu ouvert : éteint au départ, rallumé par la socket neuve, dont l’échéance est la sienne', async () => {
    const w = setup();
    const before = w.connect(ANA, 'avant');
    await w.beat(before);
    await w.peeking.handleGone(before.id);
    await wait(20_000);
    await w.beat(w.connect(ANA, 'apres'));
    await wait(T.serverExpiryMs - 1);
    expect(peeks(w.emissions).map(e => e.event)).toEqual([
      SERVER_EVENTS.PEEKING_START, SERVER_EVENTS.PEEKING_STOP, SERVER_EVENTS.PEEKING_START,
    ]);
  });
});

describe('plusieurs passerelles', () => {
  it('un appareil d’une AUTRE passerelle épie encore : celui-ci s’arrête sans éteindre', async () => {
    const w = setup();
    const other = w.gateway();
    const phone = w.connect(ANA, 'tel');
    const tablet = other.connect(ANA, 'tab');
    await w.beat(phone);
    await other.beat(tablet);
    await w.peeking.handleStop(phone.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toEqual([]);
    await other.peeking.handleStop(tablet.socket, { conversationId: CONV });
    expect(stops(other.emissions)).toHaveLength(1);
  });

  it('la conversation ouverte sur une AUTRE passerelle : l’aperçu ne s’annonce pas, et un aperçu en cours s’éteint au relais suivant', async () => {
    const w = setup();
    const other = w.gateway();
    const phone = w.connect(ANA, 'tel');
    await w.beat(phone);
    await other.viewing.handleStart(other.connect(ANA, 'tab').socket, { conversationId: CONV });
    await wait(2 * T.renewMs);
    await w.beat(phone);
    expect(peeks(w.emissions).map(e => e.event)).toEqual([SERVER_EVENTS.PEEKING_START, SERVER_EVENTS.PEEKING_STOP]);
  });

  it('l’instantané ne nomme pas un compte qui a la conversation OUVERTE sur une autre passerelle', async () => {
    const w = setup();
    const other = w.gateway();
    await w.beat(w.connect(ANA, 'tel'));
    await w.beat(w.connect(SANG));
    await other.viewing.handleStart(other.connect(ANA, 'tab').socket, { conversationId: CONV });
    const bob = w.connect(BOB);
    await w.peeking.afterAuthentication(bob.socket);
    expect(snapshots(bob.direct)).toEqual([{ conversationId: CONV, userIds: [SANG] }]);
  });

  it('la lecture de grappe qui tombe éteint : 👀 absent ne ment pas, 👀 de trop si', async () => {
    const w = setup();
    const ana = w.connect(ANA);
    await w.beat(ana);
    Object.assign(w.cluster.io, { in: () => ({ fetchSockets: async () => { throw new Error('redis muet'); } }) });
    await w.peeking.handleStop(ana.socket, { conversationId: CONV });
    expect(stops(w.emissions)).toHaveLength(1);
  });
});

describe('ce que la socket déclenche', () => {
  const listening = () => {
    const w = setup();
    const ana = w.connect(ANA);
    const handlers = new Map<string, (data?: unknown) => void>();
    Object.assign(ana.socket, { on: (event: string, handler: (data?: unknown) => void) => handlers.set(event, handler) });
    w.peeking.listen(ana.socket);
    const fire = async (event: string, data?: unknown) => {
      handlers.get(event)?.(data);
      await wait(10);
    };
    return { ...w, fire };
  };

  it.each([
    ['l’arrêt', CLIENT_EVENTS.PEEKING_STOP, { conversationId: CONV }],
    ['l’arrière-plan', CLIENT_EVENTS.PRESENCE_APP_STATE, { foreground: false }],
    ['le départ de la room', CLIENT_EVENTS.CONVERSATION_LEAVE, { conversationId: CONV }],
    ['la déconnexion', 'disconnecting', undefined],
  ])('%s éteint', async (_label, event, data) => {
    const w = listening();
    await w.fire(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    expect(starts(w.emissions)).toHaveLength(1);
    await w.fire(event, data);
    expect(stops(w.emissions)).toHaveLength(1);
  });

  it('le retour au premier plan n’éteint rien', async () => {
    const w = listening();
    await w.fire(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    await w.fire(CLIENT_EVENTS.PRESENCE_APP_STATE, { foreground: true });
    await w.fire(CLIENT_EVENTS.PRESENCE_APP_STATE, undefined);
    expect(stops(w.emissions)).toEqual([]);
  });
});
