/**
 * Les premières réponses d'une page de commentaires, sur un MongoDB réel : lesquelles sont servies, et combien
 * quittent la base pour cela (#26655).
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostCommentService } from '../../PostCommentService';
import { readReplyPreviews } from '../commentReplyPreviews';

jest.setTimeout(120_000);

const id = (n: number): string => n.toString(16).padStart(24, '0');
const NOW = Date.now();
const at = (minute: number) => ({ $date: new Date(NOW - 86_400_000 + minute * 60_000).toISOString() });
const [READER, AUTHOR, BLOCKED, POST] = [id(1), id(2), id(3), id(10)];
const [TALKED, BRIEF, ALL_REMOVED] = [id(101), id(102), id(103)];
const REPLIES = 200;

type Extra = { readonly parent?: string; readonly author?: string; readonly replies?: number; readonly deleted?: true };
const comment = (n: number, minute: number, { parent, author = AUTHOR, replies = 0, deleted }: Extra = {}) => ({
  _id: { $oid: id(n) }, postId: { $oid: POST }, authorId: { $oid: author }, content: `commentaire ${n}`, createdAt: at(minute), updatedAt: at(minute), replyCount: replies,
  ...(parent ? { parentId: { $oid: parent } } : {}),
  ...(deleted ? { deletedAt: at(0) } : {}),
});

/** Les premières de TALKED : une retirée, une d'un compte bloqué, puis deux de la même minute, que l'identifiant départage. */
const THREAD = [
  comment(101, 1, { replies: REPLIES + 4 }), comment(102, 2, { replies: 1 }), comment(103, 3, { replies: 1 }), comment(104, 4),
  comment(201, 5, { parent: TALKED, deleted: true }), comment(202, 6, { parent: TALKED, author: BLOCKED }),
  comment(204, 7, { parent: TALKED }), comment(203, 7, { parent: TALKED }),
  ...Array.from({ length: REPLIES }, (_, n) => comment(1_000 + n, 8 + ((n * 79) % REPLIES), { parent: TALKED })),
  comment(301, 5, { parent: BRIEF }), comment(302, 5, { parent: ALL_REMOVED, deleted: true }),
];

describeWithMongod('les premières réponses d’une page de commentaires, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('reply_previews'));
    for (const [n, who] of [READER, AUTHOR, BLOCKED].entries()) {
      await prisma.user.create({ data: { id: who, username: `u${n}`, email: `u${n}@example.org`, password: 'x', firstName: 'A', lastName: 'B', ...(who === READER ? { blockedUserIds: [BLOCKED] } : {}) } });
    }
    await prisma.$runCommandRaw({ insert: 'Post', documents: [{ _id: { $oid: POST }, authorId: { $oid: AUTHOR }, type: 'POST', visibility: 'PUBLIC', createdAt: at(0), updatedAt: at(0) }] });
    await prisma.$runCommandRaw({ insert: 'PostComment', documents: THREAD });
    await prisma.$runCommandRaw({ createIndexes: 'PostComment', indexes: [{ key: { parentId: 1 }, name: 'parentId' }] });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const read = async (perRoot: number) => {
    const service = new PostCommentService(prisma);
    const { items } = await service.getComments(POST, undefined, 20, READER);
    return { service, previews: await readReplyPreviews(prisma, items, { perRoot, readerId: READER }) };
  };

  it('chaque aperçu est la première page des réponses de sa racine, et la suite part de son curseur', async () => {
    const { service, previews } = await read(3);
    const alone = await service.getReplies(TALKED, undefined, 3, READER);
    const talked = previews.get(TALKED);

    expect(talked).toEqual(alone);
    expect(talked?.items.slice(0, 2).map((reply) => reply.id)).toEqual([id(203), id(204)]);
    const next = await service.getReplies(TALKED, talked?.nextCursor ?? undefined, 1, READER);
    expect(next.items.map((reply) => reply.id)).not.toContain(talked?.items.at(-1)?.id);
    expect([...previews.keys()].sort()).toEqual([TALKED, BRIEF, ALL_REMOVED]);
    expect(previews.get(BRIEF)).toMatchObject({ items: [{ id: id(301) }], hasMore: false, nextCursor: null });
    expect(previews.get(ALL_REMOVED)).toEqual({ items: [], hasMore: false, nextCursor: null });
  });

  it('la base choisit : les réponses non servies ne la quittent pas', async () => {
    await prisma.$runCommandRaw({ profile: 2 });
    const { previews } = await read(2);
    await prisma.$runCommandRaw({ profile: 0 });
    const profiled = await prisma.$runCommandRaw({ find: 'system.profile', filter: { ns: 'reply_previews.PostComment' }, batchSize: 1000 }) as unknown as { cursor: { firstBatch: { nreturned?: number }[] } };
    const returned = profiled.cursor.firstBatch.reduce((sum, operation) => sum + (operation.nreturned ?? 0), 0);

    expect([...previews.values()].flatMap(({ items }) => items)).toHaveLength(3);
    expect(returned).toBeLessThan(20);
  });
});
