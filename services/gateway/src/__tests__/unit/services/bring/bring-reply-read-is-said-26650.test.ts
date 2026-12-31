/**
 * Répondre depuis l'écran de sonnerie lit le message du Bring, et son auteur l'apprend aussitôt (#26650).
 *
 * L'écriture restait muette : c'est l'accusé redondant de l'ouverture du fil qui finissait par poser la coche. Une
 * passerelle qui ne rediffuse plus ces accusés-là doit donc dire la lecture au moment où elle l'écrit.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { bringMessageClientId } from '@meeshy/shared/utils/bring-message';
import { bringPhraseDepsOf } from '../../../../services/bring/bringPhrasesDeps';
import { MessageReadStatusService } from '../../../../services/MessageReadStatusService';
import { PrivacyPreferencesService } from '../../../../services/PrivacyPreferencesService';
import { broadcastReadStatus } from '../../../../socketio/broadcastReadStatus';
import { forgetOwedReceipts } from '../../../../socketio/owedReceipts';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { makeChainableIO } from '../../../helpers/chainable-io';
import { FakePrismaStore, nextFakeObjectId } from '../../../support/fakePrismaStore';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({ markConversationNotificationsAsRead: async () => 0 })),
}));

jest.mock('../../../../services/ConversationMessageStatsService', () => ({
  conversationMessageStatsService: { onNewMessage: async () => undefined },
  statsAuthorKey: (participantId: string) => participantId,
}));

jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({}),
}));

const CONVERSATION = '507f1f77bcf86cd799439701';
const BRING = '0123456789abcdef01234567';
const RINGER = { id: '507f1f77bcf86cd799439711', userId: '507f1f77bcf86cd799439712' };
const RUNG = { id: '507f1f77bcf86cd799439713', userId: '507f1f77bcf86cd799439714' };

const wrote = (direction: 'sent' | 'reply', author: typeof RUNG, messageId: string) =>
  ({ messageId, conversationId: CONVERSATION, author, content: 'J’arrive', language: 'fr', mark: { bringId: BRING, direction } }) as const;

function conversationWithABring() {
  const store = new FakePrismaStore();
  [RINGER, RUNG].forEach(({ id, userId }) => store.seed('participant', {
    id, userId, conversationId: CONVERSATION, isActive: true, bannedAt: null, role: 'member', joinedAt: new Date('2020-01-01T00:00:00Z'),
    shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: null,
  }));
  const write = (senderId: string, minute: number, clientMessageId: string | null) => {
    const id = nextFakeObjectId();
    store.seed('message', { id, conversationId: CONVERSATION, senderId, deletedAt: null, clientMessageId, createdAt: new Date(Date.UTC(2026, 11, 20, 10, minute)) });
    return id;
  };
  const io = makeChainableIO();
  const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const fastify = { prisma: store.asPrismaClient(), log, socketIOHandler: { getManager: () => ({ getIO: () => io }) } };
  return { io, prisma: fastify.prisma, deps: bringPhraseDepsOf(fastify as unknown as FastifyInstance), rung: write(RINGER.id, 1, bringMessageClientId({ bringId: BRING, direction: 'sent' })), write };
}

describe('la réponse d’un Bring', () => {
  beforeEach(() => {
    (MessageReadStatusService as unknown as { recentActionCache: Map<string, number> }).recentActionCache.clear();
    clearPrivacyPreferencesCache();
    forgetOwedReceipts();
  });

  it('dit à celui qui a sonné que son message est lu', async () => {
    const { io, deps, rung, write } = conversationWithABring();

    await deps.afterWrite(wrote('reply', RUNG, write(RUNG.id, 2, null)));

    const receipts = io._sendsFor(SERVER_EVENTS.READ_STATUS_UPDATED).filter(({ rooms }) => rooms.includes(ROOMS.user(RINGER.userId)));
    expect(receipts.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({ type: 'read', userId: RUNG.userId, summary: expect.objectContaining({ messageId: rung, readCount: 1 }) }),
    ]);
  });

  it('la lecture gravée tombe avant de se dire : l’accusé suivant de celui qui a répondu la dit', async () => {
    const { io, prisma, deps, rung, write } = conversationWithABring();
    const readBy = MessageReadStatusService.prototype.markMessagesAsRead;
    const interrupted = jest.spyOn(MessageReadStatusService.prototype, 'markMessagesAsRead').mockImplementationOnce(async function (this: MessageReadStatusService, ...args) {
      await readBy.apply(this, args);
      throw new Error('base indisponible');
    });
    const receipts = () => io._sendsFor(SERVER_EVENTS.READ_STATUS_UPDATED).filter(({ rooms }) => rooms.includes(ROOMS.user(RINGER.userId)));

    await deps.afterWrite(wrote('reply', RUNG, write(RUNG.id, 2, null)));
    expect([interrupted.mock.calls.length, receipts()]).toEqual([1, []]);
    interrupted.mockRestore();
    await broadcastReadStatus(
      { io, prisma, readStatusService: new MessageReadStatusService(prisma), privacyPreferencesService: new PrivacyPreferencesService(prisma) } as never,
      { conversationId: CONVERSATION, participantId: RUNG.id, userId: RUNG.userId, isAnonymous: false, type: 'received', unchanged: true },
    );

    expect(receipts().map(({ payload }) => payload)).toContainEqual(expect.objectContaining({ summary: expect.objectContaining({ messageId: rung, readCount: 1 }) }));
  });

  it('faire sonner ne lit rien, donc ne dit rien', async () => {
    const { io, deps, rung } = conversationWithABring();

    await deps.afterWrite(wrote('sent', RINGER, rung));

    expect(io._sendsFor(SERVER_EVENTS.READ_STATUS_UPDATED)).toEqual([]);
  });
});
