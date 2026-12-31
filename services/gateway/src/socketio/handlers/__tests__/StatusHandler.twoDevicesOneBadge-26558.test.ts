/**
 * Une personne, deux appareils, une seule pastille « écrit… » (#26558).
 *
 * La pastille est PAR COMPTE : elle reste tant qu'un appareil écrit, et la dernière fin l'éteint chez
 * tous ceux qui l'ont vue s'allumer, par l'un ou l'autre appareil. Chaque scène rend ce que VOIT un
 * lecteur : un début reçu l'allume, une fin reçue l'éteint.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import type { TypingDeviceIO } from '../../typingDeviceRegistry';
import { CONV_ID, USER_ID, makeConnectedUsers, makeHandler, makePrisma, makePrivacyService, makeSocket } from './status-handler-fixtures';

const id = (digit: string): string => digit.repeat(24);
const FRIEND = id('a');
const OTHER = id('b');
const STRANGER = id('c');
const GUEST = id('d');
const PHONE = 'socket-phone';
const LAPTOP = 'socket-laptop';

function scene() {
  const state = { occupants: [USER_ID, FRIEND, OTHER, STRANGER, GUEST], blockers: [] as string[], showsTyping: true };
  const heard: Array<{ reader: string; event: string }> = [];
  const everyone = [USER_ID, FRIEND, OTHER, STRANGER];
  const table = (rows: () => MongoDocument[]) =>
    jest.fn(async (args: { where: MongoDocument }) => rows().filter((row) => matchesMongoWhere(row, args.where)));
  const prisma = {
    ...makePrisma({
      participant: {
        findMany: table(() => [...everyone.map((userId, n) => ({ id: `p-${n}`, userId })), { id: GUEST }]
          .map((row) => ({ conversationId: CONV_ID, isActive: true, bannedAt: null, leftAt: null, ...row }))),
        findFirst: jest.fn(async () => ({ id: 'p-0', conversationId: CONV_ID, userId: USER_ID, isActive: true })),
      },
      friendRequest: { findMany: table(() => [FRIEND, OTHER].map((senderId) => ({ senderId, receiverId: USER_ID, status: 'accepted', respondedAt: new Date(0), updatedAt: new Date(0) }))) },
      userRelation: { findMany: table(() => []) },
      communityMember: { findMany: jest.fn(async () => []) },
    }),
    user: {
      findMany: table(() => everyone.map((userId) => ({
        id: userId, username: userId, displayName: userId, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null, birthDate: null,
        blockedUserIds: state.blockers.includes(userId) ? [USER_ID] : [],
      }))),
      findRaw: jest.fn(async () => state.blockers.map((blocker) => ({ _id: { $oid: blocker } }))),
      findUnique: jest.fn(async () => ({ id: USER_ID, username: 'alice', displayName: 'Alice', firstName: null, lastName: null, blockedUserIds: [] })),
    },
  };
  const io: TypingDeviceIO = {
    in: () => ({
      fetchSockets: async () => state.occupants.map((key) => ({
        id: `socket-of-${key}`, rooms: new Set([ROOMS.user(key), ROOMS.conversation(CONV_ID)]), data: {} as unknown,
      })),
    }),
  };
  const deliver = (event: string, except: readonly string[]) => {
    state.occupants.filter((key) => key !== USER_ID && !except.includes(ROOMS.user(key))).forEach((reader) => heard.push({ reader, event }));
  };
  const device = (socketId: string) => makeSocket({
    id: socketId,
    to: jest.fn((room: string | string[]) => {
      const conversation = room === ROOMS.conversation(CONV_ID);
      return {
        emit: (event: string) => { if (conversation) deliver(event, []); },
        except: (rooms: string[]) => ({ emit: (event: string) => deliver(event, rooms) }),
      };
    }),
  });
  const sockets = { [PHONE]: device(PHONE), [LAPTOP]: device(LAPTOP) };
  const handler = makeHandler({
    prisma, io, connectedUsers: makeConnectedUsers(),
    privacyPreferencesService: { ...makePrivacyService(), shouldShowTypingIndicator: jest.fn(async () => state.showsTyping) },
    socketToUser: new Map([[PHONE, USER_ID], [LAPTOP, USER_ID]]), userSockets: new Map([[USER_ID, new Set([PHONE, LAPTOP])]]),
  });
  const heardBy = (key: string) => heard.filter((one) => one.reader === key).map((one) => one.event);
  return {
    state, heardBy,
    sees: (key: string) => heardBy(key).at(-1) === SERVER_EVENTS.TYPING_START,
    start: (socketId: string) => handler.handleTypingStart(sockets[socketId], { conversationId: CONV_ID }),
    stop: (socketId: string) => handler.handleTypingStop(sockets[socketId], { conversationId: CONV_ID }),
    cut: (socketId: string) => handler.handleSocketDisconnecting(
      socketId, (_room, event, _data, except) => deliver(event, except ?? []), new Set([PHONE, LAPTOP].filter((other) => other !== socketId)),
    ),
    leaves: (key: string) => { state.occupants = state.occupants.filter((one) => one !== key); },
    returns: (key: string) => { state.occupants = [...state.occupants, key]; },
  };
}

describe('deux appareils d’une même personne n’ont qu’une pastille', () => {
  const clock = jest.spyOn(Date, 'now');
  let now = 1_800_000_000_000;
  clock.mockImplementation(() => now);
  const later = (ms: number) => { now += ms; };
  afterEach(() => later(60_000));

  it.each([['une fin', 'stop'], ['une coupure', 'cut']] as const)('%s sur l’un laisse la pastille de l’autre, et la dernière fin l’éteint partout', async (_what, how) => {
    const s = scene();
    await s.start(PHONE);
    later(500);
    await s.start(LAPTOP);
    await s[how](PHONE);
    // #14478 : l'invité-lecteur ne reçoit jamais la frappe d'un inscrit.
    expect([FRIEND, OTHER, GUEST, STRANGER].map(s.sees)).toEqual([true, true, false, false]);
    await s.stop(LAPTOP);
    expect([FRIEND, OTHER, GUEST, STRANGER].map(s.sees)).toEqual([false, false, false, false]);
  });

  it.each([
    ['le second appareil avait déjà annoncé sa frappe', 'stop', true],
    ['le second appareil avait déjà annoncé sa frappe, le premier se coupe', 'cut', true],
    ['le second appareil n’annonce la sienne qu’après', 'stop', false],
    ['le second appareil n’annonce la sienne qu’après, le premier se coupe', 'cut', false],
  ] as const)('un lecteur absent un instant ne garde pas la pastille allumée par le premier appareil — %s', async (_when, how, announcedBefore) => {
    const s = scene();
    await s.start(PHONE);
    later(500);
    if (!announcedBefore) await s.start(LAPTOP);
    s.leaves(FRIEND);
    later(2_500);
    if (announcedBefore) await s.start(LAPTOP);
    await s[how](PHONE);
    if (!announcedBefore) await s.start(LAPTOP);
    s.returns(FRIEND);
    expect(s.sees(FRIEND)).toBe(true);
    await s.stop(LAPTOP);
    expect(s.sees(FRIEND)).toBe(false);
  });

  it('un seul appareil : le même lecteur, absent le même instant, voit déjà la pastille s’éteindre', async () => {
    const s = scene();
    await s.start(PHONE);
    s.leaves(FRIEND);
    later(3_000);
    await s.start(PHONE);
    s.returns(FRIEND);
    await s.stop(PHONE);
    expect(s.sees(FRIEND)).toBe(false);
  });

  it('la loi se repose à la dernière fin : un blocage survenu entre-temps la coupe, un arrivé n’apprend rien', async () => {
    const s = scene();
    s.leaves(OTHER);
    await s.start(PHONE);
    s.leaves(FRIEND);
    later(3_000);
    await s.start(LAPTOP);
    await s.stop(PHONE);
    s.returns(FRIEND);
    s.returns(OTHER);
    s.state.blockers = [FRIEND];
    // #14478 : le verdict par paire est en cache (TTL 30 s) — il faut passer
    // le TTL pour que la dernière fin repose la loi et coupe le blocage.
    later(31_000);
    await s.stop(LAPTOP);
    expect(s.heardBy(FRIEND)).toEqual([SERVER_EVENTS.TYPING_START]);
    expect(s.heardBy(OTHER)).toEqual([]);
    expect(s.heardBy(STRANGER)).toEqual([]);
    expect(s.sees(GUEST)).toBe(false);
  });

  describe('l’indicateur de frappe se coupe ou se rallume pendant que la personne écrit', () => {
    const order = [
      ['l’appareil qui avait annoncé sa frappe s’arrête en dernier', LAPTOP, PHONE],
      ['l’appareil dont la frappe est retenue s’arrête en dernier', PHONE, LAPTOP],
    ] as const;

    it.each(order)('coupé sur le second appareil : la fin éteint la pastille chez ceux qui l’ont vue, et n’apprend rien aux autres — %s', async (_when, first, last) => {
      const s = scene();
      s.leaves(OTHER);
      await s.start(PHONE);
      s.state.showsTyping = false;
      later(3_000);
      await s.start(LAPTOP);
      await s.stop(first);
      s.returns(OTHER);
      // #14478 : l'invité ne voit jamais la frappe d'un inscrit.
      expect([FRIEND, GUEST].map(s.sees)).toEqual([true, false]);
      await s.stop(last);
      expect([FRIEND, GUEST].map(s.sees)).toEqual([false, false]);
      expect([OTHER, STRANGER].flatMap(s.heardBy)).toEqual([]);
    });

    it.each(order)('rallumé sur le premier appareil : la fin éteint la pastille chez ceux qui l’ont vue, et n’apprend rien aux autres — %s', async (_when, first, last) => {
      const s = scene();
      s.leaves(OTHER);
      s.state.showsTyping = false;
      await s.start(LAPTOP);
      s.state.showsTyping = true;
      later(3_000);
      await s.start(PHONE);
      await s.stop(first);
      s.returns(OTHER);
      // #14478 : l'invité ne voit jamais la frappe d'un inscrit.
      expect([FRIEND, GUEST].map(s.sees)).toEqual([true, false]);
      await s.stop(last);
      expect([FRIEND, GUEST].map(s.sees)).toEqual([false, false]);
      expect([OTHER, STRANGER].flatMap(s.heardBy)).toEqual([]);
    });

    it('un seul appareil : la même loi', async () => {
      const s = scene();
      s.leaves(OTHER);
      await s.start(PHONE);
      s.state.showsTyping = false;
      later(3_000);
      await s.start(PHONE);
      s.returns(OTHER);
      await s.stop(PHONE);
      expect([FRIEND, GUEST].map(s.sees)).toEqual([false, false]);
      expect([OTHER, STRANGER].flatMap(s.heardBy)).toEqual([]);
    });

    it('coupé du début à la fin sur les deux appareils : personne n’apprend rien', async () => {
      const s = scene();
      s.state.showsTyping = false;
      await s.start(PHONE);
      later(3_000);
      await s.start(LAPTOP);
      await s.stop(PHONE);
      await s.stop(LAPTOP);
      expect([FRIEND, OTHER, STRANGER, GUEST].flatMap(s.heardBy)).toEqual([]);
    });
  });

  it('seul avec un invité au premier début : le compte arrivé ensuite n’apprend rien de la fin', async () => {
    const s = scene();
    [FRIEND, OTHER, STRANGER].forEach(s.leaves);
    await s.start(PHONE);
    s.returns(FRIEND);
    await s.stop(PHONE);
    // #14478 : l'invité seul au début ne reçoit ni le début ni la fin.
    expect(s.heardBy(GUEST)).toEqual([]);
    expect(s.heardBy(FRIEND)).toEqual([]);
  });
});
