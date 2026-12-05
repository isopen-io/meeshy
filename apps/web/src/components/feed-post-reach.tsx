import { useState } from 'react';

import { GlyphSvg } from './glyph';
import { FEED_GLYPHS } from './glyphs-feed';
import { PublicationViewersSheetLazy } from './publication-viewers-sheet-lazy';
import { compactCount } from '@/lib/view/compact-count';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { translateFeedCard } from '@/lib/i18n-feed-card';

type Reach = { readonly impressions: number; readonly views: number };

function ReachFigures({ reach, language }: { readonly reach: Reach; readonly language: InterfaceLanguage }) {
  return (
    <>
      <GlyphSvg glyph={FEED_GLYPHS.chartBar} size={12} title={translateFeedCard(language, 'feed.post.reach.impressions')} />
      <span>{compactCount(reach.impressions, language)}</span>
      <GlyphSvg glyph={FEED_GLYPHS.eye} size={12} title={translateFeedCard(language, 'feed.post.reach.views')} className="ms-1" />
      <span>{compactCount(reach.views, language)}</span>
    </>
  );
}

const FIGURES_CLASS = 'inline-flex shrink-0 items-center gap-1 text-check tabular-nums';

export function FeedPostReach({
  postId,
  reach,
  language,
  canOpenViewers,
  ink = 'var(--color-ios-ink-3)',
}: {
  readonly postId: string;
  readonly reach: Reach;
  readonly language: InterfaceLanguage;
  readonly canOpenViewers: boolean;
  readonly ink?: string;
}) {
  const [viewing, setViewing] = useState(false);
  if (!canOpenViewers) {
    return (
      <span data-feed-post-reach="" className={FIGURES_CLASS} style={{ color: ink }}>
        <ReachFigures reach={reach} language={language} />
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        data-feed-post-reach=""
        onClick={() => setViewing(true)}
        className={`${PRESS_FEEDBACK} ${FIGURES_CLASS} rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: ink, minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
      >
        <ReachFigures reach={reach} language={language} />
      </button>
      {viewing ? <PublicationViewersSheetLazy postId={postId} viewCount={reach.views} subject="publication" onClose={() => setViewing(false)} /> : null}
    </>
  );
}
