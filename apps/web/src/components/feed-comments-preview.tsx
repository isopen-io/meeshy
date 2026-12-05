import { PeerAvatar } from './peer-avatar';
import type { FeedCardModel } from '@/lib/feed/card-model';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { translateFeedCard } from '@/lib/i18n-feed-card';

export function FeedCommentsPreview({ model, onComment }: { readonly model: FeedCardModel; readonly onComment?: ((postId: string) => void) | undefined }) {
  const preview = model.commentsPreview;
  if (preview === undefined || preview.length === 0 || model.commentsDisabled === true) return null;
  const language = currentInterfaceLanguage();
  const count = Math.max(model.stats.commentCount, preview.length);
  return (
    <div data-feed-comments-preview="" className="flex flex-col gap-1.5 px-3 pb-2">
      <ul
        className={`flex flex-col gap-1.5 ${onComment === undefined ? '' : `${PRESS_FEEDBACK} cursor-pointer`}`}
        {...(onComment === undefined ? {} : { onClick: () => onComment(model.id) })}
      >
        {preview.map((line) => (
          <li key={line.id} data-feed-comment-preview-line="" className="flex min-w-0 items-start gap-2">
            <PeerAvatar
              presenceKey={undefined}
              ringRef={line.author.ring}
              initials={line.author.initials}
              color={line.author.accentColor}
              size={22}
              name={line.author.name}
              {...(line.author.avatarSrc === undefined ? {} : { src: line.author.avatarSrc })}
            />
            <p className="line-clamp-2 min-w-0 flex-1 text-check" style={{ color: 'var(--color-ios-ink)' }}>
              <span className="font-semibold">{line.author.name}</span> <span lang={line.language || undefined}>{line.text}</span>
            </p>
          </li>
        ))}
      </ul>
      {onComment === undefined ? null : (
        <button
          type="button"
          data-feed-comments-more=""
          onClick={() => onComment(model.id)}
          className={`${PRESS_FEEDBACK} self-start rounded-chip text-check font-medium focus-visible:outline-2 focus-visible:outline-offset-2`}
          style={{ color: 'var(--color-ios-ink-2)', minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
        >
          {translateFeedCard(language, count === 1 ? 'feed.post.comments.viewAll.one' : 'feed.post.comments.viewAll.other', { count: String(count) })}
        </button>
      )}
    </div>
  );
}
