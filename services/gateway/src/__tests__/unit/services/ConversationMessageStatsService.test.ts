import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { ConversationMessageStatsService, statsAuthorKey } from '../../../services/ConversationMessageStatsService';
// La table MIME vit avec le PLI depuis #17076 (fichier hors budget : on n'y ajoute pas de ligne).
import { resolveAttachmentType } from '../../../services/conversations/messageStatsAggregate';
import { applyUpdateCommand } from '../../helpers/mongo-update-pipeline';

// Reset the singleton between tests to ensure isolation.
// The private static field must be cleared because there is no other way to
// force a fresh cache-less instance without touching production code.
function resetSingleton(): void {
  (ConversationMessageStatsService as any).instance = null;
}

/** `row()` : la ligne que la base écrirait — la commande reçue, évaluée sur la ligne stockée. */
function makePrisma() {
  const written: any[] = [];
  const conversationMessageStats = { findUnique: jest.fn<any>(), upsert: jest.fn<any>() };
  return {
    conversationMessageStats,
    message: { findMany: jest.fn<any>() },
    $runCommandRaw: jest.fn<any>(async (command: unknown) => {
      const { reply, row } = applyUpdateCommand(command, await (conversationMessageStats.findUnique.getMockImplementation() as any)?.());
      if (row) written.push(row);
      return reply;
    }),
    written,
    row: () => written[written.length - 1],
  };
}

function makeExistingStats(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    conversationId: CONV_ID,
    totalMessages: 10,
    totalWords: 50,
    totalCharacters: 200,
    textMessages: 8,
    imageCount: 1,
    audioCount: 1,
    videoCount: 0,
    fileCount: 0,
    locationCount: 0,
    participantStats: { [USER_A]: makePStat() },
    dailyActivity: { '2026-06-01': 5, '2026-06-02': 5 },
    hourlyDistribution: { '10': 5, '14': 5 },
    languageDistribution: { en: 8, fr: 2 },
    updatedAt: new Date('2026-06-02T00:00:00Z'),
    ...overrides,
  };
}

function makePStat(overrides: Record<string, unknown> = {}) {
  return {
    messageCount: 10,
    wordCount: 50,
    characterCount: 200,
    imageCount: 1,
    audioCount: 1,
    videoCount: 0,
    firstMessageAt: '2026-06-01T10:00:00.000Z',
    lastMessageAt: '2026-06-02T14:00:00.000Z',
    ...overrides,
  };
}

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_A = '507f1f77bcf86cd799439022';
const USER_B = '507f1f77bcf86cd799439033';

