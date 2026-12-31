/**
 * Arrêter d'écrire ne rejuge pas toute la room que le début vient de juger (#26459).
 *
 * Le début relit la participation et la loi pour chaque occupant. La fin ne montre rien de neuf : la loi
 * se repose à ceux qui ont vu le début, et à eux seuls. Un blocage ou une baisse survenus entre les deux
 * coupent aussi la fin (#21083).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import type { TypingDeviceIO } from '../../typingDeviceRegistry';
import { CONV_ID, SOCKET_ID, USER_ID, makeConnectedUsers, makeHandler, makePrisma, makePrivacyService, makeSocket } from './status-handler-fixtures';
import { TypingDeniedCache } from '../typingDeniedCache';

const id = (digit: string): string => digit.repeat(24);
const FRIEND = id('a');
const LATECOMER = id('b');
const STRANGER = id('c');
const GUEST = id('d');

type World = { occupants: string[]; blockers: string[]; blockedByTyper: string[]; friends: string[] };

function scene(over: Partial<World> = {}, options: { showsTyping?: boolean } = {}) {
  const state: World = { occupants: [USER_ID, FRIEND, STRANGER, GUEST], blockers: [], blockedByTyper: [], friends: [FRIEND, LATECOMER], ...over };
  const everyone = [USER_ID, FRIEND, LATECOMER, STRANGER];
  const reads = { participants: 0, judged: new Set<string>() };
  const table = (rows: () => MongoDocument[]) => jest.fn(async (args: { where: MongoDocument }) => {
    return rows().filter((row) => matchesMongoWhere(row, args.where));
  });
  const users = table(() => everyone.map((userId) => ({
    id: userId, username: userId, displayName: userId, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null, birthDate: null,
    blockedUserIds: state.blockers.includes(userId) ? [USER_ID] : [],
  })));
  const prisma = {
    ...makePrisma({
      participant: {
        findMany: jest.fn(async (args: { where: MongoDocument }) => {
          reads.participants += 1;
          return [...everyone.map((userId, n) => ({ id: `p-${n}`, userId })), { id: GUEST }]
            .map((row) => ({ conversationId: CONV_ID, isActive: true, bannedAt: null, leftAt: null, ...row }))
            .filter((row) => matchesMongoWhere(row, args.where));
        }),
        findFirst: jest.fn(async () => ({ id: 'p-0', conversationId: CONV_ID, userId: USER_ID, isActive: true })),
      },
      friendRequest: { findMany: table(() => state.friends.map((friend) => ({ senderId: friend, receiverId: USER_ID, status: 'accepted', respondedAt: new Date(0), updatedAt: new Date(0) }))) },
      userRelation: { findMany: table(() => []) },
      communityMember: { findMany: jest.fn(async () => []) },
    }),
    user: {
      findMany: jest.fn(async (args: { where: MongoDocument }) => {
        ((args.where.id as { in?: string[] } | undefined)?.in ?? []).filter((key) => key !== USER_ID).forEach((key) => reads.judged.add(key));
        return users(args);
      }),
      findRaw: jest.fn(async () => state.blockers.map((blocker) => ({ _id: { $oid: blocker } }))),
      findUnique: jest.fn(async () =>
        ({ id: USER_ID, username: 'alice', displayName: 'Alice', firstName: null, lastName: null, blockedUserIds: state.blockedByTyper })),
    },
  };
  const io: TypingDeviceIO = {
    in: () => ({
      fetchSockets: async () => state.occupants.map((key) => ({
        id: `socket-of-${key}`, rooms: new Set([ROOMS.user(key), ROOMS.conversation(CONV_ID)]), data: {} as unknown,
      })),
    }),
  };
  const sent: Array<{ event: string; except: string[] }> = [];
  const socket = makeSocket({
    to: jest.fn(() => ({
      emit: (event: string) => { sent.push({ event, except: [] }); },
      except: (rooms: string[]) => ({ emit: (event: string) => { sent.push({ event, except: rooms }); } }),
    })),
  });
  // #14478 — verdict par paire en cache (TTL 30 s) : `advanceClock` fait
  // expirer le verdict du début avant la fin, pour que la re-jugée du `stop`
  // soit atteignable sans exiger la fraîcheur immédiate que le cache retire.
  let now = 1_000_000;
  const handler = makeHandler({
    prisma, io, connectedUsers: makeConnectedUsers(), privacyPreferencesService: makePrivacyService(options.showsTyping ?? true),
    deniedCache: new TypingDeniedCache(prisma as never, { now: () => now }),
  });
  const receives = (index: number, key: string): boolean => state.occupants.includes(key) && !sent[index].except.includes(ROOMS.user(key));
  return {
    state, reads, sent, handler, socket, prisma, receives,
    start: () => handler.handleTypingStart(socket, { conversationId: CONV_ID }),
    stop: () => handler.handleTypingStop(socket, { conversationId: CONV_ID }),
    forgetReads: () => { reads.participants = 0; reads.judged.clear(); },
    advanceClock: () => { now += 30_001; },
  };
}

describe('la fin de frappe réutilise l’audience du début', () => {
  it('ne relit ni la participation ni les refusés, et atteint ceux qui ont vu le début (l\'invité, lui, est exclu par #14478)', async () => {
    const s = scene();
    await s.start();
    expect(s.reads).toEqual({ participants: 1, judged: new Set([FRIEND, STRANGER]) });
    s.forgetReads();
    s.advanceClock();
    await s.stop();

    expect(s.sent.map((one) => one.event)).toEqual([SERVER_EVENTS.TYPING_START, SERVER_EVENTS.TYPING_STOP]);
    expect([0, 1].map((n) => [FRIEND, GUEST, STRANGER].map((key) => s.receives(n, key)))).toEqual([[true, false, false], [true, false, false]]);
    expect(s.reads).toEqual({ participants: 0, judged: new Set([FRIEND]) });
  });

  it.each([
    ['le lecteur a bloqué l’auteur', { blockers: [FRIEND] }],
    ['l’auteur a bloqué le lecteur', { blockedByTyper: [FRIEND] }],
    ['le lien est descendu sous le cercle', { friends: [] }],
  ])('ce qui sépare pendant la frappe coupe la fin — %s', async (_sens, change) => {
    const s = scene();
    await s.start();
    Object.assign(s.state, change);
    s.advanceClock();
    await s.stop();
    expect([s.receives(0, FRIEND), s.receives(1, FRIEND)]).toEqual([true, false]);
  });

  it('un arrivé entre les deux n’a rien vu : la fin ne lui apprend rien', async () => {
    const s = scene();
    await s.start();
    s.state.occupants.push(LATECOMER);
    await s.stop();
    expect(s.receives(1, LATECOMER)).toBe(false);
    expect(s.receives(1, FRIEND)).toBe(true);
  });

  it.each(['user', 'userRelation', 'friendRequest'] as const)('une lecture de %s en panne tait la fin : jamais une diffusion non jugée', async (model) => {
    const s = scene();
    await s.start();
    s.advanceClock();
    (s.prisma as any)[model].findMany.mockRejectedValue(new Error('mongo down'));
    await s.stop();
    expect(s.sent.map((one) => one.event)).toEqual([SERVER_EVENTS.TYPING_START]);
  });

  it('une déconnexion en pleine frappe suit la même règle', async () => {
    const s = scene();
    await s.start();
    s.state.occupants.push(LATECOMER);
    s.forgetReads();
    s.advanceClock();
    const broadcast = jest.fn();
    await s.handler.handleSocketDisconnecting(SOCKET_ID, broadcast);

    expect(broadcast).toHaveBeenCalledTimes(1);
    expect([...(broadcast.mock.calls[0][3] as string[])].sort()).toEqual([ROOMS.user(LATECOMER), ROOMS.user(STRANGER), ROOMS.user(GUEST)].sort());
    expect(s.reads).toEqual({ participants: 0, judged: new Set([FRIEND]) });
  });

  it('un début jamais émis laisse la loi entière juger la fin', async () => {
    const s = scene({ blockers: [FRIEND] });
    s.prisma.participant.findMany.mockRejectedValueOnce(new Error('mongo down') as never);
    await s.start();
    expect(s.sent).toEqual([]);
    s.forgetReads();
    await s.stop();
    expect(s.reads.participants).toBe(1);
    expect(s.receives(0, FRIEND)).toBe(false);
  });
});
