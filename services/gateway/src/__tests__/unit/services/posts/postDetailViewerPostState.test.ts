/**
 * #7408 — la fiche d'une publication pose l'état du lecteur par la MÊME
 * fonction que les listes (`withViewerPostState`), et non par sa copie locale.
 *
 * Les doubles Prisma HONORENT les requêtes GROUPÉES (`findMany … { in: [...] }`)
 * : réactions, favoris, republications et vues ne sont rendus qu'au lecteur et
 * aux publications demandés. Les lectures SCALAIRES de l'ancienne copie
 * (`postBookmark.findFirst`, `post.count`, `postView.findFirst`) répondent
 * « aucun état » : un état vrai ne peut donc sortir que par la voie groupée,
 * et l'assertion sur la forme de la requête verrouille le déplacement.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

jest.mock('../../../../services/posts/communityVisibility', () => ({
  getCommunityCoMemberIds: jest.fn<any>().mockResolvedValue([]),
  getReadableCommunityIds: jest.fn<any>().mockResolvedValue([]),
}));

jest.mock('../../../../services/ZmqSingleton', () => ({
  ZMQSingleton: { getInstanceSync: jest.fn<any>().mockReturnValue(null) },
}));

import { PostService } from '../../../../services/PostService';
import { withViewerPostState } from '../../../../services/posts/viewerPostState';
import { postViewerStateSchema } from '@meeshy/shared/types/post-viewer-state';

const VIEWER = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd799439022';
const AUTRE = '507f1f77bcf86cd799439033';
const BOB = 'u-bob';

type ReactionRow = { readonly userId: string; readonly postId: string; readonly emoji: string };
type BookmarkRow = { readonly userId: string; readonly postId: string };
type RepostRow = { readonly id: string; readonly authorId: string; readonly repostOfId: string; readonly deletedAt: Date | null };
type ViewRow = { readonly userId: string; readonly postId: string };
type PointsRow = { readonly userId: string; readonly postId: string; readonly totalPoints: number };
type QuotaRow = { readonly userId: string; readonly operationKey: string; readonly bucket: string; readonly points: number };

const inIds = (filter: unknown): readonly string[] | null =>
  filter && typeof filter === 'object' && Array.isArray((filter as { in?: unknown }).in)
    ? ((filter as { in: readonly string[] }).in)
    : null;

const matchesId = (filter: unknown, id: string): boolean =>
  typeof filter === 'string' ? filter === id : (inIds(filter)?.includes(id) ?? false);

function makePost(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'p-1',
    authorId: AUTHOR,
    type: 'POST',
    visibility: 'PUBLIC',
    isQuote: false,
    repostOfId: null,
    originalRepostOfId: null,
    repostOf: null,
    expiresAt: null,
    postMentions: [],
    ...overrides,
  };
}

type FixtureParams = {
  readonly visible?: unknown;
  readonly unfiltered?: unknown;
  readonly reactions?: readonly ReactionRow[];
  readonly bookmarks?: readonly BookmarkRow[];
  readonly reposts?: readonly RepostRow[];
  readonly views?: readonly ViewRow[];
  readonly points?: readonly PointsRow[];
  readonly quotas?: readonly QuotaRow[];
  readonly fail?: { readonly reactions?: boolean; readonly bookmarks?: boolean; readonly reposts?: boolean; readonly views?: boolean };
  readonly reference?: { readonly expiredViewAt: Date | null } | null;
};

function makePrisma(params: FixtureParams = {}): any {
  const reactions = params.reactions ?? [];
  const bookmarks = params.bookmarks ?? [];
  const reposts = params.reposts ?? [];
  const views = params.views ?? [];
  const points = params.points ?? [];
  const quotas = params.quotas ?? [];
  let firstCalls = 0;
  return {
    user: withBlockRawRead({
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
    }),
    post: {
      findFirst: jest.fn<any>().mockImplementation(async () => {
        firstCalls += 1;
        return firstCalls === 1 ? (params.visible === undefined ? makePost() : params.visible) : (params.unfiltered ?? null);
      }),
      // Sentinelles de l'ancienne copie : « aucun repost » / « aucun favori » / « pas vue ».
      count: jest.fn<any>().mockResolvedValue(0),
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        if (params.fail?.reposts) throw new Error('reposts unavailable');
        return reposts
          .filter((row) => row.authorId === args.where.authorId && matchesId(args.where.repostOfId, row.repostOfId) && !row.deletedAt)
          .map((row) => ({ repostOfId: row.repostOfId }));
      }),
    },
    postReaction: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        if (params.fail?.reactions) throw new Error('reactions unavailable');
        return reactions
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId, emoji: row.emoji }));
      }),
    },
    postBookmark: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        if (params.fail?.bookmarks) throw new Error('bookmarks unavailable');
        return bookmarks
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId }));
      }),
    },
    postView: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        if (params.fail?.views) throw new Error('views unavailable');
        return views
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId }));
      }),
    },
    engagementPostPoints: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        points
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId, totalPoints: row.totalPoints }))),
    },
    engagementQuota: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        quotas
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.operationKey, row.operationKey) && matchesId(args.where.bucket, row.bucket))
          .map((row) => ({ bucket: row.bucket, points: row.points }))),
    },
    postMention: {
      findUnique: jest.fn<any>().mockResolvedValue(params.reference ?? null),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    friendRequest: { findMany: jest.fn<any>().mockResolvedValue([]) },
    communityMember: { findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

const expectNoStateQueries = (prisma: any) => {
  expect(prisma.postReaction.findMany).not.toHaveBeenCalled();
  expect(prisma.postBookmark.findMany).not.toHaveBeenCalled();
  expect(prisma.post.findMany).not.toHaveBeenCalled();
  expect(prisma.postView.findMany).not.toHaveBeenCalled();
  expect(prisma.engagementPostPoints.findMany).not.toHaveBeenCalled();
  expect(prisma.engagementQuota.findMany).not.toHaveBeenCalled();
};

const POST_MENTIONS = [
  { display: 'INLINE', mentionedUser: { id: 'u-alice', username: 'alice', displayName: 'Alice', avatar: null } },
  { display: 'SILENT', mentionedUser: { id: 'u-carol', username: 'carol', displayName: 'Carol', avatar: null } },
];

describe('PostService.getPostById — l’état du lecteur vient de withViewerPostState (#7408)', () => {
  it('pose les quatre états par des findMany groupés, bornés au lecteur', async () => {
    const prisma = makePrisma({
      reactions: [
        { userId: VIEWER, postId: 'p-1', emoji: '❤️' },
        { userId: VIEWER, postId: 'p-1', emoji: '🔥' },
        { userId: AUTRE, postId: 'p-1', emoji: '👍' },
      ],
      bookmarks: [{ userId: VIEWER, postId: 'p-1' }],
      reposts: [
        { id: 'r-1', authorId: VIEWER, repostOfId: 'p-1', deletedAt: null },
        { id: 'r-2', authorId: AUTRE, repostOfId: 'p-1', deletedAt: null },
      ],
      views: [{ userId: VIEWER, postId: 'p-1' }],
    });

    const post = await new PostService(prisma as never).getPostById('p-1', VIEWER) as any;

    expect(postViewerStateSchema.parse(post)).toEqual({
      isLikedByMe: true,
      currentUserReactions: ['❤️', '🔥'],
      isBookmarkedByMe: true,
      isRepostedByMe: true,
      isViewedByMe: true,
    });
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith({
      where: { userId: VIEWER, postId: { in: ['p-1'] } },
      select: { postId: true, emoji: true },
    });
    expect(prisma.postBookmark.findMany).toHaveBeenCalledWith({
      where: { userId: VIEWER, postId: { in: ['p-1'] } },
      select: { postId: true },
    });
    expect(prisma.post.findMany).toHaveBeenCalledWith({
      where: { authorId: VIEWER, repostOfId: { in: ['p-1'] }, deletedAt: { isSet: false } },
      select: { repostOfId: true },
    });
    expect(prisma.postView.findMany).toHaveBeenCalledWith({
      where: { userId: VIEWER, postId: { in: ['p-1'] } },
      select: { postId: true },
    });
    expect(prisma.postBookmark.findFirst).not.toHaveBeenCalled();
    expect(prisma.post.count).not.toHaveBeenCalled();
    expect(prisma.postView.findFirst).not.toHaveBeenCalled();
  });

  it('sert les quatre états à faux quand le lecteur n’a rien fait, par la même voie groupée', async () => {
    const prisma = makePrisma({});

    const post = await new PostService(prisma as never).getPostById('p-1', VIEWER) as any;

    expect(post).toMatchObject({
      isLikedByMe: false,
      currentUserReactions: [],
      isBookmarkedByMe: false,
      isRepostedByMe: false,
      isViewedByMe: false,
    });
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['p-1'] } } }),
    );
    expect(prisma.postBookmark.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['p-1'] } } }),
    );
    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ repostOfId: { in: ['p-1'] } }) }),
    );
    expect(prisma.postView.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['p-1'] } } }),
    );
  });

  it('un repost simple lit la réaction sur la RACINE (originalRepostOfId), le reste sur l’affiché', async () => {
    const prisma = makePrisma({
      visible: makePost({
        id: 'repost-1', isQuote: false, repostOfId: 'middle-1', originalRepostOfId: 'root-1',
        repostOf: { id: 'middle-1', type: 'POST' },
      }),
      reactions: [
        { userId: VIEWER, postId: 'root-1', emoji: '❤️' },
        { userId: VIEWER, postId: 'repost-1', emoji: '👎' },
      ],
      bookmarks: [{ userId: VIEWER, postId: 'repost-1' }],
      reposts: [{ id: 'r-9', authorId: VIEWER, repostOfId: 'repost-1', deletedAt: null }],
      views: [{ userId: VIEWER, postId: 'repost-1' }],
    });

    const post = await new PostService(prisma as never).getPostById('repost-1', VIEWER) as any;

    expect(post.currentUserReactions).toEqual(['❤️']);
    expect(post.isLikedByMe).toBe(true);
    expect(post.isBookmarkedByMe).toBe(true);
    expect(post.isRepostedByMe).toBe(true);
    expect(post.isViewedByMe).toBe(true);
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['root-1'] } } }),
    );
    expect(prisma.postBookmark.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['repost-1'] } } }),
    );
  });

  it('sans originalRepostOfId, la racine est repostOfId', async () => {
    const prisma = makePrisma({
      visible: makePost({ id: 'repost-2', isQuote: false, repostOfId: 'root-2', originalRepostOfId: null, repostOf: { id: 'root-2', type: 'POST' } }),
      reactions: [{ userId: VIEWER, postId: 'root-2', emoji: '🔥' }],
    });

    const post = await new PostService(prisma as never).getPostById('repost-2', VIEWER) as any;

    expect(post.currentUserReactions).toEqual(['🔥']);
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['root-2'] } } }),
    );
  });

  it('une citation garde son propre état — aucune redirection vers la racine', async () => {
    const prisma = makePrisma({
      visible: makePost({ id: 'quote-1', isQuote: true, repostOfId: 'root-1', originalRepostOfId: 'root-1', repostOf: { id: 'root-1', type: 'POST' } }),
      reactions: [
        { userId: VIEWER, postId: 'quote-1', emoji: '❤️' },
        { userId: VIEWER, postId: 'root-1', emoji: '👎' },
      ],
    });

    const post = await new PostService(prisma as never).getPostById('quote-1', VIEWER) as any;

    expect(post.currentUserReactions).toEqual(['❤️']);
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['quote-1'] } } }),
    );
  });

  it.each(['STORY', 'STATUS'])('un repost simple sourcé depuis une racine %s garde sa propre réaction', async (rootType) => {
    const prisma = makePrisma({
      visible: makePost({
        id: `repost-${rootType.toLowerCase()}-1`, isQuote: false, repostOfId: `root-${rootType.toLowerCase()}-1`,
        originalRepostOfId: `root-${rootType.toLowerCase()}-1`, repostOf: { id: `root-${rootType.toLowerCase()}-1`, type: rootType },
      }),
      reactions: [
        { userId: VIEWER, postId: `repost-${rootType.toLowerCase()}-1`, emoji: '❤️' },
        { userId: VIEWER, postId: `root-${rootType.toLowerCase()}-1`, emoji: '👎' },
      ],
    });

    const post = await new PostService(prisma as never).getPostById(`repost-${rootType.toLowerCase()}-1`, VIEWER) as any;

    expect(post.currentUserReactions).toEqual(['❤️']);
    expect(prisma.postReaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: [`repost-${rootType.toLowerCase()}-1`] } } }),
    );
  });

  it('un lecteur sans compte lit les quatre états à faux, sans aucune requête d’état ni liste d’audience', async () => {
    const prisma = makePrisma({ visible: makePost({ visibilityUserIds: ['u-x'] }) });

    const post = await new PostService(prisma as never).getPostById('p-1', undefined) as any;

    expect(post).toMatchObject({
      isLikedByMe: false, currentUserReactions: [], isBookmarkedByMe: false, isRepostedByMe: false, isViewedByMe: false,
    });
    expect(post).not.toHaveProperty('visibilityUserIds');
    expectNoStateQueries(prisma);
  });

  it('une publication inexistante rend null avant tout enrichissement', async () => {
    const prisma = makePrisma({ visible: null, unfiltered: null });

    expect(await new PostService(prisma as never).getPostById('missing', VIEWER)).toBeNull();
    expectNoStateQueries(prisma);
  });

  it('une référence éteinte rend null avant tout enrichissement', async () => {
    const prisma = makePrisma({
      visible: null,
      unfiltered: makePost({ expiresAt: new Date(Date.now() - 48 * 3600_000) }),
      reference: { expiredViewAt: new Date(Date.now() - 30 * 3600_000) },
    });

    expect(await new PostService(prisma as never).getPostById('p-1', VIEWER)).toBeNull();
    expectNoStateQueries(prisma);
  });

  it('une lecture de vue en échec n’emporte pas la fiche : isViewedByMe absent, autres états servis', async () => {
    const prisma = makePrisma({
      reactions: [{ userId: VIEWER, postId: 'p-1', emoji: '❤️' }],
      bookmarks: [{ userId: VIEWER, postId: 'p-1' }],
      fail: { views: true },
    });

    const post = await new PostService(prisma as never).getPostById('p-1', VIEWER) as any;

    expect(post).not.toBeNull();
    expect(post).toMatchObject({ isLikedByMe: true, currentUserReactions: ['❤️'], isBookmarkedByMe: true });
    expect(post).not.toHaveProperty('isViewedByMe');
    expect(prisma.postView.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: VIEWER, postId: { in: ['p-1'] } } }),
    );
  });

  it('une lecture de favoris en échec fait lever la fiche — aucun catch ajouté', async () => {
    const prisma = makePrisma({ fail: { bookmarks: true } });

    await expect(new PostService(prisma as never).getPostById('p-1', VIEWER)).rejects.toThrow('bookmarks unavailable');
  });

  it('une lecture de réactions en échec fait lever la fiche', async () => {
    const prisma = makePrisma({ fail: { reactions: true } });

    await expect(new PostService(prisma as never).getPostById('p-1', VIEWER)).rejects.toThrow('reactions unavailable');
  });

  it('la fiche ne sert jamais viewerPoints et ne lit jamais engagement* — la route GET seule le pose', async () => {
    const prisma = makePrisma({
      bookmarks: [{ userId: VIEWER, postId: 'p-1' }],
      points: [{ userId: VIEWER, postId: 'p-1', totalPoints: 42 }],
      quotas: [{ userId: VIEWER, operationKey: 'content.post', bucket: 'content:p-1', points: 99 }],
    });

    const post = await new PostService(prisma as never).getPostById('p-1', VIEWER) as any;

    expect(post.isBookmarkedByMe).toBe(true);
    expect(post).not.toHaveProperty('viewerPoints');
    expect(prisma.engagementPostPoints.findMany).not.toHaveBeenCalled();
    expect(prisma.engagementQuota.findMany).not.toHaveBeenCalled();
  });

  it('visibilityUserIds part à l’auteur non-repost, jamais à un tiers', async () => {
    const thirdParty = makePrisma({
      visible: makePost({ visibilityUserIds: ['u-x', 'u-y'] }),
      bookmarks: [{ userId: VIEWER, postId: 'p-1' }],
    });
    const servedToThird = await new PostService(thirdParty as never).getPostById('p-1', VIEWER) as any;
    expect(servedToThird.isBookmarkedByMe).toBe(true);
    expect(servedToThird).not.toHaveProperty('visibilityUserIds');

    const author = makePrisma({ visible: makePost({ visibilityUserIds: ['u-x', 'u-y'] }) });
    const servedToAuthor = await new PostService(author as never).getPostById('p-1', AUTHOR) as any;
    expect(servedToAuthor.visibilityUserIds).toEqual(['u-x', 'u-y']);
  });

  it('visibilityUserIds ne part pas non plus à l’auteur d’un repost', async () => {
    const prisma = makePrisma({
      visible: makePost({
        id: 'repost-1', authorId: VIEWER, isQuote: false, repostOfId: 'root-1', originalRepostOfId: 'root-1',
        repostOf: { id: 'root-1', type: 'POST' }, visibilityUserIds: ['u-x'],
      }),
      bookmarks: [{ userId: VIEWER, postId: 'repost-1' }],
    });

    const post = await new PostService(prisma as never).getPostById('repost-1', VIEWER) as any;

    expect(post.isBookmarkedByMe).toBe(true);
    expect(post).not.toHaveProperty('visibilityUserIds');
  });

  it('conserve mentions et referenceAccess avec l’état groupé', async () => {
    const prisma = makePrisma({
      visible: makePost({ postMentions: POST_MENTIONS }),
      bookmarks: [{ userId: BOB, postId: 'p-1' }],
    });

    const post = await new PostService(prisma as never).getPostById('p-1', BOB) as any;

    expect(post.mentions.map((m: any) => m.userId)).toEqual(['u-alice']);
    expect(post.referenceAccess).toBe('none');
    expect(post.isBookmarkedByMe).toBe(true);
  });

  it('sert un référencé hors audience avec referenceAccess granted et son état groupé', async () => {
    const prisma = makePrisma({
      visible: null,
      unfiltered: makePost({ postMentions: POST_MENTIONS }),
      reference: { expiredViewAt: null },
      bookmarks: [{ userId: BOB, postId: 'p-1' }],
    });

    const post = await new PostService(prisma as never).getPostById('p-1', BOB) as any;

    expect(post.referenceAccess).toBe('granted');
    expect(post.mentions.map((m: any) => m.userId)).toEqual(['u-alice']);
    expect(post.isBookmarkedByMe).toBe(true);
  });
});

// ─── withViewerPostState — l’opt-out viewerPoints que la fiche exige ────────

type StatePost = {
  readonly id: string;
  readonly authorId: string;
  readonly isQuote: boolean;
  readonly repostOfId: string | null;
  readonly originalRepostOfId: string | null;
  readonly repostOf: { readonly type: string } | null;
};

type ServedState = {
  readonly id: string;
  readonly isLikedByMe: boolean;
  readonly currentUserReactions: string[];
  readonly isBookmarkedByMe: boolean;
  readonly isRepostedByMe: boolean;
  readonly isViewedByMe?: boolean;
  readonly viewerPoints?: number;
};

/** Le 4e argument n’existe pas encore : le wrapper le déclare pour que le test échoue en comportement, pas en diagnostic. */
const withViewerPostStateWithOptions = withViewerPostState as unknown as (
  prisma: never,
  viewerUserId: string | undefined,
  posts: readonly StatePost[],
  options?: { readonly viewerPoints?: boolean },
) => Promise<readonly ServedState[]>;

