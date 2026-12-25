/**
 * Unit tests for Phase 4F — friend content notification fan-out
 *
 * Covers:
 *  - createFriendContentNotificationsBatch: type mapping per contentType
 *  - Fan-out to the author's entourage (here set to « Ami », #13929), capped at 500
 *  - Self-author skip (paranoid check)
 *  - excludeUserIds dedup (user_mentioned takes priority over friend_new_*)
 *  - Duplicate friend dedup (seenIds)
 *  - authorId not found → early return
 *  - Promise.allSettled resilience: one failure does not block other recipients
 *
 * Rate-limiting decision (v1): no aggregation, no per-author burst limit.
 * Each post/story/mood triggers a notification to all friends unconditionally.
 * This is intentional and documented — aggregation deferred to v2.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') || '',
  },
}));

// Double PARTAGÉ — cf. `helpers/notification-service-doubles.ts`. Un
// double écrit à la main ici dérive dès que `SecuritySanitizer` gagne
// une méthode, et le symptôme est un APPEL qui échoue, pas une
// assertion qui rougit.
jest.mock('../../../utils/sanitize', () =>
  require('../../helpers/notification-service-doubles').makeSanitizeModule()
);

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
      createMany: jest.fn(),
    },
    notificationPreference: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(async (args: any) => (args?.where?.isActive === true ? (args.where.id?.in ?? []).map((id: string) => ({ id })) : [])), // #14234 comptes vivants
      findRaw: jest.fn(async () => []),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    conversation: {
      findUnique: jest.fn(),
    },
    userPreferences: {
      findUnique: jest.fn(),
    },
    relationFeatureSetting: { findMany: jest.fn(async () => []) },
    postComment: {
      findMany: jest.fn(),
    },
    postReaction: {
      findMany: jest.fn(),
    },
    friendRequest: {
      findMany: jest.fn(),
    },
    communityMember: {
      findMany: jest.fn(),
    },
    userRelation: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    participant: { findMany: jest.fn().mockResolvedValue([]) },
  };

  return {
    PrismaClient: jest.fn(() => mockPrisma),
  };
});

jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(),
  cert: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ send: jest.fn().mockResolvedValue('message-id') })),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../utils/logger-enhanced'),
  notificationLogger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
  securityLogger: {
    logViolation: jest.fn(),
    logAttempt: jest.fn(),
    logSuccess: jest.fn(),
  },
}));

import { NotificationService } from '../../../services/notifications/NotificationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { CIRCLE_NOTIFY_KEYS } from '@meeshy/shared/utils/relation-levels';

// -------------------------------------------------------
// Test helpers & fixtures
// -------------------------------------------------------

const AUTHOR_ID = '507f1f77bcf86cd799439011';
const FRIEND_1 = '507f1f77bcf86cd799439012';
const FRIEND_2 = '507f1f77bcf86cd799439013';
const FRIEND_3 = '507f1f77bcf86cd799439014';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const AUTHOR_ENTOURAGE_FRIEND = Object.fromEntries(CIRCLE_NOTIFY_KEYS.map((key) => [key, 'FRIEND']));
const authorPrefs = (others: unknown) => ({ where }: { where: { userId: string } }) =>
  Promise.resolve(where.userId === AUTHOR_ID ? { notification: AUTHOR_ENTOURAGE_FRIEND } : others);

function makeNotif(type: string) {
  return {
    id: `notif-${type}-${Math.random()}`,
    type,
    isRead: false,
    createdAt: new Date(),
    content: '',
    priority: 'normal',
    actor: null,
    context: {},
    metadata: {},
    delivery: { emailSent: false, pushSent: false },
  };
}

function makeFriendRequest(senderId: string, receiverId: string) {
  return { senderId, receiverId };
}

/** Amis en nombre — pour éprouver le plafond de fan-out et sa ligne témoin. */
const friendAt = (n: number) => `607f1f77bcf86cd7994${String(n).padStart(5, '0')}`;

const warnMock = () =>
  (jest.requireMock('../../../utils/logger-enhanced') as {
    notificationLogger: { warn: jest.Mock };
  }).notificationLogger.warn;

// -------------------------------------------------------
// Tests
// -------------------------------------------------------

