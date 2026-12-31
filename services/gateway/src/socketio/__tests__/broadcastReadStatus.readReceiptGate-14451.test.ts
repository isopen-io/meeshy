/**
 * #14451 — `broadcastReadStatus` ne diffuse un accusé d'un tête-à-tête que
 * si le lecteur franchit la loi `dm.readReceipts` (niveau ≥ ACQUAINTANCE,
 * pas de demande en attente). Gaté : aucun `read-status:updated` vers le
 * pair, la resynchro `conversation:unread-updated` reste aux seuls appareils
 * du lecteur. Niveau suffisant : diffusion normale.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';
import { forgetOwedReceipts } from '../owedReceipts';
import { ADULT_BIRTH, messagingWorld } from '../../__tests__/helpers/messaging-circle-world';

const CONV = '507f1f77bcf86cd799439012';
const READER_P = '507f1f77bcf86cd799439066';
const READER_U = '507f1f77bcf86cd799439077';
const PEER_P = '507f1f77bcf86cd799439044';
const PEER_U = '507f1f77bcf86cd799439055';
const READ_EVENT = 'read-status:updated';
const UNREAD_EVENT = 'conversation:unread-updated';
const PENDING_AT = new Date('2026-12-01T09:00:00Z');

const reaches = (send: { rooms: string[]; excepts: string[] }, userId: string) =>
  !send.excepts.includes(`user:${userId}`) &&
  (send.rooms.includes(`user:${userId}`) || send.rooms.includes(`conversation:${CONV}`));

function harness(options: { level?: RelationLevel | null; pending?: boolean } = {}) {
  const world = messagingWorld({
    links: options.level ? [[READER_U, PEER_U, options.level]] : [],
    users: [
      { id: READER_U, birthDate: ADULT_BIRTH },
      { id: PEER_U, birthDate: ADULT_BIRTH },
    ],
    communityMembers: [],
    participants: [
      { id: READER_P, conversationId: CONV, userId: READER_U, isActive: true, bannedAt: null, messageRequestAt: options.pending ? PENDING_AT : null },
      { id: PEER_P, conversationId: CONV, userId: PEER_U, isActive: true, bannedAt: null, messageRequestAt: null },
    ],
    conversations: [{ id: CONV, type: 'direct' }],
  });
  const io = makeChainableIO();
  const deps = {
    io,
    prisma: {
      ...world.prisma,
      conversationReadCursor: {
        findUnique: jest.fn<any>().mockResolvedValue({
          lastReadAt: new Date('2026-08-17T10:00:00.000Z'),
          lastReadMessageCreatedAt: new Date('2026-08-17T09:59:00.000Z'),
        }),
      },
      messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany: jest.fn<any>().mockResolvedValue([]) },
    } as never,
    readStatusService: {
      getLatestMessageSummary: jest.fn<any>().mockResolvedValue({
        messageId: 'm1',
        totalMembers: 1,
        deliveredCount: 1,
        readCount: 1,
        readByAllAt: new Date('2026-08-17T10:00:00.000Z'),
      }),
      measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
    },
    privacyPreferencesService: {
      readersWithholdingTrace: jest.fn<any>().mockResolvedValue(new Set<string>()),
      shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(true),
    },
  };
  return { io, deps };
}

const readArgs = {
  conversationId: CONV,
  participantId: READER_P,
  userId: READER_U,
  isAnonymous: false,
  type: 'read' as const,
  participants: [
    { id: READER_P, userId: READER_U },
    { id: PEER_P, userId: PEER_U },
  ],
};

describe('broadcastReadStatus — la loi dm.readReceipts en 1:1 (#14451)', () => {
  beforeEach(() => forgetOwedReceipts());

  it('PUBLIC : aucun accusé vers le pair, resynchro personnelle seulement', async () => {
    const { io, deps } = harness({ level: null });

    await broadcastReadStatus(deps as never, readArgs);

    expect(io._sendsFor(READ_EVENT).filter((s) => reaches(s, PEER_U))).toEqual([]);
    const unread = io._sendsFor(UNREAD_EVENT);
    expect(unread).toHaveLength(1);
    expect(unread[0].rooms).toEqual([`user:${READER_U}`]);
    expect(unread[0].payload).toMatchObject({ conversationId: CONV, unreadCount: 0 });
  });

  it('demande en attente à ACQUAINTANCE : silence vers le pair, resynchro intacte', async () => {
    const { io, deps } = harness({ level: 'ACQUAINTANCE', pending: true });

    await broadcastReadStatus(deps as never, readArgs);

    expect(io._sendsFor(READ_EVENT).filter((s) => reaches(s, PEER_U))).toEqual([]);
    expect(io._sendsFor(UNREAD_EVENT)).toHaveLength(1);
  });

  it('ACQUAINTANCE : diffusion normale vers le pair', async () => {
    const { io, deps } = harness({ level: 'ACQUAINTANCE' });

    await broadcastReadStatus(deps as never, readArgs);

    expect(io._sendsFor(READ_EVENT).filter((s) => reaches(s, PEER_U))).not.toHaveLength(0);
  });

  it('COMMUNITY : silence vers le pair', async () => {
    const { io, deps } = harness({ level: 'COMMUNITY' });

    await broadcastReadStatus(deps as never, readArgs);

    expect(io._sendsFor(READ_EVENT).filter((s) => reaches(s, PEER_U))).toEqual([]);
  });
});
