/**
 * #26475 — partager, modifier ou republier une publication PENDANT qu'on la regarde, sur un MongoDB RÉEL.
 *
 * Chaque vue incrémente un compteur du document que ces gestes écrivent : la base annulait leur transaction (P2034), et
 * la personne lisait « erreur 500 ». Un double n'annule jamais rien : seul le vrai moteur juge.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { PostService } from '../PostService';

const ROUNDS = 6;
const VIEWERS = 5;

describeWithMongod('les écritures d’une publication regardée', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let service: PostService;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('posts_under_views'));
    service = new PostService(prisma as never);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const account = (username: string) =>
    prisma.user.create({ data: { username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A' } });

  /** Le geste et des vues partent ensemble, plusieurs fois : ce que chaque essai a rendu. */
  const underViews = async (postId: string, gesture: () => Promise<unknown>): Promise<readonly string[]> => {
    const outcomes: string[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      const views = Array.from({ length: VIEWERS }, () =>
        prisma.post.updateMany({ where: { id: postId }, data: { viewCount: { increment: 1 } } }));
      const [gestureOutcome] = await Promise.allSettled([gesture(), ...views]);
      outcomes.push(gestureOutcome.status === 'fulfilled' ? 'fait' : String((gestureOutcome.reason as { code?: string }).code));
    }
    return outcomes;
  };

  const ALL_DONE = Array.from({ length: ROUNDS }, () => 'fait');

  it('partager aboutit toujours, et chaque nouveau partageur compte une fois', async () => {
    const author = await account('autrice');
    const post = await prisma.post.create({ data: { authorId: author.id, type: 'POST', content: 'Bonjour' } });
    const sharers = await Promise.all(Array.from({ length: ROUNDS }, (_, i) => account(`partageur${i}`)));
    const waiting = [...sharers];

    expect(await underViews(post.id, () => service.shareWithTrackingLink(post.id, waiting.shift()!.id, { baseUrl: 'https://meeshy.me' }))).toEqual(ALL_DONE);

    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).shareCount).toBe(ROUNDS);
    expect(await prisma.trackingLink.count({ where: { targetId: post.id } })).toBe(ROUNDS);
  }, 60_000);

  it('modifier et republier aboutissent toujours', async () => {
    const author = await account('conteuse');
    const post = await prisma.post.create({ data: { authorId: author.id, type: 'POST', content: 'Avant' } });
    const story = await prisma.post.create({ data: { authorId: author.id, type: 'STORY', content: 'Hier', expiresAt: new Date(Date.now() + 3_600_000) } });

    expect(await underViews(post.id, () => service.updatePost(post.id, author.id, { content: 'Après' } as never))).toEqual(ALL_DONE);
    expect(await underViews(story.id, () => service.republishStory(story.id, author.id))).toEqual(ALL_DONE);

    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).content).toBe('Après');
  }, 60_000);

  it('les langues d’une audience sont celles des membres présents aux conversations de l’auteur, et d’aucune autre', async () => {
    const [author, spaniard, stranger, former] =
      [await account('auteur'), await account('espagnole'), await account('etrangere'), await account('partie')];
    await prisma.user.update({ where: { id: former.id }, data: { systemLanguage: 'it' } });
    await prisma.user.update({ where: { id: spaniard.id }, data: { systemLanguage: 'es' } });
    await prisma.user.update({ where: { id: stranger.id }, data: { systemLanguage: 'de' } });
    const seat = (conversationId: string, userId: string, isActive = true) =>
      prisma.participant.create({ data: { conversationId, userId, type: 'user', displayName: userId, permissions: {}, isActive } });
    const [ours, theirs, left] = await Promise.all(
      ['ours', 'theirs', 'left'].map((identifier) => prisma.conversation.create({ data: { identifier, type: 'group' } })));
    await Promise.all([
      seat(ours.id, author.id), seat(ours.id, spaniard.id), seat(ours.id, former.id, false),
      seat(theirs.id, stranger.id), seat(left.id, author.id, false), seat(left.id, stranger.id),
    ]);
    const languagesFor = (service as unknown as { resolveAudienceTargetLanguages: (id: string) => Promise<string[]> });

    expect(await languagesFor.resolveAudienceTargetLanguages(author.id)).toEqual(['es']);
    expect(await languagesFor.resolveAudienceTargetLanguages(stranger.id)).toEqual([]);
  });
});