describe('NotificationService — Phase 4F: friend content fan-out', () => {
  let service: NotificationService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  let mockIO: { to: jest.Mock; emit: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();

    prisma = new PrismaClient();
    service = new NotificationService(prisma as any);

    mockIO = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
    };

    service.setSocketIO(mockIO as any, new Map());

    // No prefs override; the AUTHOR's entourage is « Ami » (#13929 — defaults in notifs-cercles-13929.test.ts)
    (prisma.userPreferences.findUnique as jest.Mock).mockImplementation(authorPrefs(null));

    // Author found by default
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      username: 'author_user',
      displayName: 'Author',
      avatar: null,
    });

    // Default: notification create succeeds
    (prisma.notification.create as jest.Mock).mockImplementation(
      ({ data }: { data: { type: string } }) => Promise.resolve(makeNotif(data.type))
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // =====================================================
  // Type mapping per contentType
  // =====================================================

  describe('contentType → notification type mapping', () => {
    it('test_createFriendContentNotificationsBatch_STORY_createsFriendNewStory', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_story');
    });

    it('test_createFriendContentNotificationsBatch_POST_createsFriendNewPost', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_post');
    });

    it('test_createFriendContentNotificationsBatch_MOOD_createsFriendNewMood', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'MOOD',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_mood');
    });

    it('test_createFriendContentNotificationsBatch_STATUS_mapsTofriendNewMood', async () => {
      // STATUS and MOOD share friend_new_mood to avoid type proliferation
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STATUS',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_mood');
    });

    it('test_createFriendContentNotificationsBatch_REEL_createsFriendNewPost', async () => {
      // REEL borrows the friend_new_post type (variante de post) but keeps its
      // own entity-aware wording; the type must still map to friend_new_post.
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'REEL',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_post');
    });
  });

  // =====================================================
  // Push body content — must never be empty
  // =====================================================

  describe('notification content (push body)', () => {
    it('test_createFriendContentNotificationsBatch_noExcerpt_STORY_usesFallbackPhrase', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { content: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.content).toBe('a publié une nouvelle story');
    });

    it('test_createFriendContentNotificationsBatch_noExcerpt_POST_usesFallbackPhrase', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { content: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.content).toBe('a publié un nouveau post');
    });

    it('test_createFriendContentNotificationsBatch_noExcerpt_REEL_usesReelFallbackPhrase', async () => {
      // A friend's new reel must announce itself as a reel, not a post — the
      // REEL discriminant is kept in metadata precisely for this display.
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'REEL',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { content: string; subtitle: string | null; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.content).toBe('a publié un nouveau réel');
      expect(call![0].data.subtitle).toBe('Nouveau réel');
    });

    it('test_createFriendContentNotificationsBatch_noExcerpt_STATUS_usesMoodFallbackPhrase', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STATUS',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { content: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.content).toBe('a publié une nouvelle humeur');
    });

    it('test_createFriendContentNotificationsBatch_withExcerpt_usesExcerptAsContent', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        excerpt: 'Look at this sunset',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { content: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.content).toBe('Petit message texte');
    });
  });

  // =====================================================
  // Fan-out to multiple friends
  // =====================================================

  describe('friend fan-out', () => {
    it('test_createFriendContentNotificationsBatch_multipleFriends_allReceiveNotification', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(FRIEND_2, AUTHOR_ID), // bidirectional
        makeFriendRequest(AUTHOR_ID, FRIEND_3),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).toContain(FRIEND_1);
      expect(recipientIds).toContain(FRIEND_2);
      expect(recipientIds).toContain(FRIEND_3);
    });

    it('test_createFriendContentNotificationsBatch_noFriends_noNotificationsCreated', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('test_createFriendContentNotificationsBatch_friendQueryUsesAcceptedStatusAndOr', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      expect(prisma.friendRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'accepted',
            OR: [{ senderId: AUTHOR_ID }, { receiverId: AUTHOR_ID }],
          }),
        })
      );
    });

    it('test_createFriendContentNotificationsBatch_friendQueryCappedAt500PlusWitnessRow', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      expect(prisma.friendRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 1001 })
      );
    });

    // Le cycle 32 a rendu la troncature observable ; la ligne témoin la rend
    // EXACTE. Un auteur à exactement 500 amis a un seau COMPLET — le déclarer
    // tronqué le ferait crier au loup à chacune de ses publications.
    it('test_createFriendContentNotificationsBatch_exactlyCapFriends_staysSilent', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue(
        Array.from({ length: 500 }, (_, i) => makeFriendRequest(AUTHOR_ID, friendAt(i)))
      );

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        visibility: 'PUBLIC',
      });

      expect(warnMock()).not.toHaveBeenCalled();
    });

    it('test_createFriendContentNotificationsBatch_witnessRow_countedThenDropped', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue(
        Array.from({ length: 501 }, (_, i) => makeFriendRequest(AUTHOR_ID, friendAt(i)))
      );

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        visibility: 'PUBLIC',
      });

      expect(warnMock()).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ ownerId: AUTHOR_ID, cap: 500 })
      );
      // Le témoin compte, il ne diffuse pas : sans le `slice`, la borne
      // passerait silencieusement de 500 à 501.
      const notified = (prisma.notification.create as jest.Mock).mock.calls.map(
        (call) => call[0].data.userId
      );
      expect(notified).toHaveLength(500);
      expect(notified).not.toContain(friendAt(500));
    });

    it('test_createFriendContentNotificationsBatch_friendQueryOrderedByUpdatedAtDesc', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      expect(prisma.friendRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { updatedAt: 'desc' } })
      );
    });
  });

  // =====================================================
  // Self-author paranoid skip
  // =====================================================

  describe('self-author skip', () => {
    it('test_createFriendContentNotificationsBatch_authorInFriendList_notSentToSelf', async () => {
      // Paranoid check: author somehow appears as their own friend
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, AUTHOR_ID),
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const selfCall = calls.find((c) => c[0].data.userId === AUTHOR_ID);
      expect(selfCall).toBeUndefined();

      const friendCall = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(friendCall).toBeDefined();
    });
  });

  // =====================================================
  // excludeUserIds dedup (user_mentioned takes priority)
  // =====================================================

  describe('excludeUserIds dedup', () => {
    it('test_createFriendContentNotificationsBatch_mentionedFriend_excludedFromFanOut', async () => {
      // FRIEND_1 was @mentioned in the post → should only get user_mentioned, not friend_new_post
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        excludeUserIds: [FRIEND_1],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const friend1Call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(friend1Call).toBeUndefined();

      const friend2Call = calls.find((c) => c[0].data.userId === FRIEND_2);
      expect(friend2Call).toBeDefined();
    });

    it('test_createFriendContentNotificationsBatch_noExcludeUserIds_allFriendsNotified', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        // no excludeUserIds
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      expect(calls.find((c) => c[0].data.userId === FRIEND_1)).toBeDefined();
      expect(calls.find((c) => c[0].data.userId === FRIEND_2)).toBeDefined();
    });

    it('test_createFriendContentNotificationsBatch_multipleExcluded_allSkipped', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([FRIEND_1, FRIEND_2, FRIEND_3].map((f) => makeFriendRequest(AUTHOR_ID, f)));

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        excludeUserIds: [FRIEND_1, FRIEND_2],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      expect(calls.find((c) => c[0].data.userId === FRIEND_1)).toBeUndefined();
      expect(calls.find((c) => c[0].data.userId === FRIEND_2)).toBeUndefined();
      expect(calls.find((c) => c[0].data.userId === FRIEND_3)).toBeDefined();
    });
  });

  // =====================================================
  // Duplicate friend dedup (seenIds)
  // =====================================================

  describe('duplicate dedup (seenIds)', () => {
    it('test_createFriendContentNotificationsBatch_duplicateFriendRow_onlyOneNotificationCreated', async () => {
      // Two friend rows resolving to the same friendId (data anomaly guard)
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(FRIEND_1, AUTHOR_ID), // duplicate from other direction
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const friend1Calls = calls.filter((c) => c[0].data.userId === FRIEND_1);
      expect(friend1Calls).toHaveLength(1);
    });
  });

  // =====================================================
  // Author not found → early return
  // =====================================================

  describe('early return when author not found', () => {
    it('test_createFriendContentNotificationsBatch_authorNotFound_earlyReturn', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      expect(prisma.notification.create).not.toHaveBeenCalled();
      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });
  });

  // =====================================================
  // Promise.allSettled resilience
  // =====================================================

  describe('Promise.allSettled resilience', () => {
    it('test_createFriendContentNotificationsBatch_oneRecipientThrows_othersStillNotified', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      (prisma.notification.create as jest.Mock)
        .mockRejectedValueOnce(new Error('DB error for FRIEND_1'))
        .mockResolvedValueOnce(makeNotif('friend_new_post'));

      await expect(
        service.createFriendContentNotificationsBatch({
          postId: POST_ID,
          authorId: AUTHOR_ID,
          contentType: 'POST',
        })
      ).resolves.not.toThrow();

      // Both friends were attempted
      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    });

    it('test_createFriendContentNotificationsBatch_allFail_doesNotThrow', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      (prisma.notification.create as jest.Mock).mockRejectedValue(new Error('DB down'));

      await expect(
        service.createFriendContentNotificationsBatch({
          postId: POST_ID,
          authorId: AUTHOR_ID,
          contentType: 'STORY',
        })
      ).resolves.not.toThrow();
    });
  });

  // =====================================================
  // Context: postId included in notification
  // =====================================================

  describe('notification context', () => {
    it('test_createFriendContentNotificationsBatch_notificationContextIncludesPostId', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { context: { postId?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.context).toMatchObject({ postId: POST_ID });
    });

    it('test_createFriendContentNotificationsBatch_priority_isNormal', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { priority: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.priority).toBe('normal');
    });
  });

  // =====================================================
  // REEL distinction (réel vs post/story/mood)
  // =====================================================

  describe('REEL content type', () => {
    it('test_createFriendContentNotificationsBatch_REEL_mapsToFriendNewPostType', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'REEL',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { type: string; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.type).toBe('friend_new_post');
    });

    it('test_createFriendContentNotificationsBatch_REEL_preservesContentTypeInMetadata', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'REEL',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { metadata: { contentType?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.metadata.contentType).toBe('REEL');
    });

    // `postType` est la clé que lisent le payload push (`data.postType`) et le
    // routage client. Sans ce miroir, un réel d'ami arrivait sans discriminant
    // et ouvrait le détail de post plat au lieu du lecteur immersif.
    it('test_createFriendContentNotificationsBatch_REEL_mirrorsDiscriminantIntoPostType', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'REEL',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { metadata: { postType?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.metadata.postType).toBe('REEL');
    });

    it('test_createFriendContentNotificationsBatch_STORY_mirrorsDiscriminantIntoPostType', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { metadata: { postType?: string; contentType?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.metadata.postType).toBe('STORY');
      expect(call![0].data.metadata.contentType).toBe('STORY');
    });
  });

  // =====================================================
  // Post publication / expiry context (story expirée)
  // =====================================================

  describe('post timestamps in context', () => {
    it('test_createFriendContentNotificationsBatch_storyExpiry_persistedInContext', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);
      const createdAt = new Date('2026-06-20T10:00:00.000Z');
      const expiresAt = new Date('2026-06-21T10:00:00.000Z');

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        postCreatedAt: createdAt,
        postExpiresAt: expiresAt,
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { context: { postCreatedAt?: string; postExpiresAt?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.context.postCreatedAt).toBe(createdAt.toISOString());
      expect(call![0].data.context.postExpiresAt).toBe(expiresAt.toISOString());
    });

    it('test_createFriendContentNotificationsBatch_noTimestamps_contextOmitsThem', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { context: Record<string, unknown>; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.context).not.toHaveProperty('postExpiresAt');
      expect(call![0].data.context).not.toHaveProperty('postCreatedAt');
    });

    it('test_createFriendContentNotificationsBatch_mediaType_persistedInMetadata', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        mediaType: 'image',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { metadata: { mediaType?: string }; userId: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call![0].data.metadata.mediaType).toBe('image');
    });
  });

  // =====================================================
  // Visibility filtering
  // =====================================================

  describe('visibility filtering', () => {
    it('test_createFriendContentNotificationsBatch_PRIVATE_noNotificationsSent', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'PRIVATE',
      });

      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('test_createFriendContentNotificationsBatch_ONLY_notifiesOnlyVisibilityUserIds', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
        makeFriendRequest(AUTHOR_ID, FRIEND_3),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'ONLY',
        visibilityUserIds: [FRIEND_2],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).not.toContain(FRIEND_1);
      expect(recipientIds).toContain(FRIEND_2);
      expect(recipientIds).not.toContain(FRIEND_3);
    });

    it('test_createFriendContentNotificationsBatch_EXCEPT_notifiesFriendsExcludingListedIds', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
        makeFriendRequest(AUTHOR_ID, FRIEND_3),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'EXCEPT',
        visibilityUserIds: [FRIEND_2],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).toContain(FRIEND_1);
      expect(recipientIds).not.toContain(FRIEND_2);
      expect(recipientIds).toContain(FRIEND_3);
    });

    it('test_createFriendContentNotificationsBatch_PUBLIC_notifiesAllFriends', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'PUBLIC',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).toContain(FRIEND_1);
      expect(recipientIds).toContain(FRIEND_2);
    });

    it('test_createFriendContentNotificationsBatch_FRIENDS_notifiesAllFriends', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'FRIENDS',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).toContain(FRIEND_1);
      expect(recipientIds).toContain(FRIEND_2);
    });

    it('test_createFriendContentNotificationsBatch_noVisibility_defaultsToAllFriends', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        // no visibility field → backward-compatible default (PUBLIC)
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      expect(calls.find((c) => c[0].data.userId === FRIEND_1)).toBeDefined();
    });

    it('test_createFriendContentNotificationsBatch_ONLY_excludesExcludeUserIds', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
        makeFriendRequest(AUTHOR_ID, FRIEND_3),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'ONLY',
        visibilityUserIds: [FRIEND_2, FRIEND_3],
        excludeUserIds: [FRIEND_2],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).not.toContain(FRIEND_2);
      expect(recipientIds).toContain(FRIEND_3);
      expect(recipientIds).not.toContain(FRIEND_1);
    });

    it('test_createFriendContentNotificationsBatch_COMMUNITY_notifiesCoMembersOfTheEntourageOnly', async () => {
      // #13929 : entourage « Ami » (qui est PRÉVENU) ∩ admission COMMUNITY (qui peut VOIR).
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1), // contact, NOT a community member
        makeFriendRequest(AUTHOR_ID, FRIEND_2), // contact AND community member
      ]);
      // getCommunityCoMemberIds: 1er findMany → appartenances de l'auteur,
      // 2e findMany → co-membres actifs de ces communautés.
      (prisma.communityMember.findMany as jest.Mock)
        .mockResolvedValueOnce([{ communityId: 'community-1' }])
        .mockResolvedValueOnce([{ userId: FRIEND_2 }, { userId: FRIEND_3 }]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        visibility: 'COMMUNITY',
        communityId: null,
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).toContain(FRIEND_2);
      expect(recipientIds).not.toContain(FRIEND_3);
      expect(recipientIds).not.toContain(FRIEND_1);
    });

    it('test_createFriendContentNotificationsBatch_COMMUNITY_excludesAuthorAndExcludeUserIds', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_2),
        makeFriendRequest(AUTHOR_ID, FRIEND_3),
      ]);
      (prisma.communityMember.findMany as jest.Mock)
        .mockResolvedValueOnce([{ communityId: 'community-1' }])
        .mockResolvedValueOnce([{ userId: AUTHOR_ID }, { userId: FRIEND_2 }, { userId: FRIEND_3 }]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
        visibility: 'COMMUNITY',
        communityId: null,
        excludeUserIds: [FRIEND_2],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).not.toContain(AUTHOR_ID);
      expect(recipientIds).not.toContain(FRIEND_2);
      expect(recipientIds).toContain(FRIEND_3);
    });

    it('test_createFriendContentNotificationsBatch_ONLY_doesNotSendToAuthor', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        visibility: 'ONLY',
        visibilityUserIds: [AUTHOR_ID, FRIEND_1],
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string } }]
      >;
      const recipientIds = calls.map((c) => c[0].data.userId);
      expect(recipientIds).not.toContain(AUTHOR_ID);
      expect(recipientIds).toContain(FRIEND_1);
    });
  });

  // =====================================================
  // GW2 — friendContentEnabled preference gating
  // =====================================================

  describe('friendContentEnabled preference', () => {
    const disabledPrefs = { notification: { friendContentEnabled: false } };

    it.each([
      ['POST', 'friend_new_post'],
      ['STORY', 'friend_new_story'],
      ['MOOD', 'friend_new_mood'],
    ] as const)(
      'test_createFriendContentNotificationsBatch_%s_friendContentDisabled_skipsRecipient',
      async (contentType) => {
        (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
          makeFriendRequest(AUTHOR_ID, FRIEND_1),
        ]);
        (prisma.userPreferences.findUnique as jest.Mock).mockImplementation(authorPrefs(disabledPrefs));

        await service.createFriendContentNotificationsBatch({
          postId: POST_ID,
          authorId: AUTHOR_ID,
          contentType,
        });

        expect(prisma.notification.create).not.toHaveBeenCalled();
      }
    );

    it('test_createFriendContentNotificationsBatch_friendContentAbsent_defaultsToEnabled', async () => {
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);
      (prisma.userPreferences.findUnique as jest.Mock).mockImplementation(authorPrefs({ notification: {} }));

      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const calls = (prisma.notification.create as jest.Mock).mock.calls as Array<
        [{ data: { userId: string; type: string } }]
      >;
      const call = calls.find((c) => c[0].data.userId === FRIEND_1);
      expect(call).toBeDefined();
      expect(call![0].data.type).toBe('friend_new_post');
    });

    it('test_createFriendContentNotificationsBatch_friendContentDisabled_doesNotAffectOtherTypes', async () => {
      (prisma.userPreferences.findUnique as jest.Mock).mockResolvedValue(disabledPrefs);
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: FRIEND_1,
        username: 'liker',
        displayName: 'Liker',
        avatar: null,
        systemLanguage: 'fr',
      });
      (prisma.postComment.findMany as jest.Mock).mockResolvedValue([]);

      await service.createPostLikeNotification({
        actorId: FRIEND_1,
        postId: POST_ID,
        postAuthorId: AUTHOR_ID,
        emoji: '❤️',
        postType: 'POST',
      });

      expect(prisma.notification.create).toHaveBeenCalled();
    });
  });
  // =====================================================
  // Bannière push — la même phrase ne s'écrit jamais deux fois
  // =====================================================

  describe('push banner — pas de ligne dupliquée', () => {
    let sendToUser: jest.Mock;

    // Même extraction que `NotificationService.pushMessage.test.ts` :
    // `sendToUser({ userId, types, payload })`.
    const lastPushPayload = () => {
      const calls = sendToUser.mock.calls as Array<
        [{ payload: { title: string; subtitle?: string; body: string } }]
      >;
      expect(calls.length).toBeGreaterThan(0);
      return calls[calls.length - 1][0].payload;
    };

    beforeEach(() => {
      sendToUser = jest.fn().mockResolvedValue(undefined);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      service.setPushNotificationService({ sendToUser } as any);
      (prisma.friendRequest.findMany as jest.Mock).mockResolvedValue([
        makeFriendRequest(AUTHOR_ID, FRIEND_1),
      ]);
    });

    it('test_pushBanner_storyWithoutExcerpt_doesNotRepeatTheActionInBothLines', async () => {
      // Le défaut signalé le 2026-08-22 : « brayan njiki / a publié une nouvelle
      // story / a publié une nouvelle story ». Sans excerpt, le corps retombe
      // sur la phrase d'action — que le subtitle porte déjà.
      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
      });

      const payload = lastPushPayload();
      expect(payload.body).toBe('a publié une nouvelle story');
      expect(payload.subtitle).toBeUndefined();
    });

    it('test_pushBanner_neverEmptiesTheBodyToDeduplicate', async () => {
      // Le sens du correctif : c'est le subtitle qui tombe. Le corps part aussi
      // vers FCM et WebPush, qui ne rendent aucun subtitle — le vider laisserait
      // trois plateformes avec une alerte sans texte.
      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'POST',
      });

      const payload = lastPushPayload();
      expect(payload.body).toBe('a publié un nouveau post');
      expect(payload.body.length).toBeGreaterThan(0);
      // Le porteur produit a signalé le MÊME défaut sur la création de post :
      // le correctif est générique (il compare les deux lignes, il ne connaît
      // pas les types), la couverture le dit explicitement plutôt que de le
      // laisser déduire du cas STORY.
      expect(payload.subtitle).toBeUndefined();
    });

    it('test_pushBanner_withExcerpt_keepsBothLinesBecauseTheyDiffer', async () => {
      // Non-régression du cas nominal : quand le contenu a un aperçu, les deux
      // lignes disent des choses DIFFÉRENTES et doivent toutes deux survivre.
      await service.createFriendContentNotificationsBatch({
        postId: POST_ID,
        authorId: AUTHOR_ID,
        contentType: 'STORY',
        excerpt: 'Mon voyage à Douala',
      });

      const payload = lastPushPayload();
      expect(payload.body).toBe('Petit message texte');
      expect(payload.subtitle).toBe('a publié une nouvelle story');
    });
  });
});
