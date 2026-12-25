/**
 * Clés de navigation dans le `data` des pushes sociaux (2026-07-21).
 *
 * Le handler iOS (lane N-iOS) lit défensivement :
 *  - `data.commentId`       → commentaire DÉCLENCHEUR (absent → commentaire racine)
 *  - `data.friendRequestId` → requête d'ami (absent → résolution via receivedRequests)
 *
 * Le gateway doit donc garantir que ces clés voyagent dans le `data` du push
 * pour les producteurs sociaux :
 *  - post_comment / comment_reply           → commentId du commentaire créé
 *  - story_new_comment / story_thread_reply
 *    / friend_story_comment (fan-out batch) → commentId du commentaire créé
 *  - friend_request                         → friendRequestId
 *
 * Le `data` est un Record<string,string> (contrainte APNs/FCM) : les clés sont
 * TOUJOURS présentes, chaîne vide quand non applicables.
 *
 * @jest-environment node
 */
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { CIRCLE_NOTIFY_KEYS } from '@meeshy/shared/utils/relation-levels';
import { sharedFriendships } from '../../../helpers/shared-friendships';

/** Entourage réglé à « Ami » (#13929) : ce cas porte sur les clés du push, pas sur le cran. */
const ENTOURAGE_FRIEND = { notification: Object.fromEntries(CIRCLE_NOTIFY_KEYS.map((key) => [key, 'FRIEND'])) };

jest.mock('../../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
}));

const ACTOR_ID = '507f1f77bcf86cd799439011';
const RECIPIENT_ID = '507f1f77bcf86cd799439012';
const PREV_COMMENTER_ID = '507f1f77bcf86cd799439013';
const FRIEND_ID = '507f1f77bcf86cd799439014';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const COMMENT_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const FRIEND_REQUEST_ID = 'cccccccccccccccccccccccc';

const makePrismaMock = () => ({
  notification: {
    create: jest.fn().mockImplementation((args: any) => ({ id: 'notif_emitted', ...args.data })),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  },
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(async (args: any) => (args?.where?.isActive === true ? (args.where.id?.in ?? []).map((id: string) => ({ id })) : [])), // #14234 comptes vivants
    findFirst: jest.fn().mockResolvedValue(null),
  },
  conversation: {
    findUnique: jest.fn(),
  },
  // Audience du post declaree PUBLIC : les notifications a destinataire unique du
  // fil (reponse, like, reaction sur commentaire) verifient desormais que le
  // destinataire peut encore voir le post. Ces fichiers portent sur le wording,
  // la langue et le payload push — pas sur le droit de voir.
  post: { findFirst: jest.fn().mockResolvedValue({ authorId: 'post-author', visibility: 'PUBLIC', visibilityUserIds: [] }) },
  userPreferences: {
    findUnique: jest.fn().mockResolvedValue(null),
  },
  message: { findUnique: jest.fn() },
  postComment: { findMany: jest.fn().mockResolvedValue([]) },
  postReaction: { findMany: jest.fn().mockResolvedValue([]) },
  friendRequest: { findMany: jest.fn().mockResolvedValue([]) },
  userRelation: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
  participant: { findMany: jest.fn().mockResolvedValue([]) },
}) as any;

type PushCall = { userId: string; payload: { data: Record<string, string> } };