describe('ConversationMessageStatsService', () => {
  let service: ConversationMessageStatsService;

  beforeEach(() => {
    jest.useFakeTimers();
    resetSingleton();
    service = ConversationMessageStatsService.getInstance();
  });

  afterEach(() => {
    jest.useRealTimers();
    resetSingleton();
  });

  // ── Singleton ──────────────────────────────────────────────────────────────

  describe('getInstance', () => {
    it('returns the same instance on repeated calls', () => {
      const a = ConversationMessageStatsService.getInstance();
      const b = ConversationMessageStatsService.getInstance();
      expect(a).toBe(b);
    });
  });

  // ── invalidate ─────────────────────────────────────────────────────────────

  describe('invalidate', () => {
    it('clears the cache so the next getStats triggers a DB read', async () => {
      const prisma = makePrisma();
      const shaped = { conversationId: CONV_ID, totalMessages: 5 };
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalMessages: 5 }));

      const result1 = await service.getStats(prisma as any, CONV_ID);
      expect(result1.totalMessages).toBe(5);

      service.invalidate(CONV_ID);

      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalMessages: 99 }));
      const result2 = await service.getStats(prisma as any, CONV_ID);
      expect(result2.totalMessages).toBe(99);
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(2);
    });

    it('is a no-op when conversation was not cached', () => {
      expect(() => service.invalidate('nonexistent-id')).not.toThrow();
    });
  });

  // ── getStats ───────────────────────────────────────────────────────────────

  describe('getStats', () => {
    it('returns cached data when cache is valid (no DB hit on second call)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.getStats(prisma as any, CONV_ID);
      await service.getStats(prisma as any, CONV_ID);

      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(1);
    });

    it('re-reads from DB after cache TTL (5 minutes) expires', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.getStats(prisma as any, CONV_ID);
      jest.advanceTimersByTime(5 * 60 * 1000 + 1);

      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalMessages: 99 }));
      const result = await service.getStats(prisma as any, CONV_ID);
      expect(result.totalMessages).toBe(99);
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(2);
    });

    it('calls recompute when findUnique returns null', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(null);
      prisma.message.findMany.mockResolvedValue([]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 0 }));

      const result = await service.getStats(prisma as any, CONV_ID);

      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { conversationId: CONV_ID, deletedAt: null } })
      );
      expect(result.totalMessages).toBe(0);
    });

    it('shapes response correctly — contentTypes, JSON parsed participantStats', async () => {
      const prisma = makePrisma();
      const existing = makeExistingStats({
        totalMessages: 3,
        participantStats: JSON.stringify({ [USER_A]: { messageCount: 3 } }),
      });
      prisma.conversationMessageStats.findUnique.mockResolvedValue(existing);

      const result = await service.getStats(prisma as any, CONV_ID);

      expect(result.conversationId).toBe(CONV_ID);
      expect(result.totalMessages).toBe(3);
      expect((result.contentTypes as any).text).toBe(8);
      expect((result.participantStats as any)[USER_A].messageCount).toBe(3);
    });

    it('parses JSON strings in participantStats, dailyActivity, hourlyDistribution, languageDistribution', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      const result = await service.getStats(prisma as any, CONV_ID);

      expect(typeof result.participantStats).toBe('object');
      expect(typeof result.dailyActivity).toBe('object');
      expect(typeof result.hourlyDistribution).toBe('object');
      expect(typeof result.languageDistribution).toBe('object');
    });

    it('passes already-parsed objects through shapeResponse without double-parsing', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({
          participantStats: { [USER_A]: { messageCount: 7 } },
          dailyActivity: { '2026-06-01': 7 },
          hourlyDistribution: { '10': 7 },
          languageDistribution: { fr: 7 },
        })
      );

      const result = await service.getStats(prisma as any, CONV_ID);
      expect((result.participantStats as any)[USER_A].messageCount).toBe(7);
    });
  });

  // ── recompute ──────────────────────────────────────────────────────────────

  describe('recompute', () => {
    it('aggregates messages and calls upsert with computed totals', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([
        {
          content: 'hello world',
          senderId: USER_A,
          createdAt: new Date('2026-06-01T10:00:00Z'),
          originalLanguage: 'en',
          messageType: 'text',
          sender: { userId: USER_A },
          attachments: [],
        },
        {
          content: 'good morning',
          senderId: USER_B,
          createdAt: new Date('2026-06-01T11:00:00Z'),
          originalLanguage: 'fr',
          messageType: 'text',
          sender: { userId: USER_B },
          attachments: [],
        },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(
        makeExistingStats({ totalMessages: 2, totalWords: 4 })
      );

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      expect(upsertCall.create.totalMessages).toBe(2);
      expect(upsertCall.create.totalWords).toBe(4);
      expect(upsertCall.create.textMessages).toBe(2);
      expect(upsertCall.create.imageCount).toBe(0);
      expect(upsertCall.create.languageDistribution.en).toBe(1);
      expect(upsertCall.create.languageDistribution.fr).toBe(1);
    });

    it('resolves attachment types (image/audio/video/file) from mimeType', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([
        {
          content: '',
          senderId: USER_A,
          createdAt: new Date('2026-06-01T10:00:00Z'),
          originalLanguage: null,
          messageType: 'text',
          sender: { userId: USER_A },
          attachments: [
            { mimeType: 'image/jpeg' },
            { mimeType: 'audio/mp3' },
            { mimeType: 'video/mp4' },
            { mimeType: 'application/pdf' },
          ],
        },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(
        makeExistingStats({ imageCount: 1, audioCount: 1, videoCount: 1, fileCount: 1 })
      );

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      expect(upsertCall.create.imageCount).toBe(1);
      expect(upsertCall.create.audioCount).toBe(1);
      expect(upsertCall.create.videoCount).toBe(1);
      expect(upsertCall.create.fileCount).toBe(1);
    });

    it('handles messages with no sender (falls back to senderId)', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([
        {
          content: 'hi',
          senderId: USER_A,
          createdAt: new Date('2026-06-01T10:00:00Z'),
          originalLanguage: null,
          messageType: 'text',
          sender: null,
          attachments: [],
        },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 1 }));

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      expect(upsertCall.create.participantStats[USER_A].messageCount).toBe(1);
    });

    it('counts location messageType and does not count it as text', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([
        {
          content: '',
          senderId: USER_A,
          createdAt: new Date('2026-06-01T10:00:00Z'),
          originalLanguage: null,
          messageType: 'location',
          sender: { userId: USER_A },
          attachments: [],
        },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(
        makeExistingStats({ locationCount: 1, textMessages: 0 })
      );

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      expect(upsertCall.create.locationCount).toBe(1);
      expect(upsertCall.create.textMessages).toBe(0);
    });

    it('tracks firstMessageAt and lastMessageAt correctly across multiple messages from same user', async () => {
      const prisma = makePrisma();
      const early = new Date('2026-06-01T08:00:00Z');
      const late = new Date('2026-06-01T18:00:00Z');
      const middle = new Date('2026-06-01T12:00:00Z');
      prisma.message.findMany.mockResolvedValue([
        { content: 'first', senderId: USER_A, createdAt: middle, originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [] },
        { content: 'second', senderId: USER_A, createdAt: early, originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [] },
        { content: 'third', senderId: USER_A, createdAt: late, originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [] },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 3 }));

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      const pStat = upsertCall.create.participantStats[USER_A];
      expect(pStat.firstMessageAt).toBe(early.toISOString());
      expect(pStat.lastMessageAt).toBe(late.toISOString());
    });

    it('prunes dailyActivity entries older than 90 days', async () => {
      const prisma = makePrisma();
      const recent = new Date();
      const old = new Date();
      old.setDate(old.getDate() - 91);
      prisma.message.findMany.mockResolvedValue([
        { content: 'recent', senderId: USER_A, createdAt: recent, originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [] },
        { content: 'old', senderId: USER_A, createdAt: old, originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [] },
      ]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 2 }));

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      const dailyKeys = Object.keys(upsertCall.create.dailyActivity);
      const oldKey = old.toISOString().slice(0, 10);
      expect(dailyKeys).not.toContain(oldKey);
      expect(dailyKeys.length).toBe(1);
    });

    it('handles empty message list (no messages in conversation)', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 0 }));

      await service.recompute(prisma as any, CONV_ID);

      const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
      expect(upsertCall.create.totalMessages).toBe(0);
      expect(upsertCall.create.participantStats).toEqual({});
    });

    it('caches the shaped result for subsequent getStats calls', async () => {
      const prisma = makePrisma();
      prisma.message.findMany.mockResolvedValue([]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 0 }));

      await service.recompute(prisma as any, CONV_ID);

      // getStats should now use the cache populated by recompute
      prisma.conversationMessageStats.findUnique.mockResolvedValue(null);
      await service.getStats(prisma as any, CONV_ID);

      expect(prisma.conversationMessageStats.findUnique).not.toHaveBeenCalled();
    });
  });

  // ── onNewMessage ───────────────────────────────────────────────────────────

  describe('onNewMessage', () => {
    it('increments totalMessages, totalWords, totalCharacters via update when stats row exists', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello world', [], 'en');

      const row = prisma.row();
      expect(row.totalMessages).toBe(11);
      expect(row.totalWords).toBe(52);
      expect(row.totalCharacters).toBe(211);
    });

    it('increments textMessages for a text-only message', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], 'en');

      const row = prisma.row();
      expect(row.textMessages).toBe(9);
    });

    it('increments textMessages for a whitespace-only text message (matches recompute — content emptiness is not a gate)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      // A ' ' body passes the gateway's `min(1)` content schema and is stored
      // as messageType 'text' with no attachments. recompute() counts it
      // (`msgType === 'text' && attachments.length === 0`), so the incremental
      // path MUST too, or contentTypes.text drifts down until the next recompute.
      await service.onNewMessage(prisma as any, CONV_ID, USER_A, ' ', [], 'en', 'text');

      const row = prisma.row();
      expect(row.textMessages).toBe(9);
    });

    it('increments textMessages for an empty-content text message (parity with recompute)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, '', [], 'en', 'text');

      const row = prisma.row();
      expect(row.textMessages).toBe(9);
    });

    it('does not increment textMessages for a non-text messageType with a caption (matches recompute)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'shared a place', [], 'en', 'location');

      const row = prisma.row();
      expect(row.textMessages).toBe(8);
      expect(row.totalMessages).toBe(11);
    });

    it('increments locationCount for a location messageType (parity with recompute)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      // Location is a messageType, not an attachment token: callers never put 'location' in attachmentTypes.
      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'shared a place', [], 'en', 'location');

      const row = prisma.row();
      expect(row.locationCount).toBe(1);
    });

    it('does not touch locationCount for a plain text message', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], 'en', 'text');

      const row = prisma.row();
      expect(row.locationCount).toBe(0);
    });

    it('increments textMessages when messageType is explicitly text', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], 'en', 'text');

      const row = prisma.row();
      expect(row.textMessages).toBe(9);
    });

    it('does not increment textMessages when message has attachments', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'caption', ['image'], 'en');

      const row = prisma.row();
      expect(row.textMessages).toBe(8);
      expect(row.imageCount).toBe(2);
    });

    it('increments all matched attachment type counters', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, '', ['image', 'audio', 'video'], null);

      const row = prisma.row();
      expect(row.imageCount).toBe(2);
      expect(row.audioCount).toBe(2);
      expect(row.videoCount).toBe(1);
    });

    it('ignores unknown attachment types (no field increment)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, '', ['sticker'], null);

      const row = prisma.row();
      expect(row.stickerCount).toBeUndefined();
    });

    it('creates a new participant entry when sender is not yet in participantStats', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ participantStats: {} })
      );

      await service.onNewMessage(prisma as any, CONV_ID, USER_B, 'first message', [], 'fr');

      const row = prisma.row();
      const parsed = row.participantStats;
      expect(parsed[USER_B].messageCount).toBe(1);
      expect(parsed[USER_B].firstMessageAt).not.toBeNull();
      expect(parsed[USER_B].lastMessageAt).not.toBeNull();
    });

    it('updates existing participant entry (increments counts, updates lastMessageAt)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'update', [], 'en');

      const row = prisma.row();
      const parsed = row.participantStats;
      expect(parsed[USER_A].messageCount).toBe(11);
      expect(parsed[USER_A].wordCount).toBe(51);
    });

    it('updates participant imageCount/audioCount/videoCount for image/audio/video attachments', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, '', ['image', 'audio', 'video'], null);

      const row = prisma.row();
      const pStat = row.participantStats[USER_A];
      expect(pStat.imageCount).toBe(2);
      expect(pStat.audioCount).toBe(2);
      expect(pStat.videoCount).toBe(1);
    });

    it('updates dailyActivity and hourlyDistribution correctly', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      jest.setSystemTime(new Date('2026-06-17T15:30:00Z'));
      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], null);

      const row = prisma.row();
      expect(row.dailyActivity['2026-06-17']).toBe(1);
      expect(row.hourlyDistribution['15']).toBe(1);
    });

    it('increments languageDistribution when originalLanguage is provided', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'bonjour', [], 'fr');

      const row = prisma.row();
      expect(row.languageDistribution.fr).toBe(3);
    });

    it('does not update languageDistribution when originalLanguage is null', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], null);

      const row = prisma.row();
      const langDist = row.languageDistribution;
      expect(Object.keys(langDist).length).toBe(2);
    });

    it('prunes dailyActivity older than 90 days before updating', async () => {
      const oldKey = '2025-01-01';
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ dailyActivity: { [oldKey]: 3 } })
      );

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], null);

      const row = prisma.row();
      expect(row.dailyActivity[oldKey]).toBeUndefined();
    });

    it('calls recompute when stats row does not exist, then returns without updating', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(null);
      prisma.message.findMany.mockResolvedValue([]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 0 }));

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], 'en');

      expect(prisma.message.findMany).toHaveBeenCalled();
      expect(prisma.written).toEqual([]);
    });

    it('invalidates the cache after update', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      // Prime the cache
      await service.getStats(prisma as any, CONV_ID);
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(1);

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], null);

      // Cache invalidated — next getStats must hit DB again
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalMessages: 11 }));
      const result = await service.getStats(prisma as any, CONV_ID);
      // One read per getStats: the write itself reads nothing back (#26457).
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(2);
      expect(result.totalMessages).toBe(11);
    });

    it('rebuilds a row whose maps are stored as text: the database cannot add to them', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ participantStats: JSON.stringify({ [USER_A]: makePStat() }) })
      );
      prisma.message.findMany.mockResolvedValue([]);
      prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, 'hello', [], null);

      expect(prisma.conversationMessageStats.upsert).toHaveBeenCalledTimes(1);
    });

    it('returns empty word/char count for empty content', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onNewMessage(prisma as any, CONV_ID, USER_A, '', [], null);

      const row = prisma.row();
      expect(row.totalWords).toBe(50);
      expect(row.totalCharacters).toBe(200);
    });
  });

  // ── onMessageEdited ────────────────────────────────────────────────────────

  describe('onMessageEdited', () => {
    it('applies word/char delta to totalWords and totalCharacters via atomic increment', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'hello', 'hello world');

      const row = prisma.row();
      // "hello" (1 word / 5 chars) → "hello world" (2 words / 11 chars): +1 word, +6 chars
      expect(row.totalWords).toBe(51);
      expect(row.totalCharacters).toBe(206);
    });

    it('applies a NEGATIVE atomic increment when the edit shrinks the message (no DB-level clamp)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ totalWords: 2, totalCharacters: 10 })
      );

      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'hello world three', '');

      const row = prisma.row();
      // "hello world three" (3 words / 17 chars) → "" (0/0): -3 words, -17 chars.
      // Totals are not floored: only a member's own counters are.
      expect(row.totalWords).toBe(-1);
      expect(row.totalCharacters).toBe(-7);
    });

    it('applies delta to participant entry wordCount and characterCount', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'one', 'one two three');

      const row = prisma.row();
      const pStat = row.participantStats[USER_A];
      expect(pStat.wordCount).toBe(52);
      expect(pStat.characterCount).toBe(210);
    });

    it('clamps participant wordCount/characterCount to 0 on negative delta', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ participantStats: { [USER_A]: makePStat({ wordCount: 1, characterCount: 5 }) } })
      );

      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'hello world', '');

      const row = prisma.row();
      const pStat = row.participantStats[USER_A];
      expect(pStat.wordCount).toBe(0);
      expect(pStat.characterCount).toBe(0);
    });

    it('does not touch participant entry when senderId not found in participantStats', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageEdited(prisma as any, CONV_ID, USER_B, 'old', 'new text here');

      const row = prisma.row();
      expect(row.participantStats[USER_B]).toBeUndefined();
    });

    it('ne recalcule RIEN quand la ligne de compteurs n\'existe pas', async () => {
      // Position d'`onMessageDeleted`, et l'édition a encore moins de raisons
      // de s'en écarter : elle ne crée aucun message, donc l'absence de ligne
      // ne rend rien périmé — `getStats` la bâtira, exacte, à la première
      // lecture.
      //
      // Ce test remplace son inverse, qui exigeait le `recompute()`. La règle a
      // changé parce que son exposition a changé : les QUATRE transports
      // d'édition attendent cet appel AVANT d'acquitter le client, et
      // `recompute()` balaie tous les messages vivants de la conversation.
      // L'accusé de réception d'une édition ne doit pas passer derrière un scan
      // complet. Le comptage à l'envoi garde le sien : il est fire-and-forget,
      // hors du chemin de l'ACK.
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(null);

      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'old', 'new');

      expect(prisma.message.findMany).not.toHaveBeenCalled();
      expect(prisma.conversationMessageStats.upsert).not.toHaveBeenCalled();
      expect(prisma.written).toEqual([]);
    });

    it('invalidates the cache after update', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.getStats(prisma as any, CONV_ID);
      await service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'old', 'new text');

      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalWords: 52 }));
      const result = await service.getStats(prisma as any, CONV_ID);
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(2);
      expect(result.totalWords).toBe(52);
    });
  });

  // ── onMessageDeleted ───────────────────────────────────────────────────────

  describe('onMessageDeleted', () => {
    it('returns early without update when stats row does not exist', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(null);

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello', []);

      expect(prisma.written).toEqual([]);
    });

    it('decrements totalMessages, totalWords, totalCharacters via atomic decrement', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello world', []);

      const row = prisma.row();
      // "hello world" = 2 words / 11 chars
      expect(row.totalMessages).toBe(9);
      expect(row.totalWords).toBe(48);
      expect(row.totalCharacters).toBe(189);
    });

    it('uses atomic decrement even when the stored counters are already 0 (no DB-level clamp)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ totalMessages: 0, totalWords: 0, totalCharacters: 0 })
      );

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello world', []);

      const row = prisma.row();
      expect(row.totalMessages).toBe(-1);
      expect(row.totalWords).toBe(-2);
      expect(row.totalCharacters).toBe(-11);
    });

    it('decrements textMessages when deleted message was text-only', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello', []);

      const row = prisma.row();
      expect(row.textMessages).toBe(7);
    });

    it('decrements textMessages when a whitespace-only text message is deleted (symmetry with onNewMessage + recompute)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, ' ', [], 'text');

      const row = prisma.row();
      expect(row.textMessages).toBe(7);
    });

    it('does not decrement textMessages when deleted message was a non-text type (symmetry with onNewMessage)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'shared a place', [], 'location');

      const row = prisma.row();
      expect(row.textMessages).toBe(8);
      expect(row.totalMessages).toBe(9);
    });

    it('decrements locationCount when a location message is deleted (symmetry with onNewMessage)', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ locationCount: 3 }));

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'shared a place', [], 'location');

      const row = prisma.row();
      expect(row.locationCount).toBe(2);
    });

    it('does not touch locationCount when a plain text message is deleted', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello', [], 'text');

      const row = prisma.row();
      expect(row.locationCount).toBe(0);
    });

    it('does not decrement textMessages when message had attachments', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'caption', ['image']);

      const row = prisma.row();
      expect(row.textMessages).toBe(8);
    });

    it('decrements attachment type counts (image/audio/video) via atomic decrement', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, '', ['image', 'audio']);

      const row = prisma.row();
      expect(row.imageCount).toBe(0);
      expect(row.audioCount).toBe(0);
    });

    it('decrements participant messageCount, wordCount, characterCount and attachment counts', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello', ['image', 'audio', 'video']);

      const row = prisma.row();
      const pStat = row.participantStats[USER_A];
      expect(pStat.messageCount).toBe(9);
      expect(pStat.wordCount).toBe(49);
      expect(pStat.imageCount).toBe(0);
      expect(pStat.audioCount).toBe(0);
      expect(pStat.videoCount).toBe(0);
    });

    it('clamps participant counts to 0 when they would go negative', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({
          participantStats: {
            [USER_A]: makePStat({ messageCount: 0, wordCount: 0, characterCount: 0, imageCount: 0, audioCount: 0, videoCount: 0 }),
          },
        })
      );

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello world', ['image', 'audio', 'video']);

      const row = prisma.row();
      const pStat = row.participantStats[USER_A];
      expect(pStat.messageCount).toBe(0);
      expect(pStat.wordCount).toBe(0);
      expect(pStat.imageCount).toBe(0);
      expect(pStat.audioCount).toBe(0);
      expect(pStat.videoCount).toBe(0);
    });

    it('does not throw when sender is not found in participantStats', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(
        makeExistingStats({ participantStats: {} })
      );

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_B, 'hello', []);

      expect(prisma.row().participantStats).toEqual({});
    });

    it('invalidates the cache after update', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.getStats(prisma as any, CONV_ID);
      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'hello', []);

      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats({ totalMessages: 9 }));
      const result = await service.getStats(prisma as any, CONV_ID);
      expect(prisma.conversationMessageStats.findUnique).toHaveBeenCalledTimes(2);
      expect(result.totalMessages).toBe(9);
    });
  });

  // ── Concurrency: scalar counters use atomic operators (lost-update regression) ─

  describe('scalar counters are atomic across new/edit/delete', () => {
    it('two concurrent edits both count, whichever the database applies first', async () => {
      const prisma = makePrisma();
      const stored = makeExistingStats({ totalWords: 50 });
      prisma.conversationMessageStats.findUnique.mockResolvedValue(stored);

      await Promise.all([
        service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'a', 'a b c'),   // +2 words
        service.onMessageEdited(prisma as any, CONV_ID, USER_A, 'x', 'x y z w'), // +3 words
      ]);

      const commands = prisma.$runCommandRaw.mock.calls.map(([command]) => command);
      expect(commands).toHaveLength(2);
      // Each command is relative to the row it finds: applied one after the other, in either order, they add up.
      for (const [first, second] of [commands, [...commands].reverse()]) {
        const { row } = applyUpdateCommand(second, applyUpdateCommand(first, stored).row);
        expect(row).toMatchObject({ totalWords: 55, participantStats: { [USER_A]: { wordCount: 55 } } });
      }
    });

    it('delete counts from the row the database holds, not from one it was read from', async () => {
      const prisma = makePrisma();
      prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());

      await service.onMessageDeleted(prisma as any, CONV_ID, USER_A, 'one two', []);

      const [[command]] = prisma.$runCommandRaw.mock.calls;
      const { row } = applyUpdateCommand(command, makeExistingStats({ totalMessages: 30, totalWords: 90 }));
      expect(row).toMatchObject({ totalMessages: 29, totalWords: 88 });
    });
  });
});

