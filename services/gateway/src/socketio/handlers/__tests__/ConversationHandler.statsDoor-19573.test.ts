/**
 * `conversation:stats` poussé à la jonction (#19573) — **la même porte que
 * `GET /conversations/:id/stats`**.
 *
 * La route REST refuse un lien ÉCHU (`readerShareLinkHasExpired`) et borne
 * l'agrégat au plancher du lecteur (#17076). L'émission temps réel, elle, ne
 * posait que le contrôle d'appartenance de la jonction : un inscrit admis par
 * un lien `allowViewHistory: false`, ou dont le lien a expiré, recevait à
 * chaque ouverture le volume TOTAL de messages par langue — y compris d'avant
 * son arrivée et d'après l'expiration. C'est exactement ce que la route lui
 * refuse.
 *
 * Le témoin au rang nominal (lecteur sans lien) est vert des deux côtés par
 * construction ; il interdit seulement de payer le correctif en retirant
 * l'événement à tout le monde.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import { ConversationHandler } from '../ConversationHandler';
import { conversationStatsService } from '../../../services/ConversationStatsService';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { Socket } from 'socket.io';

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const SOCKET_ID = 'socket-stats-door';
const FLOOR = new Date('2026-11-08T00:00:00.000Z');
const BEFORE_FLOOR = new Date('2026-03-04T09:15:00.000Z');
const AFTER_FLOOR = new Date('2026-11-08T10:20:00.000Z');

type Message = { originalLanguage: string; createdAt: Date };

/** Trois messages d'avant l'arrivée du lecteur, un seul d'après. */
const MESSAGES: Message[] = [
  { originalLanguage: 'fr', createdAt: BEFORE_FLOOR },
  { originalLanguage: 'fr', createdAt: BEFORE_FLOOR },
  { originalLanguage: 'en', createdAt: BEFORE_FLOOR },
  { originalLanguage: 'en', createdAt: AFTER_FLOOR },
];

type LinkRow = { id: string; allowViewHistory: boolean; expiresAt: Date | null } | null;

/**
 * Le double APPLIQUE la borne `createdAt.gte` que le code lui passe : un double
 * qui rendrait tout quelle que soit la requête ferait passer le témoin sur une
 * borne jamais envoyée.
 */
function makePrisma({ link, shareLinkId }: { link: LinkRow; shareLinkId: string | null }) {
  const participantRow = {
    id: 'participant-1',
    bannedAt: null,
    leftAt: null,
    isActive: true,
    role: 'member',
    joinedAt: FLOOR,
    shareLinkId,
    historyVisibleFrom: null,
    permissions: null,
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
    prisma: {
      conversation: { findFirst: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'conv' }) },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue(participantRow),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      conversationShareLink: {
        findUnique: jest.fn<any>().mockResolvedValue(link),
        findMany: jest.fn<any>().mockResolvedValue(link ? [link] : []),
      },
      userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { groupBy },
      user: { findMany: jest.fn<any>().mockResolvedValue([]) },
    },
    groupBy,
  };
}