describe('Push data — clés de navigation commentId / friendRequestId', () => {
  let prisma: any;
  let sendToUser: jest.Mock;
  let service: NotificationService;

  const pushCalls = (): PushCall[] => sendToUser.mock.calls.map((c: any[]) => c[0]);
  const pushDataOfType = (type: string): Record<string, string> | undefined =>
    pushCalls().map((c) => c.payload.data).find((d) => d.type === type);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    service = new NotificationService(prisma);
    sendToUser = jest.fn().mockResolvedValue(undefined);
    service.setPushNotificationService({ sendToUser } as any);

    prisma.user.findUnique.mockImplementation(({ where }: any) =>
      Promise.resolve(
        where.id === ACTOR_ID
          ? { username: 'bob', displayName: 'Bob Commentateur', avatar: null }
          : { username: 'alice', displayName: 'Alice Autrice', avatar: null }
      )
    );
  });

  it('test_createPostCommentNotification_push_dataCarriesTriggeringCommentId', async () => {
    await service.createPostCommentNotification({
      actorId: ACTOR_ID,
      postId: POST_ID,
      postAuthorId: RECIPIENT_ID,
      commentId: COMMENT_ID,
      commentPreview: 'Trop drôle !',
      postType: 'POST',
    });

    const data = pushDataOfType('post_comment');
    expect(data).toBeDefined();
    expect(data!.commentId).toBe(COMMENT_ID);
    expect(data!.postId).toBe(POST_ID);
  });

  it('test_createPostCommentNotification_push_friendRequestIdIsEmptyString', async () => {
    await service.createPostCommentNotification({
      actorId: ACTOR_ID,
      postId: POST_ID,
      postAuthorId: RECIPIENT_ID,
      commentId: COMMENT_ID,
      commentPreview: 'Trop drôle !',
    });

    expect(pushDataOfType('post_comment')!.friendRequestId).toBe('');
  });

  it('test_createCommentReplyNotification_push_dataCarriesTriggeringCommentId', async () => {
    await service.createCommentReplyNotification({
      actorId: ACTOR_ID,
      postId: POST_ID,
      commentAuthorId: RECIPIENT_ID,
      commentId: COMMENT_ID,
      replyPreview: 'Complètement d’accord',
      parentCommentPreview: 'Quel beau voyage',
    });

    const data = pushDataOfType('comment_reply');
    expect(data).toBeDefined();
    expect(data!.commentId).toBe(COMMENT_ID);
    expect(data!.postId).toBe(POST_ID);
  });

  it('test_createStoryCommentNotificationsBatch_allBuckets_dataCarriesTriggeringCommentId', async () => {
    prisma.postComment.findMany.mockResolvedValue([{ authorId: PREV_COMMENTER_ID }]);
    prisma.userPreferences.findUnique.mockResolvedValue(ENTOURAGE_FRIEND);
    sharedFriendships(prisma.friendRequest.findMany, RECIPIENT_ID, ACTOR_ID)([
      { senderId: RECIPIENT_ID, receiverId: FRIEND_ID },
    ]);

    await service.createStoryCommentNotificationsBatch({
      postId: POST_ID,
      commentId: COMMENT_ID,
      storyAuthorId: RECIPIENT_ID,
      commenterId: ACTOR_ID,
      commentExcerpt: 'Magnifique coucher de soleil',
      postType: 'STORY',
      visibility: 'PUBLIC',
    });

    const byType = {
      story_new_comment: pushDataOfType('story_new_comment'),
      story_thread_reply: pushDataOfType('story_thread_reply'),
      friend_story_comment: pushDataOfType('friend_story_comment'),
    };

    expect(byType.story_new_comment).toBeDefined();
    expect(byType.story_thread_reply).toBeDefined();
    expect(byType.friend_story_comment).toBeDefined();
    for (const data of Object.values(byType)) {
      expect(data!.commentId).toBe(COMMENT_ID);
      expect(data!.postId).toBe(POST_ID);
    }
  });

  it('test_createFriendRequestNotification_push_dataCarriesFriendRequestId', async () => {
    await service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: ACTOR_ID,
      friendRequestId: FRIEND_REQUEST_ID,
    });

    const data = pushDataOfType('friend_request');
    expect(data).toBeDefined();
    expect(data!.friendRequestId).toBe(FRIEND_REQUEST_ID);
  });

  it('test_createFriendRequestNotification_push_commentIdIsEmptyString', async () => {
    await service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: ACTOR_ID,
      friendRequestId: FRIEND_REQUEST_ID,
    });

    expect(pushDataOfType('friend_request')!.commentId).toBe('');
  });

  it('test_communityAdded_push_dataCarriesCommunityId_andIsEmptyElsewhere (#18052)', async () => {
    const COMMUNITY_ID = 'dddddddddddddddddddddddd';
    await service.createNotification({
      userId: RECIPIENT_ID,
      type: 'community_invite',
      priority: 'normal',
      content: 'Ajouté à la communauté Jardins',
      actor: { id: ACTOR_ID, username: 'bob', displayName: 'Bob' },
      context: { communityId: COMMUNITY_ID, communityName: 'Jardins' },
      metadata: { action: 'view_community' },
      lang: 'fr',
    });
    await service.createFriendRequestNotification({
      recipientUserId: RECIPIENT_ID,
      requesterId: ACTOR_ID,
      friendRequestId: FRIEND_REQUEST_ID,
    });

    expect(pushDataOfType('community_invite')!.communityId).toBe(COMMUNITY_ID);
    expect(pushDataOfType('friend_request')!.communityId).toBe('');
  });
});
