import type { PostComment } from '@/lib/api/publication-comments';

/**
 * **LES QUATRE RÉACTIONS D'UN COMMENTAIRE** (#24720, #24746) — miroir de
 * `CommentQuickReactions` / `CommentHeartLedger` (iOS, #24713). Le cœur
 * reste premier : c'est le « j'aime » que connaissent tous les clients publiés
 * et le repli REST (`LikeSchema.emoji` vaut `'❤️'` par défaut).
 *
 * **CE QUI VOYAGE EST L'EMOJI, CE QUI SE DESSINE EST UN GLYPHE** (directive
 * porteur du 2026-12-19) : ce module ne parle que d'emojis, le dessin vit
 * dans `comment-reaction-bar.tsx`. Aucun contrat ne change.
 *
 * **UN COMPTE PAR EMOJI** se lit dans `reactionSummary` ; sans résumé servi
 * (ancienne passerelle, ancien cache), le total se lit en CŒURS — ce que la
 * rangée montrait avant que le résumé existe, exactement comme iOS
 * (`FeedComment.reactionCount(of:)`).
 */
export const COMMENT_HEART = '❤️';
export const COMMENT_QUICK_REACTIONS: readonly string[] = [COMMENT_HEART, '🤣', '👍', '😐'];

/**
 * **CE QUE LA RANGÉE N'OFFRE PLUS MAIS MONTRE ENCORE** (#25961) — 😐 « Bof »
 * a pris la place de 👎. Un 👎 déjà posé, ou envoyé par un client publié, garde
 * son compte et se retire ; il n'est jamais converti, ce serait changer l'avis
 * de son auteur.
 */
export const COMMENT_RETIRED_REACTIONS: readonly string[] = ['👎'];

export type CommentReactionEntry = { readonly emoji: string; readonly count: number; readonly isMine: boolean };

type Summary = Readonly<Record<string, number>>;