// ── Pure helper coverage (via service public API) ──────────────────────────

describe('countWords — via onNewMessage totalWords increment', () => {
  let service: ConversationMessageStatsService;

  beforeEach(() => {
    jest.useFakeTimers();
    resetSingleton();
    service = ConversationMessageStatsService.getInstance();
  });

  afterEach(() => {
    jest.useRealTimers();
    resetSingleton();
  });

  async function wordsFrom(content: string): Promise<number> {
    const prisma = makePrisma();
    prisma.conversationMessageStats.findUnique.mockResolvedValue(
      makeExistingStats({ totalWords: 0 })
    );
    await service.onNewMessage(prisma as any, CONV_ID, USER_A, content, [], null);
    const row = prisma.row();
    return row.totalWords;
  }

  it('returns 0 for empty string', async () => {
    expect(await wordsFrom('')).toBe(0);
  });

  it('returns 0 for whitespace-only string', async () => {
    expect(await wordsFrom('   ')).toBe(0);
  });

  it('returns 1 for a single word', async () => {
    expect(await wordsFrom('hello')).toBe(1);
  });

  it('returns correct count for multiple words', async () => {
    expect(await wordsFrom('one two three four')).toBe(4);
  });

  it('handles multiple consecutive spaces (splits on any whitespace)', async () => {
    expect(await wordsFrom('one  two   three')).toBe(3);
  });
});

