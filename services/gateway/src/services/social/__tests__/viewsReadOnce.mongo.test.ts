/**
 * #26475 — UN LOT DE VUES LIT L'AUDIENCE DU LECTEUR UNE FOIS, et jamais le détail complet de la
 * publication. Vrai MongoDB, vrai `PostService`, vraie ingestion : ce que la base lit se compte
 * dans son profil, et l'audience rend les mêmes verdicts qu'une vue envoyée seule.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { ingestSocialEvents, type SocialEvent, type SocialEventsActor, type SocialEventsDeps } from '../../../routes/social/events';
import { PostService } from '../../PostService';

type Prisma = ReturnType<typeof realPrisma>;
type Draft = { readonly authorId: string; readonly type?: 'POST' | 'STORY'; readonly visibility?: string; readonly visibilityUserIds?: string[]; readonly deletedAt?: Date };

const READER_ID = 'bb0000000000000000000001';
const FRIEND = 'bb0000000000000000000002';
const STRANGER = 'bb0000000000000000000003';
const BLOCKED = 'bb0000000000000000000004';
const READER: SocialEventsActor = { kind: 'user', userId: READER_ID };

/** Une publication par règle d'audience, et le verdict attendu pour la lectrice. */
const AUDIENCES: readonly (Draft & { readonly rule: string; readonly admitted: boolean })[] = [
  { rule: 'publique, d’un inconnu', authorId: STRANGER, visibility: 'PUBLIC', admitted: true },
  { rule: 'publique, d’un compte bloqué', authorId: BLOCKED, visibility: 'PUBLIC', admitted: false },
  { rule: 'pour les amis, d’un ami', authorId: FRIEND, visibility: 'FRIENDS', admitted: true },
  { rule: 'pour les amis, d’un inconnu', authorId: STRANGER, visibility: 'FRIENDS', admitted: false },
  { rule: 'sauf la lectrice', authorId: FRIEND, visibility: 'EXCEPT', visibilityUserIds: [READER_ID], admitted: false },
  { rule: 'sauf un autre', authorId: FRIEND, visibility: 'EXCEPT', visibilityUserIds: [STRANGER], admitted: true },
  { rule: 'pour elle seule', authorId: STRANGER, visibility: 'ONLY', visibilityUserIds: [READER_ID], admitted: true },
  { rule: 'pour un autre seul', authorId: STRANGER, visibility: 'ONLY', visibilityUserIds: [FRIEND], admitted: false },
  { rule: 'pour les proches, d’un ami', authorId: FRIEND, visibility: 'CLOSE', admitted: false },
  { rule: 'privée, d’un ami', authorId: FRIEND, visibility: 'PRIVATE', admitted: false },
  { rule: 'supprimée', authorId: FRIEND, visibility: 'PUBLIC', deletedAt: new Date(), admitted: false },
];

describeWithMongod('un lot de vues', () => {
  let replicaSet: ReplicaSet;
  let prisma: Prisma;
  let sent = 0;
  const broadcastStoryViewed = jest.fn();

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('views_read_once'));
    for (const [id, username, blockedUserIds] of [
      [READER_ID, 'lectrice', [BLOCKED]], [FRIEND, 'amie', []], [STRANGER, 'inconnue', []], [BLOCKED, 'bloquee', []],
    ] as const) {
      await prisma.user.create({
        data: { id, username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A', blockedUserIds: [...blockedUserIds] },
      });
    }
    await prisma.friendRequest.create({ data: { senderId: FRIEND, receiverId: READER_ID, status: 'accepted' } });
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  beforeEach(() => broadcastStoryViewed.mockClear());

  const publish = async ({ authorId, type = 'POST', visibility = 'PUBLIC', visibilityUserIds, deletedAt }: Draft): Promise<string> =>
    (await prisma.post.create({
      data: { authorId, type, visibility: visibility as 'PUBLIC', content: 'p', ...(visibilityUserIds ? { visibilityUserIds } : {}), ...(deletedAt ? { deletedAt } : {}) },
    })).id;

  const publishAll = (drafts: readonly Draft[]) => Promise.all(drafts.map(publish));

  const viewOf = (postId: string): SocialEvent => {
    sent += 1;
    return { type: 'view', postId, eventId: `00000000-0000-4000-8000-${String(sent).padStart(12, '0')}` };
  };

  const send = (postIds: readonly string[]) => ingestSocialEvents({
    prisma,
    fastify: { prisma, socialEvents: { separationAroundActor: async () => [], broadcastStoryViewed } },
    postService: new PostService(prisma as never, {} as never),
  } as unknown as SocialEventsDeps, postIds.map(viewOf), READER);

  const viewCountOf = async (id: string) =>
    (await prisma.post.findUniqueOrThrow({ where: { id }, select: { viewCount: true } })).viewCount;

  it('dix vues ne relisent pas dix fois l’audience de la lectrice', async () => {
    const [first, ...others] = await publishAll(Array.from({ length: 11 }, () => ({ authorId: FRIEND })));
    const one = await examinedBy(prisma, () => send([first!]));
    const ten = await examinedBy(prisma, () => send(others));

    expect(one.FriendRequest).toBeGreaterThan(0);
    // Moins d'une lecture de plus par vue : un effet de fond peut en ajouter une, jamais une par vue.
    expect(ten.FriendRequest! - one.FriendRequest!).toBeLessThan(others.length);
    expect(await Promise.all(others.map(viewCountOf))).toEqual(others.map(() => 1));
  }, 30_000);

  it.each(['POST', 'STORY'] as const)('une vue de %s ne relit ni commentaires, ni favoris, ni réactions', async (type) => {
    const id = await publish({ authorId: FRIEND, type });
    const examined = await examinedBy(prisma, () => send([id]));

    expect(Object.keys(examined)).toEqual(expect.arrayContaining(['Post', 'PostView']));
    expect(Object.keys(examined).filter((name) => ['PostComment', 'PostBookmark', 'PostReaction', 'PostMedia'].includes(name))).toEqual([]);
  }, 30_000);

  it('l’audience admet les mêmes publications dans un lot et une par une', async () => {
    const together = await publishAll(AUDIENCES);
    const apart = await publishAll(AUDIENCES);
    const expected = AUDIENCES.map(({ rule, admitted }) => [rule, admitted ? 1 : 0]);

    await send(together);
    for (const id of apart) await send([id]);

    const countedIn = async (ids: readonly string[]) =>
      Promise.all(ids.map(async (id, index) => [AUDIENCES[index]!.rule, await viewCountOf(id)]));
    expect(await countedIn(together)).toEqual(expected);
    expect(await countedIn(apart)).toEqual(expected);
  }, 30_000);

  it('une story vue s’annonce à son auteur avec le compteur d’après la vue ; un post, ou sa propre story, jamais', async () => {
    const story = await publish({ authorId: FRIEND, type: 'STORY', visibility: 'FRIENDS' });
    const mine = await publish({ authorId: READER_ID, type: 'STORY' });
    const post = await publish({ authorId: FRIEND });

    await send([mine, post, story]);
    await send([story]);

    expect(broadcastStoryViewed.mock.calls).toEqual([1, 2].map((viewCount) => [
      { storyId: story, viewerId: '', viewerUsername: '', viewCount }, FRIEND, [],
    ]));
  }, 30_000);
});
