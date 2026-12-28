/**
 * #26558 — des vues envoyées EN MÊME TEMPS par le même lecteur. Vrai MongoDB, vraie ingestion, et une base où l'index
 * unique des lignes de vue n'existe pas : c'est l'état des bases où les index déclarés n'ont pas été posés.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { ingestSocialEvents, type SocialEvent, type SocialEventsActor, type SocialEventsDeps } from '../../../routes/social/events';
import { creditPostView } from '../../posts/postViewCredit';
import { creditAnonymousViews } from '../../posts/anonymousReach';
import { PostService } from '../../PostService';

const READERS = 15;
const AUTHOR = 'bb0000000000000000000002';
const accountId = (n: number) => `cc${n.toString(16).padStart(22, '0')}`;
const readerKey = (n: number) => n.toString(16).padStart(64, 'f');
const everyReader = Array.from({ length: READERS }, (_, n) => n);

describeWithMongod('des vues envoyées en même temps, sans index unique', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let deps: SocialEventsDeps;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('views_sent_together'));
    deps = { prisma, fastify: { prisma }, postService: new PostService(prisma as never, {} as never) } as unknown as SocialEventsDeps;
    await prisma.user.createMany({ data: [AUTHOR, ...everyReader.map(accountId)].map((id) => ({
      id, username: `u${id}`, email: `${id}@example.test`, password: 'x', firstName: 'A', lastName: 'B',
    })) });
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const publish = async () =>
    (await prisma.post.create({ data: { authorId: AUTHOR, type: 'POST', visibility: 'PUBLIC', content: 'p' } })).id;

  const reachOf = async (postId: string) => ({
    ...(await prisma.post.findUniqueOrThrow({ where: { id: postId }, select: { viewCount: true, uniqueViewCount: true } })),
    rows: (await prisma.postView.count({ where: { postId } })) + (await prisma.anonymousPostOpen.count({ where: { postId } })),
  });

  const open = (postId: string): SocialEvent => ({ type: 'view', postId });
  const exit = (postId: string): SocialEvent => ({ type: 'view', postId, durationMs: 900 });

  describe.each([
    ['un compte', (n: number): SocialEventsActor => ({ kind: 'user', userId: accountId(n) })],
    ['un lecteur sans compte', (n: number): SocialEventsActor => ({ kind: 'anonymous', readerKey: readerKey(n) })],
  ] as const)('%s', (_label, actorOf) => {
    const everyoneSends = (events: readonly SocialEvent[]) =>
      Promise.all(everyReader.map((n) => Promise.all(events.map((event) => ingestSocialEvents(deps, [event], actorOf(n))))));

    it('ouvre et ferme : une vue, une personne', async () => {
      const postId = await publish();
      await everyoneSends([open(postId), exit(postId)]);

      expect(await reachOf(postId)).toEqual({ viewCount: READERS, uniqueViewCount: READERS, rows: READERS });
    }, 60_000);

    it('ouvre deux fois : deux vues, une personne', async () => {
      const postId = await publish();
      await everyoneSends([open(postId), open(postId)]);

      expect(await reachOf(postId)).toEqual({ viewCount: 2 * READERS, uniqueViewCount: READERS, rows: READERS });
    }, 60_000);
  });

  it('deux passerelles créditent la même première vue : une seule ligne, une seule personne', async () => {
    const [seen, read] = [await publish(), await publish()];
    await Promise.all([1, 2, 3].flatMap(() => [
      creditPostView(prisma as never, { postId: seen, userId: accountId(0) }),
      creditAnonymousViews(prisma, { readerKey: readerKey(0), views: [{ postId: read }], servable: new Map([[read, null]]) }),
    ]));

    expect(await reachOf(seen)).toEqual({ viewCount: 3, uniqueViewCount: 1, rows: 1 });
    expect(await reachOf(read)).toEqual({ viewCount: 3, uniqueViewCount: 1, rows: 1 });
  }, 60_000);
});
