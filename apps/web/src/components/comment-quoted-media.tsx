import { attachmentSrc } from '@/lib/api/media-url';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { COMMENT_QUOTE_KIND_KEY, type CommentQuote } from '@/lib/view/comment-citation';

import { Glyph } from './glyph';

const THUMB_SIDE = 36;

export function CommentQuotedMedia({ quote, language }: { readonly quote: CommentQuote; readonly language: InterfaceLanguage }) {
  return (
    <span
      data-comment-quoted-media={quote.kind}
      className="mb-1 flex w-fit max-w-full items-center gap-2 py-1 ps-2 pe-3"
      style={{ borderInlineStart: '3px solid var(--accent, var(--color-ios-brand))', borderRadius: 'var(--ios-radius-sm)', backgroundColor: 'var(--color-ios-card)' }}
    >
      {quote.thumbnailUrl === null ? null : (
        <span className="relative block shrink-0 overflow-hidden rounded-media" style={{ width: THUMB_SIDE, height: THUMB_SIDE, backgroundColor: 'var(--color-media-backdrop)' }} aria-hidden>
          <img src={attachmentSrc(quote.thumbnailUrl)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
          {quote.kind === 'video' ? <Glyph name="fillPlay" size={14} className="absolute inset-0 m-auto text-on-media" /> : null}
        </span>
      )}
      <span className="truncate text-check font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, COMMENT_QUOTE_KIND_KEY[quote.kind])}
      </span>
    </span>
  );
}
