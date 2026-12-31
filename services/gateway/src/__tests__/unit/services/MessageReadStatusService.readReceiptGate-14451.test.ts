/**
 * #14451 — les RÉSUMÉS d'accusés en 1:1 suivent la loi `dm.readReceipts` :
 * le lecteur (sujet compté) sous ACQUAINTANCE, ou en demande en attente,
 * ne voit pas ses compteurs de remise/lecture chez l'autre. Le groupe est
 * inchangé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, messagingWorld } from '../../helpers/messaging-circle-world';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

const CONV = '507f1f77bcf86cd799439401';
const MESSAGE = '507f1f77bcf86cd799439402';
const AUTHOR_P = '507f1f77bcf86cd799439411';
const AUTHOR_U = '507f1f77bcf86cd799439412';
const ALICE_P = '507f1f77bcf86cd799439413';
const ALICE_U = '507f1f77bcf86cd799439414';
const BOB_P = '507f1f77bcf86cd799439415';
const BOB_U = '507f1f77bcf86cd799439416';
const PENDING_AT = new Date('2026-12-01T09:00:00Z');
const DELIVERED_AT = new Date('2026-12-01T10:01:00Z');
const READ_AT = new Date('2026-12-01T10:02:00Z');

function makePrisma(options: {
  level?: RelationLevel | null;
  pending?: boolean;
  group?: boolean;
}) {
  const world = messagingWorld({
    links: options.level ? [[AUTHOR_U, ALICE_U, options.level]] : [],
    users: [
      { id: AUTHOR_U, birthDate: ADULT_BIRTH },
      { id: ALICE_U, birthDate: ADULT_BIRTH },
      ...(options.group ? [{ id: BOB_U, birthDate: ADULT_BIRTH }] : []),
    ],
    communityMembers: [],
    participants: [
      { id: AUTHOR_P, conversationId: CONV, userId: AUTHOR_U, isActive: true, bannedAt: null, messageRequestAt: null },
      { id: ALICE_P, conversationId: CONV, userId: ALICE_U, isActive: true, bannedAt: null, messageRequestAt: options.pending ? PENDING_AT : null },
      ...(options.group ? [{ id: BOB_P, conversationId: CONV, userId: BOB_U, isActive: true, bannedAt: null, messageRequestAt: null }] : []),
    ],
    conversations: [{ id: CONV, type: options.group ? 'group' : 'direct' }],
  });
  const message = { id: MESSAGE, createdAt: new Date('2026-12-01T10:00:00Z'), senderId: AUTHOR_P };
  const recipients = options.group
    ? [{ id: ALICE_P }, { id: BOB_P }]
    : [{ id: ALICE_P }];
  return {
    ...world.prisma,
    message: { findMany: jest.fn<any>().mockResolvedValue([message]), findFirst: jest.fn<any>().mockResolvedValue(message) },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        recipients.map((p) => ({ messageId: MESSAGE, participantId: p.id, deliveredAt: DELIVERED_AT, receivedAt: DELIVERED_AT, readAt: READ_AT })),
      ),
    },
    userPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

const summaryFor = async (options: Parameters<typeof makePrisma>[0], viewerUserId: string = AUTHOR_U) => {
  const svc = new MessageReadStatusService(makePrisma(options) as never);
  return (await svc.getConversationReadStatuses(CONV, [MESSAGE], null, { viewerUserId })).get(MESSAGE);
};

describe('résumés en 1:1 sous la loi dm.readReceipts (#14451)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });

  it('PUBLIC : les compteurs du lecteur sont retenus pour l’autre', async () => {
    expect(await summaryFor({ level: null })).toEqual({
      totalMembers: 0,
      receivedCount: 0,
      readCount: 0,
      deliveredToAllAt: null,
      readByAllAt: null,
    });
  });

  it('COMMUNITY : les compteurs du lecteur sont retenus pour l’autre', async () => {
    expect(await summaryFor({ level: 'COMMUNITY' })).toEqual({
      totalMembers: 0,
      receivedCount: 0,
      readCount: 0,
      deliveredToAllAt: null,
      readByAllAt: null,
    });
  });

  it('ACQUAINTANCE : le résumé est entier', async () => {
    expect(await summaryFor({ level: 'ACQUAINTANCE' })).toEqual({
      totalMembers: 1,
      receivedCount: 1,
      readCount: 1,
      deliveredToAllAt: DELIVERED_AT,
      readByAllAt: READ_AT,
    });
  });

  it('demande en attente à ACQUAINTANCE : les compteurs sont retenus', async () => {
    expect(await summaryFor({ level: 'ACQUAINTANCE', pending: true })).toEqual({
      totalMembers: 0,
      receivedCount: 0,
      readCount: 0,
      deliveredToAllAt: null,
      readByAllAt: null,
    });
  });

  it('PUBLIC, vue par le lecteur lui-même : ses propres compteurs restent', async () => {
    expect(await summaryFor({ level: null }, ALICE_U)).toEqual({
      totalMembers: 1,
      receivedCount: 1,
      readCount: 1,
      deliveredToAllAt: DELIVERED_AT,
      readByAllAt: READ_AT,
    });
  });

  it('groupe : le niveau ne change rien, les compteurs restent', async () => {
    expect(await summaryFor({ level: null, group: true })).toMatchObject({
      totalMembers: 2,
      receivedCount: 2,
      readCount: 2,
    });
  });
});
