import { describe, expect, test } from 'bun:test';

import type { PostComment } from '@/lib/api/publication-comments';

import {
  COMMENT_HEART,
  COMMENT_QUICK_REACTIONS,
  commentReactionCount,
  commentReactionTally,
  commentReactionsMine,
  withCommentReaction,
  withReactionAggregate,
  withReactionOf,
  withReactionTotal,
  withServedReactions,
} from './comment-reactions';

/**
 * LES QUATRE RÉACTIONS D'UN COMMENTAIRE (#24720, #24746) — miroir de
 * `CommentHeartLedger` / `CommentReactionTally` (iOS, #24713) : l'ordre de la
 * rangée, le compte par emoji lu dans `reactionSummary`, l'état « la mienne »
 * lu dans `currentUserReactions`, et le basculement optimiste IDEMPOTENT.
 */

const comment = (overrides: Partial<PostComment> = {}): PostComment => ({
  id: 'c-1',
  content: 'Bravo',
  createdAt: '2026-12-19T09:00:00.000Z',
  author: { id: 'u-awa', username: 'awa', displayName: 'Awa' },
  ...overrides,
});

describe('les quatre réactions, dans l’ordre de la rangée', () => {
  test('le cœur d’abord, puis 🤣 👍 😐 — le cœur reste le « j’aime » des clients publiés', () => {
    expect(COMMENT_QUICK_REACTIONS).toEqual(['❤️', '🤣', '👍', '😐']);
    expect(COMMENT_HEART).toBe('❤️');
  });
});

describe('le compte par emoji', () => {
  test('lu dans `reactionSummary` quand la passerelle le sert', () => {
    const c = comment({ likeCount: 5, reactionSummary: { '❤️': 2, '🤣': 3 } });
    expect(COMMENT_QUICK_REACTIONS.map((emoji) => commentReactionCount(c, emoji))).toEqual([2, 3, 0, 0]);
  });

  test('sans résumé servi (ancienne passerelle, ancien cache), le total se lit en cœurs', () => {
    const c = comment({ likeCount: 4 });
    expect(COMMENT_QUICK_REACTIONS.map((emoji) => commentReactionCount(c, emoji))).toEqual([4, 0, 0, 0]);
  });
});

describe('« la mienne »', () => {
  test('lue dans `currentUserReactions`', () => {
    expect(commentReactionsMine(comment({ currentUserReactions: ['👍'], isLikedByMe: true }))).toEqual(['👍']);
  });

  test('sans liste servie, `isLikedByMe` se lit comme le cœur', () => {
    expect(commentReactionsMine(comment({ isLikedByMe: true }))).toEqual(['❤️']);
    expect(commentReactionsMine(comment({}))).toEqual([]);
  });
});

describe('la rangée dessinée', () => {
  test('quatre entrées, chacune avec son compte et son état', () => {
    const c = comment({ likeCount: 3, reactionSummary: { '❤️': 1, '😐': 2 }, currentUserReactions: ['😐'] });
    expect(commentReactionTally(c)).toEqual([
      { emoji: '❤️', count: 1, isMine: false },
      { emoji: '🤣', count: 0, isMine: false },
      { emoji: '👍', count: 0, isMine: false },
      { emoji: '😐', count: 2, isMine: true },
    ]);
  });

  test('un 👎 déjà posé reste au bout de la rangée, avec son compte — jamais converti en 😐 (#25961)', () => {
    const c = comment({ likeCount: 2, reactionSummary: { '👎': 2 } });
    expect(commentReactionTally(c).slice(3)).toEqual([
      { emoji: '😐', count: 0, isMine: false },
      { emoji: '👎', count: 2, isMine: false },
    ]);
  });

  test('retirer le dernier 👎 le fait quitter la rangée (#25961)', () => {
    const c = comment({ likeCount: 1, reactionSummary: { '👎': 1 }, currentUserReactions: ['👎'] });
    expect(commentReactionTally(c).at(-1)).toEqual({ emoji: '👎', count: 1, isMine: true });
    expect(commentReactionTally(withCommentReaction(c, '👎', false)).map((entry) => entry.emoji)).toEqual([...COMMENT_QUICK_REACTIONS]);
  });
});