function makeStatePrisma(params: {
  readonly reactions?: readonly ReactionRow[];
  readonly bookmarks?: readonly BookmarkRow[];
  readonly reposts?: readonly RepostRow[];
  readonly views?: readonly ViewRow[];
  readonly points?: readonly PointsRow[];
  readonly quotas?: readonly QuotaRow[];
} = {}): any {
  const reactions = params.reactions ?? [];
  const bookmarks = params.bookmarks ?? [];
  const reposts = params.reposts ?? [];
  const views = params.views ?? [];
  const points = params.points ?? [];
  const quotas = params.quotas ?? [];
  return {
    postReaction: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        reactions
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId, emoji: row.emoji }))),
    },
    postBookmark: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        bookmarks
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId }))),
    },
    post: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        reposts
          .filter((row) => row.authorId === args.where.authorId && matchesId(args.where.repostOfId, row.repostOfId) && !row.deletedAt)
          .map((row) => ({ repostOfId: row.repostOfId }))),
    },
    postView: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        views
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId }))),
    },
    engagementPostPoints: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        points
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.postId, row.postId))
          .map((row) => ({ postId: row.postId, totalPoints: row.totalPoints }))),
    },
    engagementQuota: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        quotas
          .filter((row) => row.userId === args.where.userId && matchesId(args.where.operationKey, row.operationKey) && matchesId(args.where.bucket, row.bucket))
          .map((row) => ({ bucket: row.bucket, points: row.points }))),
    },
  };
}