const countOf = (value: number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

const servedSummary = (comment: PostComment): Summary | undefined =>
  comment.reactionSummary !== null && typeof comment.reactionSummary === 'object' ? comment.reactionSummary : undefined;

/** Le résumé à partir duquel on écrit : le servi, sinon le total lu en cœurs. */
const baseSummary = (comment: PostComment): Summary => {
  const served = servedSummary(comment);
  if (served !== undefined) return served;
  const total = countOf(comment.likeCount);
  return total > 0 ? { [COMMENT_HEART]: total } : {};
};

const totalOf = (summary: Summary): number => Object.values(summary).reduce((sum, count) => sum + countOf(count), 0);

const withCount = (summary: Summary, emoji: string, count: number): Summary => {
  const { [emoji]: _dropped, ...rest } = summary;
  return count > 0 ? { ...rest, [emoji]: count } : rest;
};

export function commentReactionCount(comment: PostComment, emoji: string): number {
  const served = servedSummary(comment);
  if (served === undefined) return emoji === COMMENT_HEART ? countOf(comment.likeCount) : 0;
  return countOf(served[emoji]);
}

/** Mes réactions : `currentUserReactions`, sinon `isLikedByMe` lu comme le cœur. */
export function commentReactionsMine(comment: PostComment): readonly string[] {
  if (Array.isArray(comment.currentUserReactions)) return comment.currentUserReactions;
  return comment.isLikedByMe === true ? [COMMENT_HEART] : [];
}

export function commentReactionTally(comment: PostComment): readonly CommentReactionEntry[] {
  const mine = commentReactionsMine(comment);
  const entryOf = (emoji: string): CommentReactionEntry => ({ emoji, count: commentReactionCount(comment, emoji), isMine: mine.includes(emoji) });
  const stillPosted = COMMENT_RETIRED_REACTIONS.map(entryOf).filter((entry) => entry.count > 0 || entry.isMine);
  return [...COMMENT_QUICK_REACTIONS.map(entryOf), ...stillPosted];
}

const withMine = (comment: PostComment, emoji: string, on: boolean): Pick<PostComment, 'currentUserReactions' | 'isLikedByMe'> => {
  const others = commentReactionsMine(comment).filter((e) => e !== emoji);
  const currentUserReactions = on ? [...others, emoji] : others;
  return { currentUserReactions, isLikedByMe: currentUserReactions.length > 0 };
};

/**
 * LA RANGÉE QUE LE TAP VEUT VOIR — IDEMPOTENTE, jamais différentielle (même
 * loi que `likeTarget`, `comment-gestures.ts`) : si la direction est déjà
 * appliquée, la rangée est rendue telle quelle, et un rejeu ne compte pas deux
 * fois.
 */
export function withCommentReaction(comment: PostComment, emoji: string, on: boolean): PostComment {
  if (commentReactionsMine(comment).includes(emoji) === on) return comment;
  const base = baseSummary(comment);
  const reactionSummary = withCount(base, emoji, countOf(base[emoji]) + (on ? 1 : -1));
  return { ...comment, ...withMine(comment, emoji, on), reactionSummary, likeCount: totalOf(reactionSummary) };
}

/**
 * La réponse REST (`{ likeCount, reactionSummary }`) : ABSOLUE, elle remplace
 * l'estimation ; ma marque reste. Une réponse SANS résumé (ancienne
 * passerelle) ne porte que le total : son écart va à l'emoji touché, comme
 * pour `comment:liked` — sinon le compte peint resterait l'estimation.
 */
export function withServedReactions(
  comment: PostComment,
  served: { readonly likeCount: number; readonly reactionSummary?: Summary | null | undefined },
  emoji: string,
): PostComment {
  const summary = served.reactionSummary;
  if (summary === null || typeof summary !== 'object') return withReactionTotal(comment, { emoji, likeCount: served.likeCount });
  return { ...comment, likeCount: countOf(served.likeCount), reactionSummary: summary };
}

/**
 * L'AGRÉGAT D'UN EMOJI (`comment:reaction-added` / `-removed`) : son compte
 * est ABSOLU et remplace le nôtre, le total se recompose. Ma marque ne bouge
 * que pour MON geste (`mine` posé par l'appelant, qui connaît l'acteur et le
 * sens) — le geste d'un autre ne remplit jamais la mienne.
 */
export function withReactionAggregate(
  comment: PostComment,
  aggregate: { readonly emoji: string; readonly count: number; readonly mine?: boolean },
): PostComment {
  const reactionSummary = withCount(baseSummary(comment), aggregate.emoji, countOf(aggregate.count));
  return {
    ...comment,
    reactionSummary,
    likeCount: totalOf(reactionSummary),
    ...(aggregate.mine === undefined ? {} : withMine(comment, aggregate.emoji, aggregate.mine)),
  };
}

/**
 * LE RETOUR EXACT D'UN REFUS : l'emoji refusé reprend le compte et la marque
 * qu'il avait dans `before`, et RIEN d'autre ne bouge — un autre emoji posé
 * entre le tap et le refus reste posé.
 */
export function withReactionOf(current: PostComment, before: PostComment, emoji: string): PostComment {
  const reactionSummary = withCount(baseSummary(current), emoji, commentReactionCount(before, emoji));
  return {
    ...current,
    ...withMine(current, emoji, commentReactionsMine(before).includes(emoji)),
    reactionSummary,
    likeCount: totalOf(reactionSummary),
  };
}

/**
 * LE TOTAL SERVI (`comment:liked` / `comment:unliked`, chemin REST) : la
 * passerelle n'y diffuse que le TOTAL et l'emoji touché. L'ÉCART au total
 * tenu va donc à cet emoji — et l'écho de mon propre geste, déjà compté par
 * l'optimiste, rend un écart nul : rien ne bouge deux fois. Le total servi
 * fait foi.
 */
export function withReactionTotal(
  comment: PostComment,
  event: { readonly emoji: string; readonly likeCount: number; readonly mine?: boolean },
): PostComment {
  const delta = countOf(event.likeCount) - countOf(comment.likeCount);
  const reactionSummary = withCount(baseSummary(comment), event.emoji, Math.max(0, commentReactionCount(comment, event.emoji) + delta));
  return {
    ...comment,
    reactionSummary,
    likeCount: countOf(event.likeCount),
    ...(event.mine === undefined ? {} : withMine(comment, event.emoji, event.mine)),
  };
}