describe('le basculement optimiste', () => {
  test('poser 🤣 monte SON compte, le total, et la marque', () => {
    const before = comment({ likeCount: 1, reactionSummary: { '❤️': 1 }, currentUserReactions: [], isLikedByMe: false });
    const after = withCommentReaction(before, '🤣', true);
    expect(after.reactionSummary).toEqual({ '❤️': 1, '🤣': 1 });
    expect(after.likeCount).toBe(2);
    expect(after.currentUserReactions).toEqual(['🤣']);
    expect(after.isLikedByMe).toBe(true);
  });

  test('retirer la dernière réaction efface sa clé et `isLikedByMe`', () => {
    const before = comment({ likeCount: 1, reactionSummary: { '👍': 1 }, currentUserReactions: ['👍'], isLikedByMe: true });
    const after = withCommentReaction(before, '👍', false);
    expect(after.reactionSummary).toEqual({});
    expect(after.likeCount).toBe(0);
    expect(after.currentUserReactions).toEqual([]);
    expect(after.isLikedByMe).toBe(false);
  });

  test('IDEMPOTENT : rejouer la même direction ne compte pas deux fois', () => {
    const once = withCommentReaction(comment({ likeCount: 0 }), '❤️', true);
    expect(withCommentReaction(once, '❤️', true)).toBe(once);
  });

  test('sans résumé servi, le cœur part du total — rien n’est inventé', () => {
    const after = withCommentReaction(comment({ likeCount: 3 }), '👍', true);
    expect(after.reactionSummary).toEqual({ '❤️': 3, '👍': 1 });
    expect(after.likeCount).toBe(4);
  });
});

describe('ce que la passerelle rend', () => {
  test('la réponse REST remplace le total et le résumé, la marque reste', () => {
    const optimistic = withCommentReaction(comment({ likeCount: 0 }), '🤣', true);
    const served = withServedReactions(optimistic, { likeCount: 7, reactionSummary: { '🤣': 4, '❤️': 3 } }, '🤣');
    expect(served.likeCount).toBe(7);
    expect(served.reactionSummary).toEqual({ '🤣': 4, '❤️': 3 });
    expect(served.currentUserReactions).toEqual(['🤣']);
  });

  test('une réponse sans résumé porte l’écart du total servi sur l’emoji touché', () => {
    const optimistic = withCommentReaction(comment({ likeCount: 4, reactionSummary: { '❤️': 4 } }), '❤️', true);
    const served = withServedReactions(optimistic, { likeCount: 6 }, '❤️');
    expect(served.likeCount).toBe(6);
    expect(served.reactionSummary).toEqual({ '❤️': 6 });
  });

  test('l’agrégat d’un emoji (socket) est ABSOLU : il remplace son compte et recompose le total', () => {
    const c = comment({ likeCount: 3, reactionSummary: { '❤️': 2, '👍': 1 } });
    const after = withReactionAggregate(c, { emoji: '👍', count: 4 });
    expect(after.reactionSummary).toEqual({ '❤️': 2, '👍': 4 });
    expect(after.likeCount).toBe(6);
  });

  test('l’agrégat de MON geste pose ou retire ma marque ; celui d’un autre n’y touche pas', () => {
    const c = comment({ likeCount: 0 });
    expect(withReactionAggregate(c, { emoji: '👎', count: 1, mine: true }).currentUserReactions).toEqual(['👎']);
    expect(withReactionAggregate(c, { emoji: '👎', count: 1 }).currentUserReactions).toBeUndefined();
  });
});

describe('le retour exact d’un refus', () => {
  test('ne rend QUE l’emoji refusé à son état d’avant — un autre emoji posé entre-temps reste', () => {
    const before = comment({ likeCount: 1, reactionSummary: { '❤️': 1 }, currentUserReactions: [], isLikedByMe: false });
    const both = withCommentReaction(withCommentReaction(before, '👍', true), '🤣', true);
    const rolled = withReactionOf(both, before, '👍');
    expect(rolled.reactionSummary).toEqual({ '❤️': 1, '🤣': 1 });
    expect(rolled.currentUserReactions).toEqual(['🤣']);
    expect(rolled.likeCount).toBe(2);
    expect(rolled.isLikedByMe).toBe(true);
  });
});

describe('le TOTAL servi par `comment:liked` / `comment:unliked`', () => {
  test('l’écart au total tenu va à l’emoji de l’événement', () => {
    const c = comment({ likeCount: 2, reactionSummary: { '❤️': 2 } });
    const after = withReactionTotal(c, { emoji: '👎', likeCount: 3 });
    expect(after.reactionSummary).toEqual({ '❤️': 2, '👎': 1 });
    expect(after.likeCount).toBe(3);
  });

  test('l’écho de mon geste déjà compté (écart nul) ne bouge aucun compte', () => {
    const optimistic = withCommentReaction(comment({ likeCount: 1, reactionSummary: { '❤️': 1 } }), '🤣', true);
    const echoed = withReactionTotal(optimistic, { emoji: '🤣', likeCount: 2, mine: true });
    expect(echoed.reactionSummary).toEqual({ '❤️': 1, '🤣': 1 });
    expect(echoed.currentUserReactions).toEqual(['🤣']);
  });

  test('un compte ne descend jamais sous zéro', () => {
    const after = withReactionTotal(comment({ likeCount: 3, reactionSummary: { '❤️': 3 } }), { emoji: '👍', likeCount: 1 });
    expect(after.reactionSummary).toEqual({ '❤️': 3 });
    expect(after.likeCount).toBe(1);
  });
});
