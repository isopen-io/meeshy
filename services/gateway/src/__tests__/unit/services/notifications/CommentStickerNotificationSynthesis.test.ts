/**
 * #23325 — la bannière d'un commentaire-STICKER dit « Sticker », comme celle
 * d'un message (`contentSynthesis` + détail `sticker`, `stickerDetailOf`).
 * Sans texte, elle partait au corps VIDE (`textSynthesis('')`) ; par
 * référence, elle disait « Petit message texte » pour le texte du sticker.
 *
 * Les assertions passent par le payload `notification:new`, qui porte le corps
 * que les trois clients rendent.
 *
 * @jest-environment node
 */
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { CIRCLE_NOTIFY_KEYS } from '@meeshy/shared/utils/relation-levels';
import { sharedFriendships } from '../../../helpers/shared-friendships';

jest.mock('../../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
}));

const ACTOR_ID = '507f1f77bcf86cd799439011';
const RECIPIENT_ID = '507f1f77bcf86cd799439012';
const PREV_COMMENTER_ID = '507f1f77bcf86cd799439013';
const FRIEND_ID = '507f1f77bcf86cd799439014';
const MENTIONED_ID = '507f1f77bcf86cd799439015';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const COMMENT_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ENTOURAGE_FRIEND = { notification: Object.fromEntries(CIRCLE_NOTIFY_KEYS.map((key) => [key, 'FRIEND'])) };
const FIRE = { emoji: '🔥' } as const;

const makePrisma = () => ({
  notification: {
    create: jest.fn().mockImplementation((args: any) => ({ id: 'notif', ...args.data })),
    findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn(),
    delete: jest.fn(), deleteMany: jest.fn(), count: jest.fn().mockResolvedValue(0),
  },
  user: {
    findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(
      where.id === ACTOR_ID
        ? { username: 'bob', displayName: 'Bob', avatar: null }
        : { username: 'alice', displayName: 'Alice', avatar: null },
    )),
    findMany: jest.fn(async (args: any) => (args?.where?.isActive === true ? (args.where.id?.in ?? []).map((id: string) => ({ id })) : [])),
    findFirst: jest.fn().mockResolvedValue(null),
  },
  conversation: { findUnique: jest.fn() },
  post: { findFirst: jest.fn().mockResolvedValue({ authorId: 'post-author', visibility: 'PUBLIC', visibilityUserIds: [] }) },
  userPreferences: { findUnique: jest.fn().mockResolvedValue(null) },
  message: { findUnique: jest.fn() },
  postComment: { findMany: jest.fn().mockResolvedValue([]) },
  postReaction: { findMany: jest.fn().mockResolvedValue([]) },
  friendRequest: { findMany: jest.fn().mockResolvedValue([]) },
  userRelation: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
  participant: { findMany: jest.fn().mockResolvedValue([]) },
}) as any;

const makeIO = () => ({
  to: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(),
  fetchSockets: jest.fn().mockResolvedValue([]), emit: jest.fn(),
}) as any;

const payloadOfType = (io: any, type: string): any | undefined =>
  io.emit.mock.calls
    .filter((c: any[]) => c[0] === SERVER_EVENTS.NOTIFICATION_NEW)
    .map((c: any[]) => c[1])
    .find((p: any) => p.type === type);

const setup = () => {
  const prisma = makePrisma();
  const io = makeIO();
  const service = new NotificationService(prisma);
  service.setSocketIO(io);
  return { prisma, io, service };
};

