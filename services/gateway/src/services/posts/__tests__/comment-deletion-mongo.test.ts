/**
 * Le décompte des commentaires quand le même retrait arrive plusieurs fois à la
 * fois — double appui, nouvel essai réseau, auteur et modérateur ensemble — sur
 * un MongoDB RÉEL : un double exécuté pas à pas n'élit jamais deux gagnants.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostCommentService } from '../../PostCommentService';
import { NOT_DELETED } from '../softDelete';

jest.setTimeout(120_000);

const AUTHOR = 'a'.repeat(24);
const MODERATOR = 'b'.repeat(24);
const POST_AUTHOR = 'c'.repeat(24);
const ROUNDS = 5;
const TOGETHER = 6;

const each = <T>(count: number, run: (n: number) => T): T[] => Array.from({ length: count }, (_, n) => run(n));

describeWithMongod('le nombre de commentaires sous des retraits simultanés, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('comment_deletion'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const engagement = { recordActivity: jest.fn(async () => undefined), reclaimSource: jest.fn(async () => undefined) } as never;
  const service = () => new PostCommentService(prisma, undefined, engagement);

  /** Un post, un commentaire voisin, un parent, sa réponse, et la réponse de la réponse. */
  const newThread = async () => {
    const { id: postId } = await prisma.post.create({ data: { authorId: POST_AUTHOR, content: 'x', type: 'POST', commentCount: 4 }, select: { id: true } });
    const add = async (parentId: string | null, replyCount: number) =>
      (await prisma.postComment.create({ data: { postId, authorId: AUTHOR, content: 'x', parentId, replyCount }, select: { id: true } })).id;
    await add(null, 0);
    const parent = await add(null, 1);
    const reply = await add(parent, 1);
    const nested = await add(reply, 0);
    return { postId, parent, reply, nested };
  };

  const countOf = async (postId: string) => {
    const { commentCount } = await prisma.post.findUniqueOrThrow({ where: { id: postId }, select: { commentCount: true } });
    return { commentCount, visible: await prisma.postComment.count({ where: { postId, deletedAt: NOT_DELETED } }) };
  };

  it('le même commentaire retiré plusieurs fois à la fois ne se décompte qu’une fois', async () => {
    for (const _ of each(ROUNDS, () => null)) {
      const { postId, parent } = await newThread();

      await Promise.all(each(TOGETHER, () => service().deleteComment(parent, AUTHOR)));

      await expect(countOf(postId)).resolves.toEqual({ commentCount: 1, visible: 1 });
    }
  });

  it('un seul retrait annonce le fil et le parent à décompter ; les autres ne redemandent rien', async () => {
    const { parent, reply, nested } = await newThread();

    const answers = await Promise.all(each(TOGETHER, () => service().deleteComment(reply, AUTHOR)));

    expect(answers.filter((answer) => answer?.parentId === parent)).toEqual([
      expect.objectContaining({ deletedCommentIds: [reply, nested] }),
    ]);
    await expect(prisma.postComment.findUniqueOrThrow({ where: { id: parent }, select: { replyCount: true } })).resolves.toEqual({ replyCount: 0 });
  });

  it('un commentaire et sa réponse retirés ensemble se décomptent chacun une fois', async () => {
    for (const _ of each(ROUNDS, () => null)) {
      const { postId, parent, reply, nested } = await newThread();

      await Promise.all([parent, reply, nested, parent, reply, nested].map((id) => service().deleteComment(id, AUTHOR)));

      await expect(countOf(postId)).resolves.toEqual({ commentCount: 1, visible: 1 });
    }
  });

  it('l’auteur et des modérateurs ensemble : un seul retrait est compté, et un seul est rendu comme tel', async () => {
    for (const _ of each(ROUNDS, () => null)) {
      const { postId, parent } = await newThread();

      const answers = await Promise.all([
        service().deleteComment(parent, AUTHOR),
        ...each(TOGETHER, () => service().deleteComment(parent, MODERATOR, undefined, { byModeration: true })),
      ]);

      await expect(countOf(postId)).resolves.toEqual({ commentCount: 1, visible: 1 });
      expect(answers.filter((answer) => answer !== null && answer.parentId === null)).toHaveLength(1);
      expect(answers.slice(1).filter((answer) => answer !== null && answer.parentId === undefined)).toEqual([]);
    }
  });

  it('une coupure au milieu du retrait ne laisse aucune réponse vivante sous un commentaire retiré, et le nouvel essai aboutit', async () => {
    const { postId, parent } = await newThread();
    const outage = { writes: 0 };
    const cutAtSecondWrite = prisma.$extends({ query: { postComment: { updateMany: ({ args, query }) => {
      outage.writes += 1;
      if (outage.writes === 2) throw new Error('coupure');
      return query(args);
    } } } }) as unknown as PrismaClient;

    const first = await new PostCommentService(cutAtSecondWrite, undefined, engagement).deleteComment(parent, AUTHOR).catch(() => null);
    const answer = first ?? (await service().deleteComment(parent, AUTHOR));

    expect(answer).toMatchObject({ success: true, parentId: null });
    await expect(countOf(postId)).resolves.toEqual({ commentCount: 1, visible: 1 });
  });
});
