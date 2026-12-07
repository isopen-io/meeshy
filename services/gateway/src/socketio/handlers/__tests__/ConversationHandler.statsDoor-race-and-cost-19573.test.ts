/**
 * Audit #19573/#19574 — témoins d'attaque : course de la porte (A), coût du comptage
 * fenêtré (B), compteur de liens d'une ligne scellée (C).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { ConversationHandler } from '../ConversationHandler';
import { conversationStatsService } from '../../../services/ConversationStatsService';
import { ConversationMessageStatsService } from '../../../services/ConversationMessageStatsService';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { Socket } from 'socket.io';

const CONV_ID = '507f1f77bcf86cd7994391a1';
const USER_ID = '507f1f77bcf86cd7994391a2';
const SOCKET_ID = 'socket-audit';
const FLOOR = new Date('2026-11-08T00:00:00.000Z');
const MESSAGES = [
  { originalLanguage: 'fr', createdAt: new Date('2026-03-04T09:15:00.000Z') },
  { originalLanguage: 'fr', createdAt: new Date('2026-03-04T09:15:00.000Z') },
  { originalLanguage: 'en', createdAt: new Date('2026-03-04T09:15:00.000Z') },
  { originalLanguage: 'en', createdAt: new Date('2026-11-08T10:20:00.000Z') },
];

function makePrisma(opts: { rowVanishesAfterMembershipCheck?: boolean } = {}) {
  const flooredRow = {
    id: 'participant-1', bannedAt: null, leftAt: null, isActive: true, role: 'member', joinedAt: FLOOR,
    shareLinkId: 'lien', historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
  };
  const groupBy = jest.fn<any>().mockImplementation(async (args: any) => {
    const gte: Date | undefined = args?.where?.createdAt?.gte;
    const rows = gte ? MESSAGES.filter((m) => m.createdAt.getTime() >= gte.getTime()) : MESSAGES;
    const counts = new Map<string, number>();
    for (const m of rows) counts.set(m.originalLanguage, (counts.get(m.originalLanguage) ?? 0) + 1);
    return [...counts].map(([originalLanguage, all]) => ({ originalLanguage, _count: { _all: all } }));
  });
  const participantFindFirst = jest.fn<any>().mockImplementation(async (args: any) => {
    // Contrôle d'appartenance de la jonction : `where` sans `isActive`.
    if (args?.where?.isActive === undefined) return flooredRow;
    // Lectures de la porte (`isActive: true`) : la ligne a été quittée entre-temps.
    return opts.rowVanishesAfterMembershipCheck ? null : flooredRow;
  });
  return {
    prisma: {
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'conv' }),
        findFirst: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'conv' }),
      },
      participant: { findFirst: participantFindFirst, findMany: jest.fn<any>().mockResolvedValue([]) },
      conversationShareLink: {
        findUnique: jest.fn<any>().mockResolvedValue({ id: 'lien', allowViewHistory: false, expiresAt: null }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { groupBy },
      user: { findMany: jest.fn<any>().mockResolvedValue([]) },
    },
    groupBy,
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

const makeSocket = () => ({ id: SOCKET_ID, emit: jest.fn(), join: jest.fn(), leave: jest.fn() }) as unknown as Socket;
const statsOf = (socket: Socket) =>
  (socket.emit as jest.Mock<any>).mock.calls
    .filter(([event]) => event === SERVER_EVENTS.CONVERSATION_STATS)
    .map(([, payload]) => (payload as { stats: { messagesPerLanguage: Record<string, number> } }).stats.messagesPerLanguage);

describe('A — la porte rend « whole » quand la ligne a disparu entre l’appartenance et la porte', () => {
  it('un membre à plancher qui quitte PENDANT la jonction ne reçoit pas l’agrégat de toute la vie', async () => {
    conversationStatsService.invalidate(CONV_ID);
    const { prisma } = makePrisma({ rowVanishesAfterMembershipCheck: true });
    const socket = makeSocket();
    await makeHandler(prisma).handleConversationJoin(socket, { conversationId: CONV_ID });
    // Attendu (fail-closed) : rien, ou la fenêtre { en: 1 }. Jamais { fr: 2, en: 2 }.
    expect(statsOf(socket)).not.toContainEqual({ fr: 2, en: 2 });
    expect(statsOf(socket)).toEqual([]);
  });
});

describe('B — coût : le comptage fenêtré n’est pas mis en cache, une agrégation par jonction', () => {
  it('dix jonctions d’un lecteur à plancher = dix agrégations sur la fenêtre (le chemin « whole » en fait une)', async () => {
    conversationStatsService.invalidate(CONV_ID);
    const floored = makePrisma();
    const handler = makeHandler(floored.prisma);
    for (let i = 0; i < 10; i += 1) await handler.sendConversationStatsToSocket(makeSocket(), CONV_ID);
    const windowed = floored.groupBy.mock.calls.filter(([a]: any) => a?.where?.createdAt?.gte).length;
    console.log(`[mesure] agrégations fenêtrées pour 10 jonctions : ${windowed}`);
    expect(windowed).toBeLessThanOrEqual(1);
  });
});

describe('C — linkCount d’une conversation scellée au repos (#19574)', () => {
  function statefulPrisma() {
    const row: Record<string, any> = {
      conversationId: CONV_ID, totalMessages: 0, totalWords: 0, totalCharacters: 0, textMessages: 0,
      imageCount: 0, audioCount: 0, videoCount: 0, fileCount: 0, locationCount: 0, linkCount: 0,
      participantStats: {}, dailyActivity: {}, hourlyDistribution: {}, languageDistribution: {},
    };
    const apply = (data: Record<string, any>) => {
      for (const [k, v] of Object.entries(data)) {
        if (v === undefined) continue;
        if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
        else if (v && typeof v === 'object' && 'decrement' in v) row[k] = (row[k] ?? 0) - v.decrement;
        else row[k] = v;
      }
    };
    return {
      row,
      prisma: {
        conversationMessageStats: {
          findUnique: jest.fn<any>().mockImplementation(async () => ({ ...row })),
          update: jest.fn<any>().mockImplementation(async ({ data }: any) => { apply(data); return { ...row }; }),
        },
      },
    };
  }

  it('envoi scellé (contenu de ligne vide) puis édition qui retire le lien : le compteur ne descend pas sous zéro', async () => {
    const service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, { cache: new Map(), flooredCache: new Map(), recomputing: new Map(), backfilling: new Map(), ttlMs: 1000, maxFlooredWindows: 32 });
    const { prisma, row } = statefulPrisma();
    // messagePostSaveEffects passe `message.content` = contenu de LIGNE, '' quand le texte est scellé au repos.
    await service.onNewMessage(prisma as never, CONV_ID, USER_ID, '', [], 'fr', 'text');
    // messageEditEffects passe le texte CLAIR (atRestEdit.previousTextOf + texte neuf).
    await service.onMessageEdited(prisma as never, CONV_ID, USER_ID, 'voir https://exemple.org', 'plus de lien');
    console.log(`[mesure] linkCount après envoi scellé + édition : ${row.linkCount}`);
    expect(row.linkCount).toBeGreaterThanOrEqual(0);
  });

  it('une édition ne retire jamais plus de liens que le compteur n’en porte', async () => {
    const service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, { cache: new Map(), flooredCache: new Map(), recomputing: new Map(), backfilling: new Map(), ttlMs: 1000, maxFlooredWindows: 32 });
    const { prisma, row } = statefulPrisma();
    row.linkCount = 1;
    await service.onMessageEdited(prisma as never, CONV_ID, USER_ID, 'voir https://exemple.org', 'plus de lien');
    await service.onMessageEdited(prisma as never, CONV_ID, USER_ID, 'voir https://exemple.org', 'plus de lien');
    expect(row.linkCount).toBe(0);
  });

  it('un message de position ne compte pas comme un message à lien, à l’édition non plus', async () => {
    const service = Object.create(ConversationMessageStatsService.prototype) as ConversationMessageStatsService;
    Object.assign(service, { cache: new Map(), flooredCache: new Map(), recomputing: new Map(), backfilling: new Map(), ttlMs: 1000, maxFlooredWindows: 32 });
    const { prisma, row } = statefulPrisma();
    await service.onMessageEdited(prisma as never, CONV_ID, USER_ID, 'ici', 'https://maps.example.org/x', 'location');
    expect(row.linkCount).toBe(0);
  });
});
