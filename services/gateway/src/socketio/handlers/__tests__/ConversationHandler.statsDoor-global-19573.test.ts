/**
 * #19573 — la conversation GLOBALE ne contourne pas la porte (témoin d'audit).
 *
 * `ensureGlobalConversationMembership` crée pour chaque inscrit ordinaire une
 * ligne Participant avec `permissions.canViewHistory: false` : il est donc
 * PLANCHÉISÉ à son `joinedAt` (historyFloor, rang iv), et la route REST
 * `GET /conversations/meeshy/stats` lui sert l'agrégat de sa fenêtre.
 *
 * Défaut CORRIGÉ par #19573 : `resolveLiveStatsWindow` lit désormais la porte par
 * l'ObjectId résolu, jamais par le littéral `meeshy`. Ce témoin garde qu'un
 * `conversation:join { conversationId: 'meeshy' }` ne sert plus à ce lecteur le
 * `messagesPerLanguage` de TOUTE la vie du salon, mais celui de sa fenêtre.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import { ConversationHandler } from '../ConversationHandler';
import { conversationStatsService } from '../../../services/ConversationStatsService';
import { loadReaderHistoryFloor } from '../../../services/historyFloor';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { Socket } from 'socket.io';

const GLOBAL_ID = '507f1f77bcf86cd7994390aa';
const USER_ID = '507f1f77bcf86cd7994390bb';
const SOCKET_ID = 'socket-global-door';
const JOINED_AT = new Date('2026-11-08T00:00:00.000Z');
const BEFORE = new Date('2026-03-04T09:15:00.000Z');
const AFTER = new Date('2026-11-08T10:20:00.000Z');

const MESSAGES = [
  { originalLanguage: 'fr', createdAt: BEFORE },
  { originalLanguage: 'fr', createdAt: BEFORE },
  { originalLanguage: 'en', createdAt: BEFORE },
  { originalLanguage: 'en', createdAt: AFTER },
];

function makePrisma() {
  const globalMemberRow = {
    id: 'participant-global',
    bannedAt: null,
    leftAt: null,
    isActive: true,
    role: 'member',
    joinedAt: JOINED_AT,
    shareLinkId: null,
    historyVisibleFrom: null,
    permissions: { canViewHistory: false },
    anonymousSession: null,
    user: { role: 'USER' },
  };
  const groupBy = jest.fn<any>().mockImplementation(async (args: any) => {
    const gte: Date | undefined = args?.where?.createdAt?.gte;
    const rows = gte ? MESSAGES.filter((m) => m.createdAt.getTime() >= gte.getTime()) : MESSAGES;
    const counts = new Map<string, number>();
    for (const m of rows) counts.set(m.originalLanguage, (counts.get(m.originalLanguage) ?? 0) + 1);
    return [...counts].map(([originalLanguage, all]) => ({ originalLanguage, _count: { _all: all } }));
  });
  return {
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({ id: GLOBAL_ID, identifier: 'meeshy' }),
      findFirst: jest.fn<any>().mockResolvedValue({ id: GLOBAL_ID, identifier: 'meeshy' }),
    },
    participant: {
      findFirst: jest.fn<any>().mockImplementation(async (args: any) => {
        if (args?.where?.conversationId !== GLOBAL_ID) {
          throw new Error(`Malformed ObjectID: ${String(args?.where?.conversationId)}`);
        }
        return globalMemberRow;
      }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    conversationShareLink: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: { groupBy },
    user: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

function makeHandler(prisma: unknown) {
  return new ConversationHandler({
    prisma: prisma as never,
    connectedUsers: new Map([[USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', resolvedLanguages: [], userId: USER_ID }]]) as never,
    socketToUser: new Map([[SOCKET_ID, USER_ID]]),
    readStatusService: {
      measureUnreadCount: jest.fn<any>().mockResolvedValue({ complete: true, count: 0 }),
      getLatestMessageSummary: jest.fn<any>().mockResolvedValue({ totalMembers: 0, deliveredCount: 0, readCount: 0 }),
    } as never,
    presenceViewer: jest.fn<any>().mockResolvedValue({ userId: USER_ID, role: 'USER' }),
    presenceVisibility: { resolveForPresenceEvent: jest.fn<any>().mockResolvedValue(new Map()) } as never,
  });
}

function makeSocket(): Socket {
  return { id: SOCKET_ID, emit: jest.fn(), join: jest.fn(), leave: jest.fn() } as unknown as Socket;
}

const statsOf = (socket: Socket) =>
  (socket.emit as jest.Mock<any>).mock.calls
    .filter(([event]) => event === SERVER_EVENTS.CONVERSATION_STATS)
    .map(([, payload]) => (payload as { stats: { messagesPerLanguage: Record<string, number> } }).stats.messagesPerLanguage);

describe('#19573 — le salon global et sa porte', () => {
  it('le lecteur ordinaire du salon global EST planchéisé par la loi que la route REST applique', async () => {
    const floor = await loadReaderHistoryFloor(makePrisma() as never, {
      conversationId: GLOBAL_ID,
      reader: { kind: 'user', userId: USER_ID },
    });
    expect(floor?.toISOString()).toBe(JOINED_AT.toISOString());
  });

  it('rejoint par son ObjectId, le salon global sert la fenêtre du lecteur', async () => {
    conversationStatsService.invalidate(GLOBAL_ID);
    const socket = makeSocket();
    await makeHandler(makePrisma()).handleConversationJoin(socket, { conversationId: GLOBAL_ID });
    expect(statsOf(socket)).toEqual([{ en: 1 }]);
  });

  it('rejoint par le littéral « meeshy », le MÊME lecteur ne reçoit que sa fenêtre', async () => {
    conversationStatsService.invalidate('meeshy');
    const socket = makeSocket();
    await makeHandler(makePrisma()).handleConversationJoin(socket, { conversationId: 'meeshy' });
    expect(statsOf(socket)).toEqual([{ en: 1 }]);
  });
});
