/**
 * #14278 — réagir ou commenter une copie d'un contenu éphémère mesure le
 * blocage avec son auteur d'ORIGINE.
 *
 * `PostReactionService.addReaction` et `admitCommentHome` mesuraient jusqu'ici
 * seulement l'auteur du post cible et celui de la republication traversée :
 * sur une copie instantanée, l'auteur d'origine (`snapshotAuthorId`, ou la
 * source encore attachée via `repostOfId`/`originalRepostOfId`) n'était jamais
 * mesuré, avant comme après le détachement. Les deux portes doivent passer
 * par `isBlockedWithContentAuthors` : témoin, réagir / commenter la copie
 * d'une story d'un auteur bloqué ⇒ refus indistinct (« Post not found » /
 * `NOT_FOUND`), sans écriture, fail-closed.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostReactionService } from '../../PostReactionService';
import { admitCommentHome } from '../commentHome';

const ACTOR = '507f1f77bcf86cd799439001';
const ORIGIN = '507f1f77bcf86cd799439002';
const REPOSTER = '507f1f77bcf86cd799439003';
const ROOT_AUTHOR = '507f1f77bcf86cd799439004';
const THROUGH_AUTHOR = '507f1f77bcf86cd799439005';
const PARENT_AUTHOR = '507f1f77bcf86cd799439006';

const COPY = '507f1f77bcf86cd799439022';
const ATTACHED_COPY = '507f1f77bcf86cd799439023';
const STORY = '507f1f77bcf86cd799439024';
const ROOT = '507f1f77bcf86cd799439025';
const REPOST = '507f1f77bcf86cd799439026';
const ROOT_COPY = '507f1f77bcf86cd799439027';
const REPOST_OF_ROOT_COPY = '507f1f77bcf86cd799439028';
const OLD_COPY = '507f1f77bcf86cd799439029';
const OWN_COPY = '507f1f77bcf86cd799439030';
const PARENT_ID = '507f1f77bcf86cd799439031';
const REACTION_ID = '507f1f77bcf86cd799439044';

type PostRow = {
  readonly id: string;
  readonly authorId: string;
  readonly repostOfId: string | null;
  readonly originalRepostOfId: string | null;
  readonly snapshotAuthorId: string | null;
  readonly type: string;
  readonly deletedAt: Date | null;
};

const row = (over: Partial<PostRow> & { readonly id: string; readonly authorId: string }): PostRow => ({
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId: null,
  type: 'POST',
  deletedAt: null,
  ...over,
});

const detachedCopy = row({ id: COPY, authorId: REPOSTER, snapshotAuthorId: ORIGIN });
const story = row({ id: STORY, authorId: ORIGIN, type: 'STORY' });
const attachedCopy = row({
  id: ATTACHED_COPY,
  authorId: REPOSTER,
  repostOfId: STORY,
  originalRepostOfId: STORY,
  // Sans snapshot : ce cas ne peut passer que par la source encore attachée.
  snapshotAuthorId: null,
});
const root = row({ id: ROOT, authorId: ROOT_AUTHOR });
const repostThrough = row({ id: REPOST, authorId: THROUGH_AUTHOR, repostOfId: ROOT, originalRepostOfId: ROOT });
const rootCopy = row({ id: ROOT_COPY, authorId: REPOSTER, snapshotAuthorId: ORIGIN });
const repostOfRootCopy = row({
  id: REPOST_OF_ROOT_COPY,
  authorId: THROUGH_AUTHOR,
  repostOfId: ROOT_COPY,
  originalRepostOfId: ROOT_COPY,
});
const oldCopy = row({ id: OLD_COPY, authorId: REPOSTER, snapshotAuthorId: null });
const ownCopy = row({ id: OWN_COPY, authorId: ACTOR, snapshotAuthorId: ACTOR });

type BlockOptions = {
  readonly failPostFindFirst?: boolean;
  readonly failUserFindFirst?: boolean;
  readonly postFindFirstMissing?: boolean;
  readonly parentAuthorId?: string;
  readonly parentPostId?: string;
};

/** Faux Prisma clé par id de post, blocages exprimés en paires « A a bloqué B ». */
function makePrisma(rows: readonly PostRow[], blocks: ReadonlyArray<readonly [string, string]>, options: BlockOptions = {}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    post: {
      findUnique: jest.fn<any>(async (args: { where: { id: string } }) => {
        const found = byId.get(args.where.id);
        return found ? { id: found.id, authorId: found.authorId, deletedAt: found.deletedAt, type: found.type } : null;
      }),
      findFirst: jest.fn<any>(async (args: { where: { id: string } }) => {
        if (options.failPostFindFirst) throw new Error('lecture de post indisponible');
        if (options.postFindFirstMissing) return null;
        return byId.get(args.where.id) ?? null;
      }),
      findMany: jest.fn<any>(async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.flatMap((id) => byId.get(id) ?? []),
      ),
    },
    postComment: {
      findFirst: jest.fn<any>(async () =>
        options.parentAuthorId ? { postId: options.parentPostId ?? rows[0]?.id ?? ROOT, authorId: options.parentAuthorId } : null,
      ),
    },
    user: {
      findFirst: jest.fn<any>(async (args: { where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> } }) => {
        if (options.failUserFindFirst) throw new Error('lecture de blocage indisponible');
        return args.where.OR.some((c) => blocks.some(([a, b]) => a === c.id && b === c.blockedUserIds.has)) ? { id: 'x' } : null;
      }),
      findUnique: jest.fn<any>(async () => ({ timezone: null })),
    },
    postReaction: {
      findFirst: jest.fn<any>(async () => null),
      count: jest.fn<any>(async () => 0),
      create: jest.fn<any>(async ({ data }: { data: { postId: string; userId: string; emoji: string } }) => ({
        id: REACTION_ID,
        postId: data.postId,
        userId: data.userId,
        emoji: data.emoji,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    },
    pairInteractionDay: {
      update: jest.fn<any>(async () => ({})),
      create: jest.fn<any>(async () => ({})),
    },
    $runCommandRaw: jest.fn<any>(async () => ({ ok: 1 })),
  };
}

function reactionService(prisma: ReturnType<typeof makePrisma>): PostReactionService {
  // Limite du jour et crédit hors périmètre : une place non comptée (null)
  // laisse passer le geste sans rien créditer, comme sur panne de compteur.
  return new PostReactionService(
    prisma as never,
    { recordActivity: jest.fn(), reclaimContent: jest.fn(), reclaimSource: jest.fn() } as never,
    { admit: jest.fn<any>(async () => null), release: jest.fn<any>(async () => undefined) } as never,
  );
}

function targetOf(source: PostRow, through?: { readonly id: string; readonly authorId: string }, commentsDisabled = false) {
  return {
    id: source.id,
    authorId: source.authorId,
    type: source.type,
    visibility: 'PUBLIC',
    visibilityUserIds: [] as string[],
    expiresAt: null,
    communityId: null,
    isQuote: false,
    repostOfId: source.repostOfId,
    originalRepostOfId: source.originalRepostOfId,
    commentsDisabled,
    ...(through ? { redirectedFrom: { ...through, type: 'POST', commentsDisabled: false } } : {}),
  } as never;
}

describe('réaction — auteur d’origine d’une copie (#14278)', () => {
  it.each([
    ['l’auteur d’origine a bloqué l’acteur', [ORIGIN, ACTOR] as const],
    ['l’acteur a bloqué l’auteur d’origine', [ACTOR, ORIGIN] as const],
  ])('copie détachée : %s ⇒ « Post not found », aucune écriture', async (_label, pair) => {
    const prisma = makePrisma([detachedCopy], [pair]);
    await expect(
      reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('copie attachée (repostOfId = story) : l’acteur a bloqué l’origine ⇒ refus', async () => {
    const prisma = makePrisma([attachedCopy, story], [[ACTOR, ORIGIN]]);
    await expect(
      reactionService(prisma).addReaction({ postId: ATTACHED_COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('via une republication simple : seul le republieur traversé est bloqué ⇒ refus', async () => {
    const prisma = makePrisma([root, repostThrough], [[THROUGH_AUTHOR, ACTOR]]);
    await expect(
      reactionService(prisma).addReaction({
        postId: ROOT,
        userId: ACTOR,
        emoji: '👍',
        through: { id: REPOST, authorId: THROUGH_AUTHOR, type: 'POST' },
      }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('via une republication simple : la racine est une copie dont l’origine est bloquée ⇒ refus', async () => {
    const prisma = makePrisma([rootCopy, repostOfRootCopy], [[ORIGIN, ACTOR]]);
    await expect(
      reactionService(prisma).addReaction({
        postId: ROOT_COPY,
        userId: ACTOR,
        emoji: '👍',
        through: { id: REPOST_OF_ROOT_COPY, authorId: THROUGH_AUTHOR, type: 'POST' },
      }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('blocage avec l’auteur de la copie ⇒ refus, comme aujourd’hui', async () => {
    const prisma = makePrisma([detachedCopy], [[REPOSTER, ACTOR]]);
    await expect(
      reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('sans blocage, la copie détachée ⇒ réaction admise, unchanged: false', async () => {
    const prisma = makePrisma([detachedCopy], []);
    const result = await reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' });
    expect(result).toMatchObject({ postId: COPY, userId: ACTOR, emoji: '👍', unchanged: false });
    expect(prisma.postReaction.create).toHaveBeenCalledTimes(1);
  });

  it('ancienne copie sans snapshotAuthorId : un blocage avec l’ancien auteur d’origine ne refuse pas', async () => {
    const prisma = makePrisma([oldCopy], [[ORIGIN, ACTOR]]);
    const result = await reactionService(prisma).addReaction({ postId: OLD_COPY, userId: ACTOR, emoji: '👍' });
    expect(result).toMatchObject({ postId: OLD_COPY, unchanged: false });
    expect(prisma.postReaction.create).toHaveBeenCalledTimes(1);
  });

  it('son propre contenu (snapshotAuthorId = acteur) n’est jamais refusé par blocage', async () => {
    const prisma = makePrisma([ownCopy], [[ACTOR, ACTOR]]);
    const result = await reactionService(prisma).addReaction({ postId: OWN_COPY, userId: ACTOR, emoji: '👍' });
    expect(result).toMatchObject({ postId: OWN_COPY, unchanged: false });
  });

  it('fermé sur l’échec : lecture post.findFirst en échec ⇒ refus, aucune écriture', async () => {
    const prisma = makePrisma([detachedCopy], [], { failPostFindFirst: true });
    await expect(
      reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('fermé : post introuvable par la loi de blocage (findFirst null) ⇒ refus', async () => {
    const prisma = makePrisma([detachedCopy], [], { postFindFirstMissing: true });
    await expect(
      reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });

  it('fermé sur l’échec : lecture de blocage en échec ⇒ refus', async () => {
    const prisma = makePrisma([detachedCopy], [], { failUserFindFirst: true });
    await expect(
      reactionService(prisma).addReaction({ postId: COPY, userId: ACTOR, emoji: '👍' }),
    ).rejects.toThrow('Post not found');
    expect(prisma.postReaction.create).not.toHaveBeenCalled();
  });
});

describe('commentaire — auteur d’origine d’une copie (#14278)', () => {
  it.each([
    ['l’auteur d’origine a bloqué le commentateur', [ORIGIN, ACTOR] as const],
    ['le commentateur a bloqué l’auteur d’origine', [ACTOR, ORIGIN] as const],
  ])('copie détachée : %s ⇒ NOT_FOUND', async (_label, pair) => {
    const prisma = makePrisma([detachedCopy], [pair]);
    expect(await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });

  it('copie attachée (repostOfId = story) : l’origine bloquée ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([attachedCopy, story], [[ACTOR, ORIGIN]]);
    expect(await admitCommentHome(prisma as never, targetOf(attachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });

  it('via une republication : seul le republieur traversé est bloqué ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([root, repostThrough], [[THROUGH_AUTHOR, ACTOR]]);
    expect(
      await admitCommentHome(prisma as never, targetOf(root, { id: REPOST, authorId: THROUGH_AUTHOR }), { commenterId: ACTOR }),
    ).toEqual({ refusal: 'NOT_FOUND' });
  });

  it('via une republication : la racine est une copie dont l’origine est bloquée ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([rootCopy, repostOfRootCopy], [[ORIGIN, ACTOR]]);
    expect(
      await admitCommentHome(
        prisma as never,
        targetOf(rootCopy, { id: REPOST_OF_ROOT_COPY, authorId: THROUGH_AUTHOR }),
        { commenterId: ACTOR },
      ),
    ).toEqual({ refusal: 'NOT_FOUND' });
  });

  it('blocage avec l’auteur de la copie ⇒ NOT_FOUND, comme aujourd’hui', async () => {
    const prisma = makePrisma([detachedCopy], [[REPOSTER, ACTOR]]);
    expect(await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });

  it('sans blocage, la copie détachée ⇒ home inchangé', async () => {
    const prisma = makePrisma([detachedCopy], []);
    const admission = await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR });
    expect(admission.refusal).toBeUndefined();
    expect(admission.home).toEqual({ id: COPY, authorId: REPOSTER, path: 'original' });
  });

  it('sans blocage, via une republication ⇒ home inchangé sous la republication', async () => {
    const prisma = makePrisma([root, repostThrough], []);
    const admission = await admitCommentHome(
      prisma as never,
      targetOf(root, { id: REPOST, authorId: THROUGH_AUTHOR }),
      { commenterId: ACTOR },
    );
    expect(admission.refusal).toBeUndefined();
    expect(admission.home).toEqual({ id: REPOST, authorId: THROUGH_AUTHOR, path: 'repost' });
  });

  it('ancienne copie sans snapshotAuthorId : un blocage avec l’ancien auteur d’origine ne refuse pas', async () => {
    const prisma = makePrisma([oldCopy], [[ORIGIN, ACTOR]]);
    const admission = await admitCommentHome(prisma as never, targetOf(oldCopy), { commenterId: ACTOR });
    expect(admission.refusal).toBeUndefined();
    expect(admission.home).toEqual({ id: OLD_COPY, authorId: REPOSTER, path: 'original' });
  });

  it('son propre contenu (snapshotAuthorId = acteur) n’est jamais refusé par blocage', async () => {
    const prisma = makePrisma([ownCopy], [[ACTOR, ACTOR]]);
    const admission = await admitCommentHome(prisma as never, targetOf(ownCopy), { commenterId: ACTOR });
    expect(admission.refusal).toBeUndefined();
    expect(admission.home).toEqual({ id: OWN_COPY, authorId: ACTOR, path: 'original' });
  });

  it('l’origine bloquée prime sur commentsDisabled : NOT_FOUND, pas COMMENTS_DISABLED', async () => {
    const prisma = makePrisma([detachedCopy], [[ORIGIN, ACTOR]]);
    expect(
      await admitCommentHome(prisma as never, targetOf(detachedCopy, undefined, true), { commenterId: ACTOR }),
    ).toEqual({ refusal: 'NOT_FOUND' });
  });

  it('la garde parent est préservée : auteur du parent bloqué ⇒ PARENT_NOT_FOUND', async () => {
    const prisma = makePrisma([root], [[PARENT_AUTHOR, ACTOR]], { parentAuthorId: PARENT_AUTHOR, parentPostId: ROOT });
    expect(
      await admitCommentHome(prisma as never, targetOf(root), { commenterId: ACTOR, parentId: PARENT_ID }),
    ).toEqual({ refusal: 'PARENT_NOT_FOUND' });
  });

  it('fermé sur l’échec : lecture post.findFirst en échec ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([detachedCopy], [], { failPostFindFirst: true });
    expect(await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });

  it('fermé : post introuvable par la loi de blocage (findFirst null) ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([detachedCopy], [], { postFindFirstMissing: true });
    expect(await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });

  it('fermé sur l’échec : lecture de blocage en échec ⇒ NOT_FOUND', async () => {
    const prisma = makePrisma([detachedCopy], [], { failUserFindFirst: true });
    expect(await admitCommentHome(prisma as never, targetOf(detachedCopy), { commenterId: ACTOR })).toEqual({
      refusal: 'NOT_FOUND',
    });
  });
});