const STATE_POST: StatePost = {
  id: 'p-1', authorId: AUTHOR, isQuote: false, repostOfId: null, originalRepostOfId: null, repostOf: null,
};

const STATE_WITH_POINTS = {
  reactions: [{ userId: VIEWER, postId: 'p-1', emoji: '❤️' } as ReactionRow],
  bookmarks: [{ userId: VIEWER, postId: 'p-1' } as BookmarkRow],
  reposts: [{ id: 'r-1', authorId: VIEWER, repostOfId: 'p-1', deletedAt: null } as RepostRow],
  views: [{ userId: VIEWER, postId: 'p-1' } as ViewRow],
  points: [{ userId: VIEWER, postId: 'p-1', totalPoints: 7 } as PointsRow],
};

describe('withViewerPostState — viewerPoints par défaut, opt-out pour la fiche (#7408)', () => {
  it('sans option, sert viewerPoints et lit le cumul (comportement des listes, inchangé)', async () => {
    const prisma = makeStatePrisma(STATE_WITH_POINTS);

    const [served] = await withViewerPostStateWithOptions(prisma as never, VIEWER, [STATE_POST]);

    expect(served.viewerPoints).toBe(7);
    expect(prisma.engagementPostPoints.findMany).toHaveBeenCalledTimes(1);
  });

  it('avec viewerPoints: true explicite, sert viewerPoints', async () => {
    const prisma = makeStatePrisma(STATE_WITH_POINTS);

    const [served] = await withViewerPostStateWithOptions(prisma as never, VIEWER, [STATE_POST], { viewerPoints: true });

    expect(served.viewerPoints).toBe(7);
    expect(prisma.engagementPostPoints.findMany).toHaveBeenCalledTimes(1);
  });

  it('avec viewerPoints: false, aucune lecture engagement* et aucune clé, les autres états servis', async () => {
    const prisma = makeStatePrisma(STATE_WITH_POINTS);

    const [served] = await withViewerPostStateWithOptions(prisma as never, VIEWER, [STATE_POST], { viewerPoints: false });

    expect(served).toMatchObject({
      isLikedByMe: true, currentUserReactions: ['❤️'], isBookmarkedByMe: true, isRepostedByMe: true, isViewedByMe: true,
    });
    expect(served).not.toHaveProperty('viewerPoints');
    expect(prisma.engagementPostPoints.findMany).not.toHaveBeenCalled();
    expect(prisma.engagementQuota.findMany).not.toHaveBeenCalled();
  });
});

describe('cliquet — PostService.ts descend avec la copie locale (#7408)', () => {
  it('compte moins de lignes que le gel actuel mesuré (2109)', () => {
    const content = readFileSync(join(__dirname, '../../../../services/PostService.ts'), 'utf8');
    const lines = (content.match(/\n/g) ?? []).length;

    expect(lines).toBeLessThan(2109);
  });
});
