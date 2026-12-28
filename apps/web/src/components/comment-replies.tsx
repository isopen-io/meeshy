import { useId, useMemo, type CSSProperties } from 'react';

import { CommentRow, type CommentGestureHandlers } from '@/components/comment-row';
import { REPLIES_PER_ROOT } from '@/lib/api/comment-reply-previews';
import { onlyPreviewed } from '@/lib/api/comment-replies';
import { flattenCommentPages, type CommentInfiniteData, type PostComment } from '@/lib/api/publication-comments';
import { useCommentReplies } from '@/lib/api/query';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

/**
 * **LES RÉPONSES D'UN COMMENTAIRE, DÉPLIÉES SOUS LUI** (#8583) — miroir de
 * `ThreadedCommentSection.swift` réduit au dépliage : « Voir les réponses
 * (N) » les charge (`GET …/replies`, `comment-replies.ts`), « Masquer » les
 * replie. Chaque réponse est une `CommentRow` ENTIÈRE — mêmes gestes, même
 * glissé « répondre », mêmes effets, même Prisme : une réponse est un
 * commentaire, et une seconde rangée pour elle serait la jumelle divergente.
 *
 * **LE DÉPLIAGE EST TENU PAR L'HÔTE** (`comment-thread.tsx`) — c'est lui qui
 * sait qu'on vient de répondre à cette racine, et qui la déplie pour que la
 * réponse posée se VOIE. Un fil replié ne coûte aucune requête.
 *
 * **REPLIÉ, LE FIL MONTRE SES DEUX PREMIÈRES RÉPONSES** (#26655, comme iOS et
 * Android) quand la page de commentaires les a apportées
 * (`comment-reply-previews.ts`) ; « Voir plus de réponses » n'existe que s'il
 * en reste, et c'est lui qui lit le fil. Une passerelle d'avant n'apporte
 * rien : le fil garde son compte, et rien ne se montre avant le dépliage.
 *
 * Le compte annoncé est le plus grand de ce que la passerelle dit
 * (`replyCount`) et de ce que la caisse porte : une réponse qu'on vient de
 * poser compte avant que la passerelle l'ait confirmée. Un aperçu ENTIER fait
 * foi contre `replyCount`, qui compte aussi les réponses masquées au lecteur.
 */
export function CommentReplies({
  postId,
  parent,
  expanded,
  onToggle,
  language,
  preferredLanguages,
  locale,
  now,
  gestures,
}: {
  readonly postId: string;
  readonly parent: PostComment;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly language: InterfaceLanguage;
  readonly preferredLanguages: readonly string[];
  readonly locale: string;
  readonly now: Date;
  readonly gestures?: CommentGestureHandlers | undefined;
}) {
  const listId = useId();
  const query = useCommentReplies(postId, parent.id, { enabled: expanded && parent.pending !== true });
  const data = query.data as CommentInfiniteData | undefined;
  const replies = useMemo(() => flattenCommentPages(data), [data]);
  const presence = useLayerPresence(expanded ? true : null);

  const previewed = data?.pages[0]?.preview !== undefined;
  const first = previewed ? replies.slice(0, REPLIES_PER_ROOT) : [];
  const rest = replies.slice(first.length);
  const served = typeof parent.replyCount === 'number' && Number.isFinite(parent.replyCount) ? parent.replyCount : 0;
  const unread = onlyPreviewed(data);
  const whole = previewed && !unread && data?.pages.at(-1)?.pagination.hasMore !== true;
  const count = whole ? replies.length : Math.max(served, replies.length);
  if (parent.pending === true || count === 0) return null;

  const failed = (replies.length === 0 || unread) && query.isError && !query.isFetching;
  const readingMore = query.isFetchingNextPage || (unread && query.isFetching);
  const name = parent.author.displayName ?? parent.author.username ?? '';
  const listOf = (rows: readonly PostComment[]) =>
    rows.length === 0 ? null : (
      <ul data-comment-reply-list aria-label={translate(language, 'comments.replies.label', { name })} className="flex list-none flex-col">
        {rows.map((reply) => (
          <CommentRow
            key={reply.id}
            comment={reply}
            postId={postId}
            language={language}
            preferredLanguages={preferredLanguages}
            locale={locale}
            now={now}
            {...(gestures === undefined ? {} : { gestures })}
          />
        ))}
      </ul>
    );
  return (
    <div data-comment-replies={parent.id} className="flex flex-col" style={{ marginInlineStart: 44 }}>
      {listOf(first)}
      {count > first.length ? (
        <button
          type="button"
          data-comment-replies-toggle
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
          className="self-start rounded-chip px-2 text-check font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, marginInlineStart: -8, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
        >
          {expanded
            ? translate(language, 'comments.replies.hide')
            : first.length > 0
              ? translate(language, 'comments.replies.more')
              : translate(language, 'comments.replies.show', { count: String(count) })}
        </button>
      ) : null}
      {presence.value !== null ? (
        <div id={listId} {...layerMotion(presence.leaving, { '--layer-shift': '0 -6px', '--layer-scale': '1' } as CSSProperties)}>
          {failed ? (
            <p role="alert" data-comment-replies-state="error" className="flex flex-wrap items-center gap-2">
              <span className="text-caption" style={{ color: 'var(--color-error)' }}>
                {translate(language, 'comments.replies.error')}
              </span>
              <button
                type="button"
                data-comment-replies-retry
                onClick={() => void query.refetch()}
                className="rounded-chip px-2 text-check font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ minHeight: 44, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
              >
                {translate(language, 'comments.retry')}
              </button>
            </p>
          ) : null}
          {replies.length === 0 && query.isPending && !query.isError ? (
            <p data-comment-replies-state="loading" aria-busy="true" className="text-caption py-2" style={{ color: 'var(--color-ios-ink-3)' }}>
              {translate(language, 'comments.loading')}
            </p>
          ) : null}
          {listOf(rest)}
          {query.hasNextPage && !failed ? (
            <button
              type="button"
              data-comment-replies-more
              onClick={() => void query.fetchNextPage()}
              disabled={readingMore}
              className="rounded-chip px-2 text-check font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ minHeight: 44, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
            >
              {translate(language, readingMore ? 'comments.loading' : 'comments.replies.more')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
