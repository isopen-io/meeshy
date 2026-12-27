/**
 * L'aperçu de trois commentaires d'une LISTE de publications, sur un MongoDB
 * réel : lesquels sont servis, et combien quittent la base pour cela (#26460).
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostFeedService } from '../../PostFeedService';
import { commentsPreviewInclude } from '../postIncludes';
import { readStoryHighlights } from '../storyHighlights';
import { chargerPostsParHashtag } from '../../../routes/posts/hashtag';
import { chargerPostsProches } from '../../../routes/posts/nearby';
import { searchPostsForViewer } from '../../search/globalPostSearch';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const NOW = Date.now();
const COMMENTS = 200;
const id = (n: number): string => n.toString(16).padStart(24, '0');
const at = (ms: number) => ({ $date: new Date(NOW - ms).toISOString() });
const [READER, AUTHOR, COMMUNITY] = [id(1), id(2), id(3)];
const [TALKED, QUIET, REEL, STORY, QUIET_REEL, QUIET_STORY] = [id(10), id(11), id(12), id(13), id(14), id(15)];
const [PLACED, QUIET_PLACED, HASHTAG] = [id(16), id(17), id(4)];
const PARIS = { lat: 48.85, lng: 2.35 };
const discoverable = { geoPoint: { type: 'Point', coordinates: [PARIS.lng, PARIS.lat] }, geoPrecision: 'NEIGHBORHOOD' };
const placed = { visibility: 'FRIENDS', communityId: null, metadata: { location: { latitude: PARIS.lat, longitude: PARIS.lng } } };

const post = (postId: string, type: string, extra: Record<string, unknown> = {}) => ({
  _id: { $oid: postId }, authorId: { $oid: AUTHOR }, communityId: { $oid: COMMUNITY }, type, visibility: 'PUBLIC', createdAt: at(HOUR), updatedAt: at(HOUR), ...extra,
});

type Comment = { readonly likes: number; readonly age: number; readonly parent?: string | null; readonly deleted?: true };
const comment = (postId: string, n: number, { likes, age, parent, deleted }: Comment) => ({
  _id: { $oid: id(Number.parseInt(postId, 16) * 100_000 + n) },
  postId: { $oid: postId },
  authorId: { $oid: AUTHOR },
  content: `commentaire ${n}`,
  createdAt: at(age),
  updatedAt: at(age),
  likeCount: likes,
  ...(parent === undefined ? {} : { parentId: parent === null ? null : { $oid: parent } }),
  ...(deleted ? { deletedAt: at(0) } : {}),
});

/** Un seul très aimé, puis des ex æquo mêlés à de moins aimés. Une réponse et un commentaire retiré, plus aimés, ne comptent pas. */
const commentsOf = (postId: string) => [
  comment(postId, 1, { likes: 7, age: 9 * HOUR, parent: null }),
  comment(postId, 2, { likes: 50, age: HOUR, parent: id(Number.parseInt(postId, 16) * 100_000 + 1) }),
  comment(postId, 3, { likes: 60, age: HOUR, deleted: true }),
  ...Array.from({ length: COMMENTS }, (_, n) => comment(postId, 100 + n, { likes: (n * 13) % 5, age: HOUR + ((n * 79) % COMMENTS) * 60_000 })),
];

type Listed = { readonly id: string; readonly comments?: readonly { readonly content: string; readonly likeCount: number; readonly postId: string; readonly author: { readonly username: string }; readonly media: readonly unknown[] }[] };