describe('#23325 — la bannière d’un commentaire-sticker', () => {
  it('post_comment : un sticker SEUL se dit « Sticker », jamais un corps vide', async () => {
    const { io, service } = setup();
    await service.createPostCommentNotification({
      actorId: ACTOR_ID, postId: POST_ID, postAuthorId: RECIPIENT_ID, commentId: COMMENT_ID,
      commentPreview: '', commentSticker: FIRE,
    });
    expect(payloadOfType(io, 'post_comment').content).toBe('Sticker');
  });

  it('post_comment : sticker + texte se disent tous deux', async () => {
    const { io, service } = setup();
    await service.createPostCommentNotification({
      actorId: ACTOR_ID, postId: POST_ID, postAuthorId: RECIPIENT_ID, commentId: COMMENT_ID,
      commentPreview: 'Trop drôle !', commentSticker: FIRE,
    });
    expect(payloadOfType(io, 'post_comment').content).toBe('Petit message texte · Sticker');
  });

  it('post_comment : un sticker de PACK dit « Sticker · alt », son texte (celui du sticker) ne compte pour aucun mot', async () => {
    const { io, service } = setup();
    await service.createPostCommentNotification({
      actorId: ACTOR_ID, postId: POST_ID, postAuthorId: RECIPIENT_ID, commentId: COMMENT_ID,
      commentPreview: 'Coucou',
      commentSticker: { emoji: '👋', ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' } },
    });
    expect(payloadOfType(io, 'post_comment').content).toBe('Sticker · 👋');
  });

  it('post_comment : sans sticker, rien ne change (texte seul)', async () => {
    const { io, service } = setup();
    await service.createPostCommentNotification({
      actorId: ACTOR_ID, postId: POST_ID, postAuthorId: RECIPIENT_ID, commentId: COMMENT_ID,
      commentPreview: 'Trop drôle !',
    });
    expect(payloadOfType(io, 'post_comment').content).toBe('Petit message texte');
  });

  it('comment_reply : une réponse par un sticker se dit « Sticker »', async () => {
    const { io, service } = setup();
    await service.createCommentReplyNotification({
      actorId: ACTOR_ID, postId: POST_ID, commentAuthorId: RECIPIENT_ID, commentId: COMMENT_ID,
      replyPreview: '', commentSticker: FIRE,
    });
    expect(payloadOfType(io, 'comment_reply').content).toBe('Sticker');
  });

  it('story : l’auteur, le fil et les amis lisent « Sticker »', async () => {
    const { prisma, io, service } = setup();
    prisma.postComment.findMany.mockResolvedValue([{ authorId: PREV_COMMENTER_ID }]);
    prisma.userPreferences.findUnique.mockResolvedValue(ENTOURAGE_FRIEND);
    sharedFriendships(prisma.friendRequest.findMany, RECIPIENT_ID, ACTOR_ID)([{ senderId: RECIPIENT_ID, receiverId: FRIEND_ID }]);
    await service.createStoryCommentNotificationsBatch({
      postId: POST_ID, commentId: COMMENT_ID, storyAuthorId: RECIPIENT_ID, commenterId: ACTOR_ID,
      commentExcerpt: undefined, commentSticker: FIRE, visibility: 'PUBLIC',
    });
    expect(payloadOfType(io, 'story_new_comment').content).toBe('Sticker');
    expect(payloadOfType(io, 'story_thread_reply').content).toBe('Sticker');
    expect(payloadOfType(io, 'friend_story_comment').content).toBe('Sticker');
  });

  it('mention : un commentaire « sticker + @texte » se dit texte · Sticker', async () => {
    const { io, service } = setup();
    await service.createCommentMentionNotificationsBatch({
      commentId: COMMENT_ID, postId: POST_ID, commenterId: ACTOR_ID, mentionedUserIds: [MENTIONED_ID],
      commentExcerpt: '@alice regarde', commentSticker: FIRE, postAuthorId: RECIPIENT_ID,
      visibility: 'PUBLIC', visibilityUserIds: [], communityId: null, directlyAddressedUserIds: [MENTIONED_ID],
    });
    expect(payloadOfType(io, 'user_mentioned').content).toBe('Petit message texte · Sticker');
  });
  it('comment_like : aimer un commentaire « texte + sticker » dit texte · Sticker, comme sa réécriture après édition', async () => {
    const { prisma, io, service } = setup();
    prisma.post.findUnique = jest.fn().mockResolvedValue(null);
    await service.createCommentLikeNotification({
      actorId: ACTOR_ID, postId: POST_ID, commentId: COMMENT_ID, commentAuthorId: RECIPIENT_ID, emoji: '❤️',
      commentPreview: 'Trop drôle !', commentSticker: FIRE,
    });
    expect(payloadOfType(io, 'comment_like').content).toBe('Petit message texte · Sticker');
  });

  it('comment_reaction : réagir à un commentaire qui n’est qu’un sticker dit « Sticker » dans le corps', async () => {
    const { io, service } = setup();
    await service.createCommentReactionNotification({
      commentAuthorId: RECIPIENT_ID, reactorUserId: ACTOR_ID, commentId: COMMENT_ID, postId: POST_ID,
      reactionEmoji: '🔥', commentPreview: '', commentSticker: FIRE,
    });
    expect(payloadOfType(io, 'comment_reaction').content).toBe('Sticker');
  });
});

