import { useId, useState, type CSSProperties, type SyntheticEvent } from 'react';

import type { FeedCardText } from '@/lib/feed/card-model';
import { collapseCaption } from '@/lib/feed/text';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { PrismPastille } from './message-blocks';
import { ViewerCaption } from './viewer-caption';

const stop = (event: SyntheticEvent): void => event.stopPropagation();
const HALT = { onPointerDown: stop, onPointerUp: stop } as const;

const CLAMPED = (lines: number): CSSProperties => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' });

export function ReelCaption({
  text,
  mentions,
  language,
  expandable,
  clampLines,
  className,
  ink,
}: {
  readonly text: FeedCardText;
  readonly mentions?: readonly string[] | undefined;
  readonly language: InterfaceLanguage;
  readonly expandable: boolean;
  readonly clampLines?: number;
  readonly className: string;
  readonly ink: string;
}) {
  const [showingOriginal, setShowingOriginal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const captionId = useId();
  const read = showingOriginal ? { full: text.original, language: text.originalLanguage } : { full: text.full, language: text.language };
  const collapse = expandable ? collapseCaption(read.full) : { head: read.full, collapsed: false };
  const shown = collapse.collapsed && !expanded ? collapse.head : read.full;
  const unfolded = collapse.collapsed && expanded;

  return (
    <div className="flex min-w-0 flex-col items-start">
      <div className="flex w-full min-w-0 items-start gap-1">
        <div
          id={captionId}
          data-reel-caption-frame=""
          {...(unfolded ? { className: 'pointer-events-auto min-w-0 flex-1 overscroll-contain' } : { className: 'min-w-0 flex-1' })}
          style={unfolded ? { maxHeight: '40dvh', overflowY: 'auto' } : {}}
          {...(unfolded ? HALT : {})}
        >
          <ViewerCaption
            probe={{ 'data-reel-caption': '' }}
            text={shown}
            trackingLinks={text.trackingLinks}
            hashtags
            mentions={mentions}
            lang={read.language}
            className={className}
            style={{ color: ink, ...(clampLines === undefined ? {} : CLAMPED(clampLines)) }}
          />
        </div>
        <span data-reel-caption-prism="" className="pointer-events-auto shrink-0" {...HALT}>
          <PrismPastille
            servedLanguage={text.language}
            originalLanguage={text.originalLanguage}
            active={showingOriginal ? text.originalLanguage : null}
            language={language}
            subject="post"
            onToggle={() => setShowingOriginal(!showingOriginal)}
          />
        </span>
      </div>
      {collapse.collapsed ? (
        <button
          type="button"
          data-reel-caption-more=""
          aria-expanded={expanded}
          aria-controls={captionId}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded(!expanded);
          }}
          {...HALT}
          className="pointer-events-auto rounded-chip text-start text-check font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: ink, minHeight: 44, outlineColor: 'var(--color-on-media)' }}
        >
          {translate(language, expanded ? 'feed.post.see_less' : 'feed.post.see_more')}
        </button>
      ) : null}
    </div>
  );
}