describeWithMongod('l’aperçu de commentaires des listes de publications, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('top_comments'));
    for (const [n, who] of [READER, AUTHOR].entries()) {
      await prisma.user.create({ data: { id: who, username: `u${n}`, email: `u${n}@example.org`, password: 'x', firstName: 'A', lastName: 'B' } });
    }
    await prisma.community.create({ data: { id: COMMUNITY, identifier: 'mshy_c', name: 'C', isPrivate: false, createdBy: AUTHOR } });
    await prisma.$runCommandRaw({ insert: 'Post', documents: [
      ...[TALKED, QUIET].map((postId) => post(postId, 'POST', { ...discoverable, content: 'le mot cherché', translations: { en: { text: 'the wanted word' } } })),
      ...[PLACED, QUIET_PLACED].map((postId) => post(postId, 'POST', placed)),
      ...[REEL, QUIET_REEL].map((postId) => post(postId, 'REEL')),
      ...[STORY, QUIET_STORY].map((postId) => post(postId, 'STORY', { expiresAt: at(-HOUR) })),
    ] });
    await prisma.$runCommandRaw({ insert: 'PostComment', documents: [TALKED, REEL, STORY, PLACED].flatMap(commentsOf) });
    await prisma.$runCommandRaw({ createIndexes: 'PostComment', indexes: [{ key: { postId: 1, createdAt: 1 }, name: 'postId_createdAt' }] });
    await prisma.$runCommandRaw({ createIndexes: 'Post', indexes: [{ key: { geoPoint: '2dsphere' }, name: 'geoPoint' }] });
    await prisma.hashtag.create({ data: { id: HASHTAG, tag: 'voyage' } });
    for (const postId of [TALKED, QUIET]) await prisma.postHashtag.create({ data: { postId, hashtagId: HASHTAG, display: 'Voyage' } });
    for (const postId of [TALKED, QUIET]) await prisma.postBookmark.create({ data: { postId, userId: READER } });
    await prisma.storyHighlight.create({ data: { ownerId: AUTHOR, title: 'Voyages', glyph: 'map-pin', storyIds: [STORY, QUIET_STORY] } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Les commentaires que la base a RENDUS pendant `act`, d'après son profileur. */
  const commentsReturned = async <T>(act: () => Promise<T>): Promise<{ readonly result: T; readonly returned: number }> => {
    await prisma.$runCommandRaw({ profile: 0 });
    await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
    await prisma.$runCommandRaw({ profile: 2 });
    const result = await act();
    await prisma.$runCommandRaw({ profile: 0 });
    const answer = await prisma.$runCommandRaw({ find: 'system.profile', filter: { ns: 'top_comments.PostComment' }, batchSize: 1000 }) as unknown as { cursor: { firstBatch: { nreturned?: number }[] } };
    return { result, returned: answer.cursor.firstBatch.reduce((sum, op) => sum + (op.nreturned ?? 0), 0) };
  };

  const service = () => new PostFeedService(prisma);
  const items = (page: { readonly items: readonly unknown[] }) => page.items as readonly Listed[];
  const data = (page: { readonly data: readonly unknown[] }) => page.data as readonly Listed[];
  const page = { cursor: 0, limit: 20 };
  const nearby = (viewerUserId: string) => chargerPostsProches(prisma, { ...PARIS, ...page, radiusKm: 5, viewerUserId }, {});
  const search = (query: string) => searchPostsForViewer(prisma, { viewerId: READER, query, types: ['POST'], limit: 20, reader: {} });

  it.each<[string, string, () => Promise<readonly Listed[]>]>([
    ['le fil', TALKED, async () => items(await service().getFeed(READER))],
    ['les réels', REEL, async () => items(await service().getReels(READER))],
    ['les publications d’un profil', TALKED, async () => items(await service().getUserPosts(AUTHOR, READER))],
    ['le fil d’une communauté', TALKED, async () => items(await service().getCommunityFeed(COMMUNITY, READER))],
    ['les favoris', TALKED, async () => items(await service().getBookmarks(READER))],
    ['les stories', STORY, async () => items(await service().getStories(READER))],
    ['les stories à la une', STORY, async () => (await readStoryHighlights(prisma, { ownerId: AUTHOR, viewerId: READER, keepEmpty: false })).flatMap((album) => album.stories as readonly Listed[])],
    ['un mot-dièse', TALKED, async () => data(await chargerPostsParHashtag(prisma, 'voyage', READER, page, {}))],
    ['autour d’un lieu', TALKED, async () => data(await nearby(READER))],
    ['autour d’un lieu, ses propres publications posées', PLACED, async () => data(await nearby(AUTHOR))],
    ['la recherche, par le texte', TALKED, async () => data(await search('cherché'))],
    ['la recherche, par une traduction', TALKED, async () => data(await search('wanted'))],
  ])('%s : trois commentaires servis par publication, sans charger les autres', async (_label, talked, read) => {
    const { result, returned } = await commentsReturned(read);
    const served = result.find((entry) => entry.id === talked)?.comments ?? [];
    const alone = await prisma.post.findFirst({ where: { id: talked }, select: { comments: commentsPreviewInclude } });

    expect(served.map((entry) => entry.likeCount)).toEqual([7, 4, 4]);
    expect(served.map((entry) => entry.content)).toEqual(alone?.comments.map((entry) => entry.content));
    expect(served[0]).toMatchObject({ postId: talked, author: { username: 'u1' }, media: [] });
    expect(result.length).toBeGreaterThan(1);
    expect(returned).toBeLessThanOrEqual(3 * result.length);
  });

  it('sert une liste VIDE, jamais un champ absent, à la publication sans commentaire', async () => {
    const quiet = items(await service().getFeed(READER)).find((entry) => entry.id === QUIET);

    expect(quiet?.comments).toEqual([]);
  });
});
