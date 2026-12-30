/**
 * #7422 — la liste ONLY d'un tiers, à travers une CHAÎNE de republications, sur
 * un MongoDB RÉEL : les lignes portent les absences que la base leur donne (une
 * colonne jamais écrite n'est pas `null`), et le détachement est le vrai.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { PostService } from '../../PostService';
import { withAudienceListFor } from '../audienceList';
import { detachReposts } from '../detachReposts';

const REFUSED = { statusCode: 403, code: 'REPOST_AUDIENCE_WIDENING' };

describeWithMongod('la liste d’audience d’un autre, de republication en republication', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let service: PostService;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('repost_chain_audience'));
    service = new PostService(prisma as never);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const account = async (username: string) =>
    (await prisma.user.create({ data: { username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A' } })).id;
  const row = (id: string) => prisma.post.findUniqueOrThrow({ where: { id } });

  it('ni la création, ni l’édition, ni le détachement ne disent qui Alice a choisi', async () => {
    const [alice, bob, carole, david, zoe] = await Promise.all(['alice', 'bob', 'carole', 'david', 'zoe'].map(account));
    const chosen = [bob, carole, david];
    const story = await prisma.post.create({
      data: { authorId: alice, type: 'STORY', visibility: 'ONLY', visibilityUserIds: chosen, content: 'entre nous', expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const repost = (sourceId: string, named: readonly string[]) =>
      service.createPost({ type: 'STORY', visibility: 'ONLY', visibilityUserIds: [...named], repostOfId: sourceId, content: 'à voir' } as never, bob);

    const first = await repost(story.id, []);
    const chained = [await repost(first.id, [carole]), await repost(first.id, [zoe])];
    for (const copy of [first, ...chained]) {
      expect(await row(copy.id)).toMatchObject({ visibilityUserIds: chosen, snapshotAuthorId: alice, originalRepostOfId: story.id });
    }

    const edited = chained[0]!.id;
    for (const named of [carole, zoe]) {
      await expect(service.updatePost(edited, bob, { visibilityUserIds: [named] })).rejects.toMatchObject(REFUSED);
    }

    await detachReposts(prisma as never, [story.id, first.id]);
    const detached = await row(edited);
    expect(detached).toMatchObject({ repostOfId: null, originalRepostOfId: null });
    expect(withAudienceListFor(detached, bob)).not.toHaveProperty('visibilityUserIds');
    for (const named of [carole, zoe]) {
      await expect(service.updatePost(edited, bob, { visibilityUserIds: [named] })).rejects.toMatchObject(REFUSED);
    }
    await expect(service.updatePost(edited, bob, { visibility: 'PUBLIC' })).rejects.toMatchObject(REFUSED);
  }, 60_000);

  it('Alice resserre la republication de SON original', async () => {
    const [author, x, y] = await Promise.all(['autrice', 'xavier', 'yann'].map(account));
    const original = await prisma.post.create({ data: { authorId: author, type: 'POST', visibility: 'ONLY', visibilityUserIds: [x, y], content: 'à vous' } });
    const copy = await service.createPost({ type: 'POST', visibility: 'ONLY', repostOfId: original.id, content: 'encore' } as never, author);

    await service.updatePost(copy.id, author, { visibility: 'ONLY', visibilityUserIds: [x] });

    expect((await row(copy.id)).visibilityUserIds).toEqual([x]);
  }, 60_000);
});
