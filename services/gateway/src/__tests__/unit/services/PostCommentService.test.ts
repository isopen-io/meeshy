/**
 * PostCommentService Unit Tests — Phase 1C
 *
 * Covers currentUserReactions enrichment added to getComments / getReplies.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../helpers/block-raw-read';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { PostCommentService } from '../../../services/PostCommentService';
import { reactionCounterWritesOf } from '../../helpers/reaction-counter-writes';
import { encodeCursor } from '../../../routes/posts/types';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeComment = (id: string) => ({
  id,
  content: 'Hello',
  originalLanguage: 'fr',
  translations: [],
  likeCount: 0,
  replyCount: 0,
  reactionCount: 0,
  effectFlags: 0,
  parentId: null,
  createdAt: new Date('2025-01-01T00:00:00Z'),
  author: { id: 'author-1', username: 'alice', displayName: 'Alice', avatar: null },
});

const makeReactionRow = (commentId: string, emoji: string) => ({ commentId, emoji });

// ---------------------------------------------------------------------------
// Mock Prisma
// ---------------------------------------------------------------------------

let mockPostCommentFindMany: jest.Mock;
let mockCommentReactionFindMany: jest.Mock;
let mockPrisma: Pick<PrismaClient, 'postComment' | 'commentReaction' | 'post' | 'user'>;

beforeEach(() => {
  mockPostCommentFindMany = jest.fn();
  mockCommentReactionFindMany = jest.fn();

  mockPrisma = {
    postComment: {
      findMany: mockPostCommentFindMany,
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      delete: jest.fn(),
      upsert: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      updateManyAndReturn: jest.fn(),
      fields: {} as any,
    } as unknown as PrismaClient['postComment'],
    commentReaction: {
      findMany: mockCommentReactionFindMany,
      // Plafond des cinq réactions (2026-08-20) : `likeComment` consulte
      // `findFirst` (l'émoji est-il déjà posé ?) puis, si non, `count` (place
      // encore disponible ?) AVANT toute écriture. Défauts « personne n'a
      // encore réagi » : les tests existants qui ne les redéfinissent pas
      // veulent une création normale, jamais un refus au plafond.
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      upsert: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      createMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      updateManyAndReturn: jest.fn(),
      fields: {} as any,
    } as unknown as PrismaClient['commentReaction'],
    post: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      upsert: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      count: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      updateManyAndReturn: jest.fn(),
      fields: {} as any,
    } as unknown as PrismaClient['post'],
    // Les listes de commentaires lisent les blocages du lecteur (#20205) :
    // personne n'a bloqué personne dans ce harnais.
    user: withBlockRawRead({
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ blockedUserIds: [] }),
    }) as unknown as PrismaClient['user'],
  } as unknown as PrismaClient;
});

// ---------------------------------------------------------------------------
// getComments — currentUserReactions enrichment
// ---------------------------------------------------------------------------

describe('PostCommentService — isLikedByMe sur un commentaire', () => {
  // Le pendant, sur les commentaires, du défaut corrigé le 2026-08-25 pour les
  // posts : l'API ne servait PAS `isLikedByMe`, donc un commentaire que le
  // lecteur avait liké s'affichait éteint — le SDK décode un champ absent en
  // `?? false`. Aucune requête n'est ajoutée : le like d'un commentaire EST une
  // `CommentReaction`, et `currentUserReactions` est déjà calculé ici.

  it('dit vrai quand le lecteur a réagi au commentaire', async () => {
    const comment = makeComment('68d0000000000000000000c1');
    mockPostCommentFindMany.mockResolvedValue([comment]);
    mockCommentReactionFindMany.mockResolvedValue([{ commentId: '68d0000000000000000000c1', emoji: '❤️' }]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect((result.items[0] as any).isLikedByMe).toBe(true);
  });

  it('dit faux — explicitement, jamais un champ absent — quand il n a pas réagi', async () => {
    const comment = makeComment('c-2');
    mockPostCommentFindMany.mockResolvedValue([comment]);
    mockCommentReactionFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect(result.items[0]).toHaveProperty('isLikedByMe', false);
  });

  it('dit faux pour un lecteur anonyme, sans interroger les réactions', async () => {
    mockPostCommentFindMany.mockResolvedValue([makeComment('c-3')]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getComments('post-1', undefined, 20, undefined);

    expect(result.items[0]).toHaveProperty('isLikedByMe', false);
    expect(mockCommentReactionFindMany).not.toHaveBeenCalled();
  });

  it('sert aussi le flag sur les RÉPONSES — même règle, même surface', async () => {
    mockPostCommentFindMany.mockResolvedValue([makeComment('68d000000000000000000001')]);
    mockCommentReactionFindMany.mockResolvedValue([{ commentId: '68d000000000000000000001', emoji: '👍' }]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getReplies('68d0000000000000000000c1', undefined, 20, 'user-1');

    expect((result.items[0] as any).isLikedByMe).toBe(true);
  });
});

describe('PostCommentService — le détail des réactions d un commentaire (#24713)', () => {
  // `likeCount` est le TOTAL de toutes les réactions : un client qui affiche
  // quatre emojis doit pouvoir dire combien chacun en a reçu. La colonne
  // `reactionSummary` (emoji → compte) est déjà tenue à l'écriture ; ce témoin
  // assert sur la REQUÊTE (projection) ET sur la valeur servie.

  it('demande et sert reactionSummary sur les commentaires', async () => {
    mockPostCommentFindMany.mockResolvedValue([
      { ...makeComment('68d0000000000000000000d1'), reactionSummary: { '❤️': 2, '👍': 1 } },
    ]);
    mockCommentReactionFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    const args = mockPostCommentFindMany.mock.calls[0][0] as { select: Record<string, unknown> };
    expect(args.select.reactionSummary).toBe(true);
    expect(result.items[0]).toHaveProperty('reactionSummary', { '❤️': 2, '👍': 1 });
  });

  it('demande et sert reactionSummary sur les RÉPONSES', async () => {
    mockPostCommentFindMany.mockResolvedValue([
      { ...makeComment('68d0000000000000000000d2'), reactionSummary: { '🤣': 3 } },
    ]);
    mockCommentReactionFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma);
    const result = await service.getReplies('68d0000000000000000000c1', undefined, 20, 'user-1');

    const args = mockPostCommentFindMany.mock.calls[0][0] as { select: Record<string, unknown> };
    expect(args.select.reactionSummary).toBe(true);
    expect(result.items[0]).toHaveProperty('reactionSummary', { '🤣': 3 });
  });
});

describe('PostCommentService.getComments', () => {
  it('returns currentUserReactions: [] when the user has not reacted to any comment', async () => {
    const comment = makeComment('68d0000000000000000000c1');
    mockPostCommentFindMany.mockResolvedValue([comment]);
    mockCommentReactionFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect(result.items).toHaveLength(1);
    expect(result.items[0].currentUserReactions).toEqual([]);
  });

  it('returns currentUserReactions: ["❤️"] when the user reacted with that emoji', async () => {
    const comment = makeComment('c-2');
    mockPostCommentFindMany.mockResolvedValue([comment]);
    mockCommentReactionFindMany.mockResolvedValue([makeReactionRow('c-2', '❤️')]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect(result.items[0].currentUserReactions).toEqual(['❤️']);
  });

  it('returns currentUserReactions: ["❤️", "🔥"] for multi-emoji reactions', async () => {
    const comment = makeComment('c-3');
    mockPostCommentFindMany.mockResolvedValue([comment]);
    mockCommentReactionFindMany.mockResolvedValue([
      makeReactionRow('c-3', '❤️'),
      makeReactionRow('c-3', '🔥'),
    ]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect(result.items[0].currentUserReactions).toEqual(['❤️', '🔥']);
  });

  it('returns currentUserReactions: [] for all items when currentUserId is undefined (anonymous)', async () => {
    const comments = [makeComment('c-4'), makeComment('c-5')];
    mockPostCommentFindMany.mockResolvedValue(comments);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, undefined);

    for (const item of result.items) {
      expect(item.currentUserReactions).toEqual([]);
    }
    expect(mockCommentReactionFindMany).not.toHaveBeenCalled();
  });

  it('does not call commentReaction.findMany when there are no comments', async () => {
    mockPostCommentFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    expect(result.items).toHaveLength(0);
    expect(mockCommentReactionFindMany).not.toHaveBeenCalled();
  });

  it('correctly assigns reactions to different comments', async () => {
    const comments = [makeComment('c-6'), makeComment('c-7')];
    mockPostCommentFindMany.mockResolvedValue(comments);
    mockCommentReactionFindMany.mockResolvedValue([
      makeReactionRow('c-6', '👍'),
      makeReactionRow('c-7', '🔥'),
      makeReactionRow('c-7', '❤️'),
    ]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getComments('post-1', undefined, 20, 'user-1');

    const c6 = result.items.find((i) => i.id === 'c-6');
    const c7 = result.items.find((i) => i.id === 'c-7');
    expect(c6?.currentUserReactions).toEqual(['👍']);
    expect(c7?.currentUserReactions).toEqual(['🔥', '❤️']);
  });
});

// ---------------------------------------------------------------------------
// getReplies — currentUserReactions enrichment (same five cases)
// ---------------------------------------------------------------------------

describe('PostCommentService.getReplies', () => {
  it('returns currentUserReactions: [] when the user has not reacted to any reply', async () => {
    const reply = makeComment('68d000000000000000000001');
    mockPostCommentFindMany.mockResolvedValue([reply]);
    mockCommentReactionFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, 'user-1');

    expect(result.items[0].currentUserReactions).toEqual([]);
  });

  it('returns currentUserReactions: ["❤️"] when the user reacted with that emoji', async () => {
    const reply = makeComment('68d000000000000000000002');
    mockPostCommentFindMany.mockResolvedValue([reply]);
    mockCommentReactionFindMany.mockResolvedValue([makeReactionRow('68d000000000000000000002', '❤️')]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, 'user-1');

    expect(result.items[0].currentUserReactions).toEqual(['❤️']);
  });

  it('returns currentUserReactions: ["❤️", "🔥"] for multi-emoji reactions', async () => {
    const reply = makeComment('r-3');
    mockPostCommentFindMany.mockResolvedValue([reply]);
    mockCommentReactionFindMany.mockResolvedValue([
      makeReactionRow('r-3', '❤️'),
      makeReactionRow('r-3', '🔥'),
    ]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, 'user-1');

    expect(result.items[0].currentUserReactions).toEqual(['❤️', '🔥']);
  });

  it('returns currentUserReactions: [] for all items when currentUserId is undefined (anonymous)', async () => {
    const replies = [makeComment('r-4'), makeComment('r-5')];
    mockPostCommentFindMany.mockResolvedValue(replies);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, undefined);

    for (const item of result.items) {
      expect(item.currentUserReactions).toEqual([]);
    }
    expect(mockCommentReactionFindMany).not.toHaveBeenCalled();
  });

  it('does not call commentReaction.findMany when there are no replies', async () => {
    mockPostCommentFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, 'user-1');

    expect(result.items).toHaveLength(0);
    expect(mockCommentReactionFindMany).not.toHaveBeenCalled();
  });

  it('correctly assigns reactions to different replies', async () => {
    const replies = [makeComment('r-6'), makeComment('r-7')];
    mockPostCommentFindMany.mockResolvedValue(replies);
    mockCommentReactionFindMany.mockResolvedValue([
      makeReactionRow('r-6', '👍'),
      makeReactionRow('r-7', '🔥'),
    ]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const result = await service.getReplies('parent-1', undefined, 20, 'user-1');

    const r6 = result.items.find((i) => i.id === 'r-6');
    const r7 = result.items.find((i) => i.id === 'r-7');
    expect(r6?.currentUserReactions).toEqual(['👍']);
    expect(r7?.currentUserReactions).toEqual(['🔥']);
  });
});

// ---------------------------------------------------------------------------
// getReplies — cursor advances forward (asc ordering)
//
// Regression: replies order ASCENDING but the cursor predicate used `lt`
// (descending semantics), so page 2 walked BACKWARD — re-yielding already-shown
// replies and permanently dropping the newer ones. The comparator must be `gt`.
// ---------------------------------------------------------------------------
describe('PostCommentService.getReplies — pagination', () => {
  it('sélectionne les réponses APRÈS le curseur (gt) pour un ordre ascendant', async () => {
    mockPostCommentFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const cursor = encodeCursor(new Date('2025-01-01T10:01:00Z'), '68d000000000000000000002');
    await service.getReplies('parent-1', cursor, 2, 'user-1');

    const where = mockPostCommentFindMany.mock.calls[0][0].where;
    const orderBy = mockPostCommentFindMany.mock.calls[0][0].orderBy;

    // L'ordre est ascendant …
    expect(orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    // … donc le curseur DOIT avancer avec `gt`, jamais `lt`.
    const serialized = JSON.stringify(where.OR);
    expect(serialized).toContain('gt');
    expect(serialized).not.toContain('lt');
    expect(where.OR[0].createdAt.gt).toEqual(new Date('2025-01-01T10:01:00Z'));
    expect(where.OR[1].id.gt).toBe('68d000000000000000000002');
  });

  it('conserve le filtre parentId à côté du curseur', async () => {
    mockPostCommentFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const cursor = encodeCursor(new Date('2025-01-01T00:00:00Z'), '68d000000000000000000001');
    await service.getReplies('parent-9', cursor, 20, 'user-1');

    const where = mockPostCommentFindMany.mock.calls[0][0].where;
    expect(where.parentId).toBe('parent-9');
    expect(Array.isArray(where.OR)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// getComments — top-level filter survives pagination
//
// Regression: when a cursor was present, `where.OR = [cursor clauses]` clobbered
// the `OR: [{parentId:null},{parentId:{isSet:false}}]` top-level guard, so page
// 2+ leaked replies (parentId set) into the top-level comment list.
// ---------------------------------------------------------------------------
describe('PostCommentService.getComments — pagination', () => {
  it('garde le filtre parentId (niveau 1 only) même avec un curseur', async () => {
    mockPostCommentFindMany.mockResolvedValue([]);

    const service = new PostCommentService(mockPrisma as PrismaClient);
    const cursor = encodeCursor(new Date('2025-01-01T00:00:00Z'), '68d0000000000000000000c1');
    await service.getComments('post-1', cursor, 20, 'user-1');

    const where = mockPostCommentFindMany.mock.calls[0][0].where;
    expect(where.postId).toBe('post-1');
    // Le filtre parentId DOIT survivre à la pagination (était écrasé par where.OR).
    expect(JSON.stringify(where.AND)).toContain('parentId');
    // Le curseur est une clause AND distincte, pas un remplacement.
    expect(Array.isArray(where.AND)).toBe(true);
    expect(where.AND.length).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// addComment — single-media attachment (reuses PostMedia via commentId FK)
// ---------------------------------------------------------------------------
//
// Les témoins de ce bloc vivent désormais dans
// `PostCommentService.addCommentMedia.test.ts` (budget de taille des suites,
// #4531) : `noopTrackingLinks` reste ici, partagé avec `likeComment` et
// `updateComment` plus bas.

const noopTrackingLinks = {
  collectContentTrackingLinks: jest.fn().mockResolvedValue([]),
} as any;

// Le retrait vit dans `PostCommentService.deleteComment.test.ts` (même budget).

// ---------------------------------------------------------------------------
// likeComment — max-1-reaction-per-user invariant (REST/socket parity)
// ---------------------------------------------------------------------------

describe('PostCommentService.likeComment', () => {
  const wireCounters = () => {
    (mockPrisma as any).$runCommandRaw = jest.fn(async () => ({ ok: 1 }));
    (mockPrisma.postComment.findUnique as jest.Mock).mockResolvedValue({
      id: '68d0000000000000000000c1', postId: 'post-1', authorId: 'author-1', content: 'Hello',
      likeCount: 1, reactionSummary: {},
    });
  };

  it('returns null when the comment does not exist', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue(null);
    const service = new PostCommentService(mockPrisma as PrismaClient, noopTrackingLinks);

    const result = await service.likeComment('missing', 'u-1', '❤️');

    expect(result).toBeNull();
    expect(mockPrisma.commentReaction.create as jest.Mock).not.toHaveBeenCalled();
  });

  // Ce témoin affirmait l'INVERSE, sous un nom qui invoquait la « parity with
  // socket » : il assérait la purge `emoji: { not }` alors que le chemin socket
  // EMPILE. Un témoin qui grave un défaut le rend indéboulonnable — la session
  // suivante lit une assertion verte et conclut que la règle est voulue.
  it('empile un second emoji sans toucher au premier — la VRAIE parité avec le socket', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue({ id: '68d0000000000000000000c1' });
    (mockPrisma.commentReaction.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
    (mockPrisma.commentReaction.create as jest.Mock).mockResolvedValue({ id: 'r-1' });
    wireCounters();
    const service = new PostCommentService(mockPrisma as PrismaClient, noopTrackingLinks);

    await service.likeComment('68d0000000000000000000c1', 'u-1', '👍');

    expect(mockPrisma.commentReaction.deleteMany as jest.Mock).not.toHaveBeenCalled();
    expect(mockPrisma.commentReaction.create as jest.Mock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { commentId: '68d0000000000000000000c1', userId: 'u-1', emoji: '👍' } }),
    );
  });

  it('stays idempotent for a repeated same-emoji like (safe REST fallback of the socket)', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue({ id: '68d0000000000000000000c1' });
    (mockPrisma.commentReaction.findFirst as jest.Mock).mockResolvedValue({ id: 'r-0' });
    wireCounters();
    const service = new PostCommentService(mockPrisma as PrismaClient, noopTrackingLinks);

    const result = await service.likeComment('68d0000000000000000000c1', 'u-1', '❤️');

    expect(result).toMatchObject({ id: '68d0000000000000000000c1', likeCount: 1 });
    expect(mockPrisma.commentReaction.deleteMany as jest.Mock).not.toHaveBeenCalled();
    expect(mockPrisma.commentReaction.create as jest.Mock).not.toHaveBeenCalled();
    expect((mockPrisma as any).$runCommandRaw).not.toHaveBeenCalled();
  });

  it('le même like écrit par le socket au même instant : un succès, sans second compte', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue({ id: '68d0000000000000000000c1' });
    (mockPrisma.commentReaction.create as jest.Mock).mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    wireCounters();
    const service = new PostCommentService(mockPrisma as PrismaClient, noopTrackingLinks);

    await expect(service.likeComment('68d0000000000000000000c1', 'u-1', '❤️')).resolves.toMatchObject({ likeCount: 1 });

    expect(reactionCounterWritesOf((mockPrisma as any).$runCommandRaw).map(({ by }) => by)).toEqual([1, -1]);
  });
});

// ---------------------------------------------------------------------------
// updateComment — édition par l'auteur (contenu / effets visuels)
// ---------------------------------------------------------------------------

describe('PostCommentService.updateComment', () => {
  const COMMENT_ID = 'comment-edit-1';
  const AUTHOR_ID = 'author-1';

  const setupUpdate = () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue({
      id: COMMENT_ID, postId: 'post-1', authorId: AUTHOR_ID, content: 'Ancien texte',
    });
    (mockPrisma.postComment.update as jest.Mock).mockResolvedValue({
      ...makeComment(COMMENT_ID), content: 'Nouveau texte',
    });
    (mockPrisma as any).postMedia = {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    };
    return new PostCommentService(mockPrisma as PrismaClient);
  };

  it('rejette EMPTY_CONTENT quand un commentaire texte est édité vers du blanc', async () => {
    const service = setupUpdate();

    await expect(service.updateComment(COMMENT_ID, AUTHOR_ID, { content: '   ' }))
      .rejects.toThrow('EMPTY_CONTENT');
    expect(mockPrisma.postComment.update as jest.Mock).not.toHaveBeenCalled();
  });

  it('accepte un contenu blanc pour un commentaire à média (retrait de légende)', async () => {
    const service = setupUpdate();
    ((mockPrisma as any).postMedia.count as jest.Mock).mockResolvedValue(1);

    const result = await service.updateComment(COMMENT_ID, AUTHOR_ID, { content: '' });

    expect(result?.contentChanged).toBe(true);
    expect(mockPrisma.postComment.update as jest.Mock).toHaveBeenCalled();
  });

  it('marque isEdited et purge les traductions quand le contenu change', async () => {
    const service = setupUpdate();

    const result = await service.updateComment(COMMENT_ID, AUTHOR_ID, { content: 'Nouveau texte' });

    const data = (mockPrisma.postComment.update as jest.Mock).mock.calls[0][0].data;
    expect(data.isEdited).toBe(true);
    expect(data.content).toBe('Nouveau texte');
    // Les traductions stockées décrivent l'ANCIEN texte — les garder les
    // servirait indéfiniment (les gardes de cache bloquent la régénération).
    expect(data.translations).toEqual({});
    // La langue d'origine décrivait aussi l'ANCIEN texte : purge → le pipeline
    // de retraduction redétecte celle du nouveau contenu.
    expect(data.originalLanguage).toBeNull();
    expect(result?.contentChanged).toBe(true);
  });

  it('un changement d effets seuls conserve traductions, langue et isEdited', async () => {
    const service = setupUpdate();

    const result = await service.updateComment(COMMENT_ID, AUTHOR_ID, { effectFlags: 65536 });

    const data = (mockPrisma.postComment.update as jest.Mock).mock.calls[0][0].data;
    expect(data.effectFlags).toBe(65536);
    expect(data.translations).toBeUndefined();
    expect(data.originalLanguage).toBeUndefined();
    expect(data.isEdited).toBeUndefined();
    expect(result?.contentChanged).toBe(false);
  });

  it('un contenu identique ne purge pas les traductions ni ne marque isEdited', async () => {
    const service = setupUpdate();

    await service.updateComment(COMMENT_ID, AUTHOR_ID, { content: 'Ancien texte', effectFlags: 0 });

    const data = (mockPrisma.postComment.update as jest.Mock).mock.calls[0][0].data;
    expect(data.translations).toBeUndefined();
    expect(data.originalLanguage).toBeUndefined();
    expect(data.isEdited).toBeUndefined();
  });

  it('rejette un non-auteur avec FORBIDDEN', async () => {
    const service = setupUpdate();

    await expect(service.updateComment(COMMENT_ID, 'intruder', { content: 'Pirate' }))
      .rejects.toThrow('FORBIDDEN');
    expect(mockPrisma.postComment.update as jest.Mock).not.toHaveBeenCalled();
  });

  it('retourne null pour un commentaire introuvable ou supprimé', async () => {
    const service = setupUpdate();
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(service.updateComment(COMMENT_ID, AUTHOR_ID, { content: 'x' })).resolves.toBeNull();
  });

  it('filtre le commentaire vivant par deletedAt NOT_DELETED (champ absent sur Mongo)', async () => {
    const service = setupUpdate();

    await service.updateComment(COMMENT_ID, AUTHOR_ID, { content: 'x' });

    const where = (mockPrisma.postComment.findFirst as jest.Mock).mock.calls[0][0].where;
    expect(where.deletedAt).toEqual({ isSet: false });
  });
});

// ---------------------------------------------------------------------------
// getCommentAsUpdateResult — relecture au format updateComment (rejeu PATCH)
// ---------------------------------------------------------------------------

describe('PostCommentService.getCommentAsUpdateResult', () => {
  it('retourne author + media + postId au même format que updateComment', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue({
      ...makeComment('comment-replay-1'),
      postId: 'post-1',
    });
    (mockPrisma as any).postMedia = {
      findMany: jest.fn().mockResolvedValue([{ id: 'media-1' }]),
    };
    const service = new PostCommentService(mockPrisma as PrismaClient);

    const result = await service.getCommentAsUpdateResult('comment-replay-1');

    expect(result?.postId).toBe('post-1');
    expect(result?.contentChanged).toBe(false);
    expect(result?.media).toEqual([{ id: 'media-1' }]);
    const query = (mockPrisma.postComment.findFirst as jest.Mock).mock.calls[0][0];
    expect(query.where.deletedAt).toEqual({ isSet: false });
    expect(query.select.author).toBeDefined();
    expect(query.select.isEdited).toBe(true);
  });

  it('retourne null pour un commentaire supprimé/introuvable', async () => {
    (mockPrisma.postComment.findFirst as jest.Mock).mockResolvedValue(null);
    const service = new PostCommentService(mockPrisma as PrismaClient);

    await expect(service.getCommentAsUpdateResult('gone')).resolves.toBeNull();
  });
});