describe('resolveAttachmentType — via recompute attachment classification', () => {
  let service: ConversationMessageStatsService;

  beforeEach(() => {
    jest.useFakeTimers();
    resetSingleton();
    service = ConversationMessageStatsService.getInstance();
  });

  afterEach(() => {
    jest.useRealTimers();
    resetSingleton();
  });

  async function typeFrom(mimeType: string): Promise<{ imageCount: number; audioCount: number; videoCount: number; fileCount: number }> {
    const prisma = makePrisma();
    prisma.message.findMany.mockResolvedValue([
      { content: '', senderId: USER_A, createdAt: new Date('2026-06-01T10:00:00Z'), originalLanguage: null, messageType: 'text', sender: { userId: USER_A }, attachments: [{ mimeType }] },
    ]);
    prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats());
    await service.recompute(prisma as any, CONV_ID);
    const upsertCall = (prisma.conversationMessageStats.upsert as jest.MockedFunction<any>).mock.calls[0][0];
    return { imageCount: upsertCall.create.imageCount, audioCount: upsertCall.create.audioCount, videoCount: upsertCall.create.videoCount, fileCount: upsertCall.create.fileCount };
  }

  it('resolves image/* mimeTypes to imageCount', async () => {
    const counts = await typeFrom('image/jpeg');
    expect(counts.imageCount).toBe(1);
    expect(counts.audioCount + counts.videoCount + counts.fileCount).toBe(0);
  });

  it('resolves audio/* mimeTypes to audioCount', async () => {
    const counts = await typeFrom('audio/mp3');
    expect(counts.audioCount).toBe(1);
    expect(counts.imageCount + counts.videoCount + counts.fileCount).toBe(0);
  });

  it('resolves video/* mimeTypes to videoCount', async () => {
    const counts = await typeFrom('video/mp4');
    expect(counts.videoCount).toBe(1);
    expect(counts.imageCount + counts.audioCount + counts.fileCount).toBe(0);
  });

  it('resolves unknown mimeTypes to fileCount', async () => {
    const counts = await typeFrom('application/pdf');
    expect(counts.fileCount).toBe(1);
    expect(counts.imageCount + counts.audioCount + counts.videoCount).toBe(0);
  });
});

