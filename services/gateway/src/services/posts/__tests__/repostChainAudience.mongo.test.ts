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
import { withMentions } from '../postReferences';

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

  // Aller-retour : l'ŒUVRE revient à Bob, les choisis et les mots restent ceux d'Alice.
  const roundTrip = async (tag: string) => {
    const [alice, bob, carole] = await Promise.all(['alice', 'bob', 'carole'].map((name) => account(`${name}-${tag}`)));
    const mood = await service.createPost({ type: 'STATUS', visibility: 'PUBLIC', content: 'mon humeur', moodEmoji: '🙂' } as never, bob);
    const byAlice = await service.createPost({ type: 'STATUS', visibility: 'ONLY', visibilityUserIds: [bob, carole], repostOfId: mood.id, content: 'entre nous', moodEmoji: '🙂' } as never, alice);
    const sweep = async (extra: readonly string[] = []) => {
      const doomed = [mood.id, byAlice.id, ...extra];
      await detachReposts(prisma as never, doomed);
      await prisma.post.deleteMany({ where: { id: { in: doomed } } });
    };
    return { alice, bob, carole, byAlice, sweep };
  };

  it.each([
    ['le composeur', (sourceId: string, by: string) => service.createPost({ type: 'POST', visibility: 'ONLY', repostOfId: sourceId, content: 'je garde' } as never, by)],
    ['le geste', (sourceId: string, by: string) => service.repostPost(sourceId, by, { targetType: 'POST' })],
  ])('Bob, Alice, puis Bob par %s : après le balayage, ni la liste ni l’audience d’Alice ne passent à Bob', async (door, republish) => {
    const { alice, bob, byAlice, sweep } = await roundTrip(door === 'le geste' ? 'g' : 'c');
    const copy = (await republish(byAlice.id, bob)) as { id: string };
    await sweep();

    const kept = await row(copy.id);
    expect(kept).toMatchObject({ repostOfId: null, originalRepostOfId: null, snapshotAuthorId: bob, audienceAuthorId: alice });
    expect(withAudienceListFor(kept, bob)).not.toHaveProperty('visibilityUserIds');
    const onWire = withMentions(await service.getPostById(copy.id, bob) as never);
    expect(onWire).not.toHaveProperty('visibilityUserIds');
    expect(onWire).not.toHaveProperty('audienceAuthorId');
    await expect(service.updatePost(copy.id, bob, { visibility: 'PUBLIC' })).rejects.toMatchObject(REFUSED);
    expect((await row(copy.id)).visibility).toBe('ONLY');
  }, 60_000);

  it('et un relais de plus par Bob lui-même garde Alice comme autrice de l’audience', async () => {
    const { alice, bob, carole, byAlice, sweep } = await roundTrip('relais');
    const first = await service.createPost({ type: 'STATUS', visibility: 'ONLY', repostOfId: byAlice.id, content: 'un', moodEmoji: '🙂' } as never, bob);
    const second = await service.createPost({ type: 'POST', visibility: 'ONLY', repostOfId: first.id, content: 'deux' } as never, bob);
    await sweep([first.id]);

    expect(await row(second.id)).toMatchObject({ repostOfId: null, audienceAuthorId: alice });
    await expect(service.updatePost(second.id, bob, { visibilityUserIds: [carole] })).rejects.toMatchObject(REFUSED);
  }, 60_000);

  it('la copie permanente de SA propre story reste à soi : liste lue, audience libre', async () => {
    const [owner, x] = await Promise.all(['proprio', 'xena'].map(account));
    const story = await prisma.post.create({ data: { authorId: owner, type: 'STORY', visibility: 'ONLY', visibilityUserIds: [x], content: 'moi', expiresAt: new Date(Date.now() + 3_600_000) } });
    const copy = await service.createPost({ type: 'POST', visibility: 'ONLY', repostOfId: story.id, content: 'je garde' } as never, owner);
    await detachReposts(prisma as never, [story.id]);

    expect(withAudienceListFor(await row(copy.id), owner).visibilityUserIds).toEqual([x]);
    await service.updatePost(copy.id, owner, { visibility: 'PUBLIC' });
    expect((await row(copy.id)).visibility).toBe('PUBLIC');
  }, 60_000);

  it('une copie d’avant ce champ, détachée, se lit « choisie par un autre » ; une publication originale, jamais', async () => {
    const owner = await account('ancienne');
    const old = await prisma.post.create({ data: { authorId: owner, type: 'POST', visibility: 'ONLY', visibilityUserIds: [owner], content: 'copie', snapshotAuthorId: owner } });
    const original = await prisma.post.create({ data: { authorId: owner, type: 'POST', visibility: 'ONLY', visibilityUserIds: [owner], content: 'à moi' } });

    expect(withAudienceListFor(await row(old.id), owner)).not.toHaveProperty('visibilityUserIds');
    await expect(service.updatePost(old.id, owner, { visibility: 'PUBLIC' })).rejects.toMatchObject(REFUSED);
    expect(withAudienceListFor(await row(original.id), owner).visibilityUserIds).toEqual([owner]);
    await service.updatePost(original.id, owner, { visibility: 'PUBLIC' });
  }, 60_000);

  it('Alice resserre la republication de SON original', async () => {
    const [author, x, y] = await Promise.all(['autrice', 'xavier', 'yann'].map(account));
    const original = await prisma.post.create({ data: { authorId: author, type: 'POST', visibility: 'ONLY', visibilityUserIds: [x, y], content: 'à vous' } });
    const copy = await service.createPost({ type: 'POST', visibility: 'ONLY', repostOfId: original.id, content: 'encore' } as never, author);

    await service.updatePost(copy.id, author, { visibility: 'ONLY', visibilityUserIds: [x] });

    expect((await row(copy.id)).visibilityUserIds).toEqual([x]);
  }, 60_000);
});
