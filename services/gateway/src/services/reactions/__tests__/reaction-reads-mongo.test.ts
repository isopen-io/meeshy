/**
 * Ce que les lectures de réactions SERVENT, sur un MongoDB réel : totaux par
 * emoji, ordre d'apparition, réactions du lecteur. La forme est un contrat ; la
 * façon de la calculer, non.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, returnedBy, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AttachmentReactionService } from '../../AttachmentReactionService';
import { CommentReactionService } from '../../CommentReactionService';
import { PostReactionService } from '../../PostReactionService';
import { ReactionService } from '../../ReactionService';

jest.setTimeout(120_000);

const HOST = 'a'.repeat(24);
const OTHER_HOST = 'b'.repeat(24);
const READER = 'c'.repeat(24);
const reactor = (n: number): string => n.toString(16).padStart(24, '0');
const minute = (n: number): Date => new Date(Date.UTC(2026, 11, 25, 9, n));

/** Écrites dans le désordre : l'ordre servi vient de `createdAt`, pas de l'insertion. */
const REACTIONS = [
  { who: reactor(3), emoji: '🔥', createdAt: minute(5) },
  { who: reactor(1), emoji: '👍', createdAt: minute(1) },
  { who: READER, emoji: '❤️', createdAt: minute(4) },
  { who: reactor(2), emoji: '❤️', createdAt: minute(2) },
  { who: READER, emoji: '👍', createdAt: minute(6) },
  { who: reactor(1), emoji: '❤️', createdAt: minute(3) },
];

describeWithMongod('ce que les lectures de réactions servent, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('reaction_reads'));
    for (const { who, emoji, createdAt } of REACTIONS) {
      await prisma.postReaction.create({ data: { postId: HOST, userId: who, emoji, createdAt } });
      await prisma.commentReaction.create({ data: { commentId: HOST, userId: who, emoji, createdAt } });
      await prisma.reaction.create({ data: { messageId: HOST, participantId: who, emoji, createdAt } });
      await prisma.attachmentReaction.create({ data: { attachmentId: HOST, messageId: HOST, participantId: who, emoji, createdAt } });
    }
    await prisma.postReaction.create({ data: { postId: OTHER_HOST, userId: READER, emoji: '👍' } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('un post : totaux par emoji dans l’ordre d’apparition, réactions du lecteur dans l’ordre posé', async () => {
    const service = new PostReactionService(prisma);

    await expect(service.getPostReactions({ postId: HOST, currentUserId: READER })).resolves.toEqual({
      postId: HOST,
      reactions: [{ emoji: '👍', count: 2 }, { emoji: '❤️', count: 3 }, { emoji: '🔥', count: 1 }],
      totalCount: 6,
      userReactions: ['❤️', '👍'],
    });
  });

  it('un post lu sans identité, ou sans réaction : aucune réaction du lecteur, des totaux justes', async () => {
    const service = new PostReactionService(prisma);

    await expect(service.getPostReactions({ postId: HOST })).resolves.toMatchObject({ totalCount: 6, userReactions: [] });
    await expect(service.getPostReactions({ postId: 'd'.repeat(24), currentUserId: READER })).resolves.toEqual({
      postId: 'd'.repeat(24), reactions: [], totalCount: 0, userReactions: [],
    });
  });

  it('la charge diffusée d’un post porte le total de CET emoji sur CE post', async () => {
    const service = new PostReactionService(prisma);

    await expect(service.getEmojiAggregation(HOST, '❤️')).resolves.toEqual({ emoji: '❤️', count: 3 });
    await expect(service.getEmojiAggregation(HOST, '🎉')).resolves.toEqual({ emoji: '🎉', count: 0 });
  });

  it('un commentaire : les réacteurs de chaque emoji, dans l’ordre posé, et la part du lecteur', async () => {
    const service = new CommentReactionService(prisma);

    await expect(service.getCommentReactions({ commentId: HOST, currentUserId: READER })).resolves.toEqual({
      commentId: HOST,
      postId: '',
      reactions: [
        { emoji: '👍', count: 2, userIds: [reactor(1), READER], hasCurrentUser: true },
        { emoji: '❤️', count: 3, userIds: [reactor(2), reactor(1), READER], hasCurrentUser: true },
        { emoji: '🔥', count: 1, userIds: [reactor(3)], hasCurrentUser: false },
      ],
      totalCount: 6,
      userReactions: ['❤️', '👍'],
    });
    const served = await service.getEmojiAggregation(HOST, '❤️', reactor(9));
    expect({ ...served, userIds: [...served.userIds].sort() }).toEqual({
      emoji: '❤️', count: 3, userIds: [reactor(1), reactor(2), READER], hasCurrentUser: false,
    });
  });

  it('la charge diffusée d’un commentaire : la base rend la liste des réacteurs en un document, quel que soit leur nombre', async () => {
    const service = new CommentReactionService(prisma);
    const [popular, crowd] = ['e'.repeat(24), Array.from({ length: 300 }, (_, n) => reactor(100 + n))];
    await prisma.commentReaction.createMany({ data: crowd.map((userId) => ({ commentId: popular, userId, emoji: '❤️' })) });
    await prisma.commentReaction.create({ data: { commentId: popular, userId: READER, emoji: '👍' } });

    let served: Awaited<ReturnType<typeof service.getEmojiAggregation>> | undefined;
    const returned = await returnedBy(prisma, async () => { served = await service.getEmojiAggregation(popular, '❤️', crowd[7]); });

    expect({ ...served, userIds: [...(served?.userIds ?? [])].sort() }).toEqual({ emoji: '❤️', count: 300, userIds: crowd, hasCurrentUser: true });
    expect(returned.CommentReaction).toBe(1);
    await expect(service.getEmojiAggregation(popular, '🎉', READER)).resolves.toEqual({ emoji: '🎉', count: 0, userIds: [], hasCurrentUser: false });
  });

  it('un message : les réacteurs de chaque emoji et l’heure de chaque réaction', async () => {
    const service = new ReactionService(prisma);

    const served = await service.getMessageReactions({ messageId: HOST, currentParticipantId: READER });

    expect(served).toMatchObject({ messageId: HOST, totalCount: 6, userReactions: ['❤️', '👍'] });
    expect(served.reactions.map(({ emoji, count, participantIds, hasCurrentUser }) => ({ emoji, count, participantIds, hasCurrentUser }))).toEqual([
      { emoji: '👍', count: 2, participantIds: [reactor(1), READER], hasCurrentUser: true },
      { emoji: '❤️', count: 3, participantIds: [reactor(2), reactor(1), READER], hasCurrentUser: true },
      { emoji: '🔥', count: 1, participantIds: [reactor(3)], hasCurrentUser: false },
    ]);
    expect(served.reactions[1]?.users).toEqual([2, 3, 4].map((at, n) => ({
      participantId: [reactor(2), reactor(1), READER][n], userId: null, username: 'Anonymous', avatar: null, createdAt: minute(at).toISOString(),
    })));
  });

  it('une pièce jointe : le compte de chaque emoji', async () => {
    const service = new AttachmentReactionService(prisma);

    await expect(service.getReactionSummary(HOST)).resolves.toEqual({ '👍': 2, '❤️': 3, '🔥': 1 });
    await expect(service.getReactionSummary(OTHER_HOST)).resolves.toEqual({});
  });
});