function makeHandler(prisma: unknown, { registered = true }: { registered?: boolean } = {}) {
  const connectedUsers = new Map(
    registered
      ? [[USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', resolvedLanguages: [], userId: USER_ID }]]
      : [],
  );
  return new ConversationHandler({
    prisma: prisma as never,
    connectedUsers: connectedUsers as never,
    socketToUser: new Map(registered ? [[SOCKET_ID, USER_ID]] : []),
    readStatusService: { measureUnreadCount: jest.fn() } as never,
    presenceViewer: jest.fn<any>().mockResolvedValue({ userId: USER_ID, role: 'USER' }),
    presenceVisibility: { resolveForPresenceEvent: jest.fn<any>().mockResolvedValue(new Map()) } as never,
  });
}

function makeSocket(): Socket {
  return { id: SOCKET_ID, emit: jest.fn(), join: jest.fn(), leave: jest.fn() } as unknown as Socket;
}

const emittedStats = (socket: Socket) =>
  (socket.emit as jest.Mock<any>).mock.calls.filter(([event]) => event === SERVER_EVENTS.CONVERSATION_STATS);

describe('conversation:stats passe la porte de GET /conversations/:id/stats (#19573)', () => {
  beforeEach(() => {
    conversationStatsService.invalidate(CONV_ID);
  });

  it('un lien allowViewHistory:false ⇒ messagesPerLanguage ne compte que la fenêtre du lecteur', async () => {
    const { prisma, groupBy } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const [[, payload]] = emittedStats(socket) as [[string, { stats: { messagesPerLanguage: Record<string, number> } }]];
    expect(payload.stats.messagesPerLanguage).toEqual({ en: 1 });
    const bounds = groupBy.mock.calls.map(([args]: any) => args?.where?.createdAt?.gte?.toISOString());
    expect(bounds).toContain(FLOOR.toISOString());
  });

  it('un lien ÉCHU ⇒ aucune émission', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: new Date('2026-11-09T00:00:00.000Z') },
      shareLinkId: 'lien',
    });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    expect(emittedStats(socket)).toHaveLength(0);
  });

  it('un lien échu qui ACCORDE l’historique n’ouvre pas davantage — la porte précède le plancher', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: true, expiresAt: new Date('2026-11-09T00:00:00.000Z') },
      shareLinkId: 'lien',
    });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    expect(emittedStats(socket)).toHaveLength(0);
  });

  it('une lecture de porte qui ÉCHOUE n’émet rien — fail-closed, jamais l’agrégat de tous', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    prisma.conversationShareLink.findUnique.mockRejectedValue(new Error('base illisible'));
    const socket = makeSocket();

    await expect(makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID)).resolves.toBeUndefined();

    expect(emittedStats(socket)).toHaveLength(0);
  });

  /**
   * Une porte qui ne sait pas QUI lit n'ouvre pas : un socket que les tables de
   * connexion ne connaissent plus (déconnexion pendant la jonction) ne reçoit
   * jamais l'agrégat de toute la conversation — le défaut d'avant aurait servi
   * précisément ce que la porte refuse au lecteur à plancher.
   */
  it('un socket dont le lecteur est INCONNU ne reçoit rien — fail-closed', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    const socket = makeSocket();

    await makeHandler(prisma, { registered: false }).sendConversationStatsToSocket(socket, CONV_ID);

    expect(emittedStats(socket)).toHaveLength(0);
  });

  /**
   * Témoin NÉGATIF — vert des deux côtés : sans lien, la règle juste et le
   * défaut rendent la même charge. Il interdit de payer le correctif en
   * retirant l'événement à tout le monde.
   */
  it('sans lien, le lecteur reçoit l’agrégat de toute la conversation', async () => {
    const { prisma } = makePrisma({ link: null, shareLinkId: null });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const [[, payload]] = emittedStats(socket) as [[string, { stats: { messagesPerLanguage: Record<string, number> } }]];
    expect(payload.stats.messagesPerLanguage).toEqual({ fr: 2, en: 2 });
  });

  it('un lien VIVANT qui accorde l’historique sert l’agrégat entier', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: true, expiresAt: null },
      shareLinkId: 'lien',
    });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const [[, payload]] = emittedStats(socket) as [[string, { stats: { messagesPerLanguage: Record<string, number> } }]];
    expect(payload.stats.messagesPerLanguage).toEqual({ fr: 2, en: 2 });
  });

  it('la lecture fenêtrée n’écrit rien dans le cache partagé de la conversation', async () => {
    const { prisma } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    await makeHandler(prisma).sendConversationStatsToSocket(makeSocket(), CONV_ID);

    const nominal = makePrisma({ link: null, shareLinkId: null });
    const socket = makeSocket();
    await makeHandler(nominal.prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const [[, payload]] = emittedStats(socket) as [[string, { stats: { messagesPerLanguage: Record<string, number> } }]];
    expect(payload.stats.messagesPerLanguage).toEqual({ fr: 2, en: 2 });
  });

  /**
   * Le masquage PERSONNEL se superpose au plancher et ne peut que le resserrer
   * (`clear-history`, `delete-for-me`) — comme sur la route REST. Un témoin sur
   * un masquage POSTÉRIEUR au plancher : le retirer de la porte rendrait
   * `{ en: 1 }` au lieu de `{}`.
   */
  it('un « effacer l’historique » postérieur au plancher resserre encore la fenêtre', async () => {
    const { prisma, groupBy } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    const clearedAt = new Date('2026-11-08T11:00:00.000Z');
    prisma.userConversationPreferences.findFirst.mockResolvedValue({ clearHistoryBefore: clearedAt });
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const [[, payload]] = emittedStats(socket) as [[string, { stats: { messagesPerLanguage: Record<string, number> } }]];
    expect(payload.stats.messagesPerLanguage).toEqual({});
    const bounds = groupBy.mock.calls.map(([args]: any) => args?.where?.createdAt?.gte?.toISOString());
    expect(bounds).toContain(clearedAt.toISOString());
  });

  it('un message « supprimé pour moi » n’est pas compté dans la fenêtre du lecteur', async () => {
    const { prisma, groupBy } = makePrisma({
      link: { id: 'lien', allowViewHistory: false, expiresAt: null },
      shareLinkId: 'lien',
    });
    prisma.userMessageDeletion.findMany.mockResolvedValue([{ messageId: '507f1f77bcf86cd799439099' }]);
    const socket = makeSocket();

    await makeHandler(prisma).sendConversationStatsToSocket(socket, CONV_ID);

    const notIn = groupBy.mock.calls.map(([args]: any) => args?.where?.id?.notIn);
    expect(notIn).toContainEqual(['507f1f77bcf86cd799439099']);
  });
});
