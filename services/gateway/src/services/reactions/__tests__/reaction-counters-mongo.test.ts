/**
 * Les compteurs de réactions sur un MongoDB RÉEL : ce qui les fausse est un
 * croisement d'écritures, qu'un double exécuté pas à pas ne produit jamais.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CommentReactionService } from '../../CommentReactionService';
import { PostCommentService } from '../../PostCommentService';
import { PostReactionService } from '../../PostReactionService';
import { ReactionService } from '../../ReactionService';

jest.setTimeout(120_000);

const TOGETHER = 25;
const each = <T>(count: number, run: (n: number) => T): T[] => Array.from({ length: count }, (_, n) => run(n));
const objectId = (): string => each(24, () => Math.floor(Math.random() * 16).toString(16)).join('');

const engagement = { recordActivity: jest.fn(async () => undefined), reclaimSource: jest.fn(async () => undefined) } as never;
const gestures = { admit: jest.fn(async () => ({ kind: 'uncounted' })), release: jest.fn(async () => undefined) } as never;

const UNIQUE_KEYS = [
  ['PostReaction', ['postId', 'userId', 'emoji']],
  ['CommentReaction', ['commentId', 'userId', 'emoji']],
  ['Reaction', ['messageId', 'participantId', 'emoji']],
] as const;

type Row = { readonly emoji: string };
const breakdownOf = (rows: readonly Row[]): Record<string, number> =>
  rows.reduce<Record<string, number>>((all, { emoji }) => ({ ...all, [emoji]: (all[emoji] ?? 0) + 1 }), {});

describeWithMongod('les compteurs de réactions, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('reactions'));
    for (const [collection, fields] of UNIQUE_KEYS) {
      const key = Object.fromEntries(fields.map((field) => [field, 1]));
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: 'unique', unique: true }] });
    }
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const newPost = async () =>
    (await prisma.post.create({ data: { authorId: objectId(), content: 'x', type: 'POST' }, select: { id: true } })).id;
  const newComment = async () =>
    (await prisma.postComment.create({ data: { postId: objectId(), authorId: objectId(), content: 'x' }, select: { id: true } })).id;
  const newMessage = async (members: number) => {
    const { id: conversationId } = await prisma.conversation.create({ data: { identifier: `c-${objectId()}`, type: 'group' }, select: { id: true } });
    const participants = await Promise.all(each(members, async (n) => (await prisma.participant.create({
      data: { conversationId, userId: objectId(), type: 'user', displayName: `m${n}`, permissions: {
        canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true,
      } },
      select: { id: true },
    })).id));
    const { id } = await prisma.message.create({
      data: { conversationId, senderId: participants[0]!, content: 'x', originalLanguage: 'fr' }, select: { id: true },
    });
    return { id, participants };
  };

  const postState = async (id: string) => {
    const rows = await prisma.postReaction.findMany({ where: { postId: id }, select: { emoji: true } });
    const host = await prisma.post.findUniqueOrThrow({ where: { id }, select: { reactionSummary: true, reactionCount: true, likeCount: true } });
    return { host, truth: { reactionSummary: breakdownOf(rows), reactionCount: rows.length, likeCount: rows.length } };
  };
  const commentState = async (id: string) => {
    const rows = await prisma.commentReaction.findMany({ where: { commentId: id }, select: { emoji: true } });
    const host = await prisma.postComment.findUniqueOrThrow({ where: { id }, select: { reactionSummary: true, reactionCount: true, likeCount: true } });
    return { host, truth: { reactionSummary: breakdownOf(rows), reactionCount: rows.length, likeCount: rows.length } };
  };
  const messageState = async (id: string) => {
    const rows = await prisma.reaction.findMany({ where: { messageId: id }, select: { emoji: true } });
    const host = await prisma.message.findUniqueOrThrow({ where: { id }, select: { reactionSummary: true, reactionCount: true } });
    return { host, truth: { reactionSummary: breakdownOf(rows), reactionCount: rows.length } };
  };

  const posts = () => new PostReactionService(prisma, engagement, gestures);
  const comments = () => new CommentReactionService(prisma, engagement);
  const commentsOverRest = () => new PostCommentService(prisma, undefined, engagement);
  const messages = () => new ReactionService(prisma, null);

  it('un post : 25 poses et 25 retraits ensemble, aucune erreur, compteurs exacts', async () => {
    const postId = await newPost();
    const leaving = each(TOGETHER, objectId);
    for (const userId of leaving) await posts().addReaction({ postId, userId, emoji: '🔥' });

    await Promise.all([
      ...leaving.map((userId) => posts().removeReaction({ postId, userId, emoji: '🔥' })),
      ...each(TOGETHER, (n) => posts().addReaction({ postId, userId: objectId(), emoji: n % 2 ? '❤️' : '👍' })),
    ]);

    const { host, truth } = await postState(postId);
    expect(truth.reactionSummary).toEqual({ '❤️': 12, '👍': 13 });
    expect(host).toEqual(truth);
  });

  it('un commentaire : les deux chemins ensemble (socket et REST), compteurs exacts', async () => {
    const commentId = await newComment();
    const leaving = each(TOGETHER, objectId);
    for (const userId of leaving) await comments().addReaction({ commentId, userId, emoji: '🔥' });

    await Promise.all([
      ...leaving.map((userId, n) => (n % 2
        ? comments().removeReaction({ commentId, userId, emoji: '🔥' })
        : commentsOverRest().unlikeComment(commentId, userId))),
      ...each(TOGETHER, (n) => (n % 2
        ? comments().addReaction({ commentId, userId: objectId(), emoji: '❤️' })
        : commentsOverRest().likeComment(commentId, objectId(), '👍'))),
    ]);

    const { host, truth } = await commentState(commentId);
    expect(truth.reactionSummary).toEqual({ '❤️': 12, '👍': 13 });
    expect(host).toEqual(truth);
  });

  it('un message : 25 poses et 25 retraits ensemble, aucune erreur, compteurs exacts', async () => {
    const { id: messageId, participants } = await newMessage(2 * TOGETHER);
    const leaving = participants.slice(0, TOGETHER);
    for (const participantId of leaving) await messages().addReaction({ messageId, participantId, emoji: '🔥' });

    await Promise.all([
      ...leaving.map((participantId) => messages().removeReaction({ messageId, participantId, emoji: '🔥' })),
      ...participants.slice(TOGETHER).map((participantId, n) => messages().addReaction({ messageId, participantId, emoji: n % 2 ? '❤️' : '👍' })),
    ]);

    const { host, truth } = await messageState(messageId);
    expect(truth.reactionSummary).toEqual({ '❤️': 12, '👍': 13 });
    expect(host).toEqual(truth);
  });

  it('la même réaction envoyée dix fois ensemble : une ligne, un compte, un seul geste annoncé', async () => {
    const postId = await newPost();
    const userId = objectId();
    const onPost = await Promise.all(each(10, () => posts().addReaction({ postId, userId, emoji: '❤️' })));
    expect(onPost.filter((reply) => reply?.unchanged === false)).toHaveLength(1);
    expect((await postState(postId)).host).toEqual({ reactionSummary: { '❤️': 1 }, reactionCount: 1, likeCount: 1 });

    const { id: messageId, participants: [participantId] } = await newMessage(1);
    const onMessage = await Promise.all(each(10, () => messages().addReaction({ messageId, participantId: participantId!, emoji: '❤️' })));
    expect(onMessage.filter((reply) => reply?.unchanged === false)).toHaveLength(1);
    expect((await messageState(messageId)).host).toEqual({ reactionSummary: { '❤️': 1 }, reactionCount: 1 });
  });

  it('un retrait qui rattrape la pose du même emoji ne laisse ni compte ni clé', async () => {
    const crossed = async () => {
      const postId = await newPost();
      const userId = objectId();
      const adding = posts().addReaction({ postId, userId, emoji: '❤️' });
      const remove = async (): Promise<void> => {
        if (!(await posts().removeReaction({ postId, userId, emoji: '❤️' }))) await remove();
      };
      await Promise.all([adding, remove()]);
      return (await postState(postId)).host;
    };

    const seen: Array<Awaited<ReturnType<typeof crossed>>> = [];
    for (let round = 0; round < 12; round += 1) seen.push(...(await Promise.all(each(10, crossed))));

    expect(new Set(seen.map((host) => JSON.stringify(host)))).toEqual(new Set(['{"reactionSummary":{},"reactionCount":0,"likeCount":0}']));
  });

  it('`Message.updatedAt` avance à la pose comme au retrait, après que la ligne existe', async () => {
    const { id: messageId, participants: [participantId] } = await newMessage(1);
    const updatedAt = async () => (await prisma.message.findUniqueOrThrow({ where: { id: messageId }, select: { updatedAt: true } })).updatedAt.getTime();
    const born = await updatedAt();

    const added = await messages().addReaction({ messageId, participantId: participantId!, emoji: '❤️' });
    const afterAdd = await updatedAt();
    expect(afterAdd).toBeGreaterThan(born);
    expect(afterAdd).toBeGreaterThanOrEqual(added!.reaction.createdAt.getTime());

    await messages().removeReaction({ messageId, participantId: participantId!, emoji: '❤️' });
    expect(await updatedAt()).toBeGreaterThan(afterAdd);
  });

  it('un nom à point se compte ; un nom que la base ne relirait pas est refusé avant toute écriture', async () => {
    const commentId = await newComment();
    await commentsOverRest().likeComment(commentId, objectId(), 'a.b');
    await expect(commentsOverRest().likeComment(commentId, objectId(), '$oid')).rejects.toThrow('Invalid emoji format');

    const { host, truth } = await commentState(commentId);
    expect(host).toEqual({ reactionSummary: { 'a.b': 1 }, reactionCount: 1, likeCount: 1 });
    expect(host).toEqual(truth);
  });
});