/**
 * `statsAuthorKey` est exporté — et `resolveAttachmentType` l'est depuis
 * `conversations/messageStatsAggregate` — depuis que les deux
 * unités partagées d'effets (post-commit et retrait) les appliquent : la table
 * MIME → compteur et la clé de crédit vivaient recopiées inline dans le handler
 * socket et dans la route de suppression, c'est-à-dire à côté de `recompute()`,
 * qui est pourtant l'autorité — celle qui reconstruit la ligne depuis les
 * messages et qui contredirait n'importe quelle copie divergente.
 */
describe('resolveAttachmentType', () => {
  it('classe les MIME comme le fait recompute()', () => {
    expect(resolveAttachmentType('image/heic')).toBe('image');
    expect(resolveAttachmentType('audio/mp4')).toBe('audio');
    expect(resolveAttachmentType('video/quicktime')).toBe('video');
    expect(resolveAttachmentType('application/pdf')).toBe('file');
  });

  it('classe un MIME absent en `file` plutôt que de jeter', () => {
    // Les appelants rendent `att.mimeType ?? ''` : une colonne nulle en base ne
    // doit pas faire échouer le comptage de tout le message.
    expect(resolveAttachmentType('')).toBe('file');
    expect(resolveAttachmentType(null as unknown as string)).toBe('file');
  });
});

