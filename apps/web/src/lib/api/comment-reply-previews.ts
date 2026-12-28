import { notifyManager, type QueryClient, type QueryKey } from '@tanstack/react-query';

import { awaitsSending, commentRepliesQueryKey } from './comment-replies';
import type { CommentInfiniteData, CommentPage, PostComment } from './publication-comments';
import { rereadWhole } from './whole-reads';

/**
 * **LES PREMIÈRES RÉPONSES ARRIVENT AVEC LA PAGE DE COMMENTAIRES** (#26655) — `?replies=2` joint à chaque racine
 * `repliesPreview: { items, hasMore, nextCursor }`, la première page de son fil. Miroir de
 * `CommentThreadViewModel+ReplyPreviews.swift` et de `CommentRepliesReader.kt`.
 *
 * L'aperçu AMORCE la caisse des réponses de la racine au lieu de rester sur elle : le temps réel, l'envoi et les gestes
 * écrivent déjà dans cette caisse, une seconde copie leur échapperait.
 *
 * Un aperçu VIDE est une réponse (toutes les réponses sont masquées à ce lecteur). Un aperçu ABSENT n'en est pas une :
 * racine sans réponse, passerelle d'avant ou budget d'aperçus atteint. Le fil se lit alors au dépliage.
 */
export const REPLIES_PER_ROOT = 2;

export type ServedReplies = { readonly rootId: string; readonly head: CommentPage | null };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;

const isServedReply = (value: unknown): value is PostComment => isRecord(value) && typeof value.id === 'string';

const headOf = (preview: unknown): CommentPage | null => {
  if (!isRecord(preview) || !Array.isArray(preview.items)) return null;
  const { nextCursor } = preview;
  return {
    comments: preview.items.filter(isServedReply),
    pagination: { limit: REPLIES_PER_ROOT, hasMore: preview.hasMore === true, nextCursor: typeof nextCursor === 'string' ? nextCursor : null },
    preview: 'head',
  };
};

/** Les racines sans leur aperçu, et ce que la page dit du fil de chacune. */
export function splitServedReplies(roots: readonly (PostComment & { readonly repliesPreview?: unknown })[]): {
  readonly comments: readonly PostComment[];
  readonly replies: readonly ServedReplies[];
} {
  return {
    comments: roots.map(({ repliesPreview: _preview, ...comment }) => comment),
    replies: roots.map(({ id, repliesPreview }) => ({ rootId: id, head: headOf(repliesPreview) })),
  };
}

/**
 * L'aperçu neuf, puis ce qu'il ne dit pas : une réponse en attente d'envoi, et celles déjà lues au-delà de sa fin. Un fil
 * lu sur plusieurs pages garde ses pages : le déplier les relit toutes, l'écran ne perd aucune ligne.
 */
const underHead = (head: CommentPage, held: CommentInfiniteData | undefined): CommentInfiniteData => {
  const served = new Set(head.comments.map(({ id }) => id));
  const end = Date.parse(head.comments.at(-1)?.createdAt ?? '');
  const goesOn = head.pagination.hasMore;
  const stays = ({ id, createdAt, pending }: PostComment): boolean => !served.has(id) && (pending === true || (goesOn && !(Date.parse(createdAt) < end)));
  const kept = (held?.pages ?? []).map((page) => ({ ...page, comments: page.comments.filter(stays) }));
  const below = goesOn ? kept.slice(1) : [];
  const under = (goesOn ? kept.slice(0, 1) : kept).flatMap(({ comments }) => comments);
  return {
    pages: [{ ...head, comments: [...head.comments, ...under] }, ...below],
    pageParams: [undefined, ...(held?.pageParams ?? []).slice(1, below.length + 1)],
  };
};

/**
 * Range ce que la page dit de chaque fil. Un fil DÉPLIÉ se lit lui-même, et un fil écrit depuis le départ de la page
 * (`startedAt` : une réponse supprimée, reçue, envoyée) en sait plus qu'elle : la page n'y touche pas. Un fil replié
 * prend l'aperçu neuf ; si la page n'en porte plus, il revient à sa lecture au dépliage plutôt que de montrer un aperçu
 * que plus rien ne rafraîchit.
 */
export function adoptServedReplies(
  queryClient: QueryClient,
  { postId, replies, startedAt }: { readonly postId: string; readonly replies: readonly ServedReplies[]; readonly startedAt: number },
): void {
  notifyManager.batch(() =>
    replies.forEach(({ rootId, head }) => {
      const queryKey = commentRepliesQueryKey(postId, rootId);
      const query = queryClient.getQueryCache().find<CommentInfiniteData>({ queryKey, exact: true });
      if (query !== undefined && (query.isActive() || query.state.dataUpdatedAt > startedAt)) return;
      const held = query?.state.data;
      if (head !== null) queryClient.setQueryData<CommentInfiniteData>(queryKey, underHead(head, held));
      else if (held?.pages[0]?.preview !== undefined && !awaitsSending(held)) void queryClient.resetQueries({ queryKey, exact: true });
    }),
  );
}

/**
 * Relit la caisse d'une rangée. Un fil REPLIÉ ne se lit pas lui-même : les réponses qu'on y voit viennent de la page de
 * commentaires, c'est donc `page` qui se relit et qui les rafraîchit.
 */
export function rereadCommentRows(queryClient: QueryClient, { rows, page }: { readonly rows: QueryKey; readonly page: QueryKey }): Promise<void> {
  const readsItself = queryClient.getQueryCache().find({ queryKey: rows, exact: true })?.isActive() === true;
  return rereadWhole(queryClient, { queryKey: readsItself ? rows : page });
}
