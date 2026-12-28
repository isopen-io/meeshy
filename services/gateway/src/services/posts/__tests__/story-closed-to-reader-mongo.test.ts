/**
 * #26655 — une story que son auteur, ou la modération, referme à un lecteur quitte le plateau que ce lecteur garde.
 * Vrai MongoDB, vraies écritures (publication modifiée, retrait de modération, impression du rail), et les deux
 * adresses que les applications installées lisent : `meta.deletedIds` et `meta.deletedStoryIds`.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const cached = new Map<string, string>();
jest.mock('../../CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => cached.get(key) ?? null,
    set: async (key: string, value: string) => void cached.set(key, value),
  }),
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { registerFeedRoutes } from '../../../routes/posts/feed';
import { ingestSocialEvents, type SocialEvent, type SocialEventsDeps } from '../../../routes/social/events';
import { nextModerationState, nextVisibilityState, type PostModerationState } from '../../admin/publication-moderation';
import { PostService } from '../../PostService';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const [READER, AUTHOR, SOMEONE_ELSE] = ['aa', 'bb', 'cc'].map((prefix) => `${prefix}0000000000000000000001`);
const ANNOUNCED = { deletedIds: true, deletedStoryIds: true };
const SILENT = { deletedIds: false, deletedStoryIds: false };

describeWithMongod('une story refermée au lecteur, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let posts: PostService;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('story_closed'));
    posts = new PostService(prisma as never, {} as never);
    for (const id of [READER, AUTHOR, SOMEONE_ELSE]) {
      await prisma.user.create({ data: { id, username: `u${id}`, email: `${id}@example.test`, password: 'x', firstName: 'A', lastName: 'B' } });
    }
    app = Fastify({ logger: false });
    const asReader = async (request: FastifyRequest) => {
      Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, userId: READER, registeredUser: { id: READER, role: 'USER' } } });
    };
    registerFeedRoutes(app, prisma as never, asReader, asReader);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Publiée il y a une heure, donc avant la borne des différences lues ici. */
  const publish = async (audience: { readonly visibility: 'PUBLIC' | 'PRIVATE' | 'ONLY'; readonly visibilityUserIds?: string[]; readonly authorId?: string }) => {
    const published = new Date(Date.now() - HOUR);
    const { id } = await prisma.post.create({
      data: { authorId: AUTHOR, type: 'STORY', content: 's', createdAt: published, updatedAt: published, expiresAt: new Date(Date.now() + 19 * HOUR), ...audience },
    });
    return id;
  };

  const receive = async (event: SocialEvent, reader = READER) => {
    const deps = { prisma, fastify: { prisma }, postService: posts } as unknown as SocialEventsDeps;
    expect((await ingestSocialEvents(deps, [event], { kind: 'user', userId: reader })).recorded).toBe(1);
  };
  const showOnRail = (postId: string, reader?: string) => receive({ type: 'impression', postId, source: 'story', surface: 'story_rail' } as SocialEvent, reader);
  const open = (postId: string) => receive({ type: 'view', postId });

  const edit = (postId: string, change: Parameters<PostService['updatePost']>[2], author = AUTHOR) => posts.updatePost(postId, author, change);
  const moderate = async (postId: string, rule: (current: PostModerationState) => PostModerationState | null) => {
    const current = await prisma.post.findUniqueOrThrow({
      where: { id: postId },
      select: { visibility: true, moderationHiddenAt: true, moderationHiddenById: true, moderationPriorVisibility: true },
    });
    const next = rule(current);
    await prisma.post.updateMany({ where: { id: postId }, data: next as NonNullable<typeof next> });
  };
  const gesture = (action: Parameters<typeof nextModerationState>[0]) => (current: PostModerationState) =>
    nextModerationState(action, current, { now: new Date(), actorId: SOMEONE_ELSE });

  type Served = { readonly data: readonly { readonly id: string }[]; readonly meta: Readonly<Record<string, unknown>> };
  const read = async (url: string): Promise<Served> => {
    const answer = await app.inject({ method: 'GET', url });
    expect(answer.statusCode).toBe(200);
    return answer.json() as Served;
  };
  const since = (at = Date.now() - HOUR / 2) => `updatedSince=${new Date(at).toISOString()}`;
  const whole = () => read('/social/posts?scope=stories&limit=50');
  const announced = async (postId: string, bound = since()) => {
    const [{ meta: current }, { meta: alias }] = [await read(`/social/posts?scope=stories&${bound}`), await read(`/posts/feed/stories?${bound}`)];
    return {
      deletedIds: (current.deletedIds as string[]).includes(postId),
      deletedStoryIds: (alias.deletedStoryIds as string[]).includes(postId),
    };
  };
  const servedIn = ({ data }: Served, postId: string) => data.some(({ id }) => id === postId);

  it('passée en privé par son auteur après avoir paru sur le rail : annoncée aux deux adresses', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await showOnRail(story);
    expect(servedIn(await whole(), story)).toBe(true);
    expect(await announced(story)).toEqual(SILENT);

    await edit(story, { visibility: 'PRIVATE' });

    expect(servedIn(await whole(), story)).toBe(false);
    expect(await announced(story)).toEqual(ANNOUNCED);
  });

  it('dont le lecteur sort de la liste choisie : annoncée, et rendue s’il y revient', async () => {
    const story = await publish({ visibility: 'ONLY', visibilityUserIds: [READER, SOMEONE_ELSE] });
    await open(story);
    await edit(story, { visibility: 'ONLY', visibilityUserIds: [SOMEONE_ELSE] });
    expect(await announced(story)).toEqual(ANNOUNCED);

    await edit(story, { visibility: 'ONLY', visibilityUserIds: [READER] });

    expect(await announced(story)).toEqual(SILENT);
    expect(servedIn(await read(`/social/posts?scope=stories&${since()}`), story)).toBe(true);
  });

  it.each([
    ['mise en privé', gesture('make-private')],
    ['mise hors ligne', gesture('take-offline')],
    ['réservée aux amis de l’auteur', (current: PostModerationState) => nextVisibilityState(current, 'FRIENDS')],
  ])('%s par la modération : annoncée, et rendue à la remise en ligne', async (_label, rule) => {
    const story = await publish({ visibility: 'PUBLIC' });
    await showOnRail(story);
    await moderate(story, rule);
    expect(await announced(story)).toEqual(ANNOUNCED);

    await moderate(story, gesture('restore'));

    expect(await announced(story)).toEqual(SILENT);
  });

  it('que le lecteur n’a jamais pu voir : jamais annoncée, même modifiée', async () => {
    const mine = await publish({ visibility: 'PRIVATE' });
    const theirs = await publish({ visibility: 'ONLY', visibilityUserIds: [SOMEONE_ELSE] });
    await showOnRail(theirs, SOMEONE_ELSE);
    await edit(mine, { content: 'retouchée' });
    await edit(theirs, { visibility: 'PRIVATE' });

    expect(await announced(mine)).toEqual(SILENT);
    expect(await announced(theirs)).toEqual(SILENT);
  });

  it('qu’il aurait pu voir sans qu’elle lui ait été montrée : tue, faute de preuve', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await edit(story, { visibility: 'PRIVATE' });

    expect(await announced(story)).toEqual(SILENT);
  });

  it('qui le nomme encore : gardée tant qu’elle lui reste ouverte, annoncée quand elle devient privée', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await prisma.postMention.create({ data: { postId: story, mentionedUserId: READER } });
    await showOnRail(story);
    await edit(story, { visibility: 'ONLY', visibilityUserIds: [SOMEONE_ELSE] });
    expect(await announced(story)).toEqual(SILENT);

    await edit(story, { visibility: 'PRIVATE' });

    expect(await announced(story)).toEqual(ANNOUNCED);
  });

  it('refermée puis supprimée : annoncée, et une seule fois', async () => {
    const [closed, open] = [await publish({ visibility: 'PUBLIC' }), await publish({ visibility: 'PUBLIC' })];
    for (const story of [closed, open]) await showOnRail(story);
    await edit(closed, { visibility: 'PRIVATE' });
    await edit(open, { content: 'retouchée' });
    for (const story of [closed, open]) await posts.deletePost(story, AUTHOR, { actorRole: 'USER' });

    const { meta } = await read(`/social/posts?scope=stories&${since()}`);

    expect((meta.deletedIds as string[]).filter((id) => id === closed || id === open).sort()).toEqual([closed, open].sort());
  });

  it('modifiée sans se refermer : rendue comme modifiée, jamais comme disparue', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await showOnRail(story);
    await edit(story, { content: 'retouchée' });

    expect(servedIn(await read(`/social/posts?scope=stories&${since()}`), story)).toBe(true);
    expect(await announced(story)).toEqual(SILENT);
  });

  it('la sienne, passée en privé : elle reste dans son plateau', async () => {
    const story = await publish({ visibility: 'PUBLIC', authorId: READER });
    await showOnRail(story);
    await edit(story, { visibility: 'PRIVATE' }, READER);

    expect(servedIn(await whole(), story)).toBe(true);
    expect(await announced(story)).toEqual(SILENT);
  });

  it('refermée pendant que le lecteur était connecté, et devancée par une story arrivée depuis : annoncée quand même', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await showOnRail(story);
    await edit(story, { visibility: 'PRIVATE' });
    const pushed = await prisma.post.create({
      data: { authorId: SOMEONE_ELSE, type: 'STORY', content: 's', visibility: 'PUBLIC', expiresAt: new Date(Date.now() + 19 * HOUR) },
    });

    // La borne d'un client est la date de la dernière story qu'il tient, poussée par la socket comprise.
    expect(await announced(story, since(pushed.updatedAt.getTime()))).toEqual(ANNOUNCED);
  });

  it('une lecture entière n’annonce rien : elle remplace le plateau', async () => {
    const story = await publish({ visibility: 'PUBLIC' });
    await showOnRail(story);
    await edit(story, { visibility: 'PRIVATE' });

    expect((await whole()).meta).toMatchObject({ deletedIds: [], deletedIdsTruncated: false });
  });
});