describe('statsAuthorKey', () => {
  it('crédite l\'utilisateur enregistré', () => {
    expect(statsAuthorKey(USER_B, USER_A)).toBe(USER_A);
  });

  it('retombe sur le Participant pour un anonyme', () => {
    expect(statsAuthorKey(USER_B, null)).toBe(USER_B);
    expect(statsAuthorKey(USER_B, undefined)).toBe(USER_B);
    expect(statsAuthorKey(USER_B, '')).toBe(USER_B);
  });
});

/**
 * Le balayage des messages vides est le seul écrivain de `deletedAt` qui
 * retire en LOT : il ne tient de ses messages que leur id et leur conversation,
 * jamais l'auteur ni le contenu qu'un décrément demande. Le recalcul est donc
 * le seul geste possible — et la garde d'existence est ce qui l'empêche de
 * FABRIQUER des lignes de compteurs pour des conversations dont personne n'a
 * jamais demandé les statistiques (`recompute()` fait un `upsert`).
 */
describe('recomputeIfTracked', () => {
  let service: ConversationMessageStatsService;

  beforeEach(() => {
    resetSingleton();
    service = ConversationMessageStatsService.getInstance();
  });

  it('ne touche à rien quand la conversation n\'a pas de compteurs', async () => {
    const prisma = makePrisma();
    prisma.conversationMessageStats.findUnique.mockResolvedValue(null);

    await service.recomputeIfTracked(prisma as any, CONV_ID);

    expect(prisma.message.findMany).not.toHaveBeenCalled();
    expect(prisma.conversationMessageStats.upsert).not.toHaveBeenCalled();
  });

  it('recalcule depuis les messages vivants quand les compteurs existent', async () => {
    const prisma = makePrisma();
    prisma.conversationMessageStats.findUnique.mockResolvedValue(makeExistingStats());
    prisma.message.findMany.mockResolvedValue([]);
    prisma.conversationMessageStats.upsert.mockResolvedValue(makeExistingStats({ totalMessages: 0 }));

    await service.recomputeIfTracked(prisma as any, CONV_ID);

    expect(prisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversationId: CONV_ID, deletedAt: null } })
    );
    expect(prisma.conversationMessageStats.upsert).toHaveBeenCalled();
  });
});
