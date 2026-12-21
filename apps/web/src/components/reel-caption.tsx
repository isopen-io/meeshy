import { lazy, Suspense, useId, useState, type CSSProperties, type SyntheticEvent } from 'react';

import type { FeedCardText } from '@/lib/feed/card-model';
import { collapseCaption } from '@/lib/feed/text';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { PrismPastille } from './message-blocks';
import { mayCarryLink, ViewerCaption } from './viewer-caption';

/**
 * La carte d'un contenu cité dans la légende (#19363) — chargée à la demande,
 * comme celle d'une story : seule une légende qui porte une adresse paie le
 * module, et le chunk des réels garde son plafond.
 */
const CaptionWithContentCard = lazy(() => import('./caption-content-card').then((m) => ({ default: m.CaptionWithContentCard })));

const stop = (event: SyntheticEvent): void => event.stopPropagation();
const HALT = { onPointerDown: stop, onPointerUp: stop } as const;

const CLAMPED = (lines: number): CSSProperties => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' });

type CaptionLook = {
  readonly mentions?: readonly string[] | undefined;
  readonly language: InterfaceLanguage;
  readonly expandable: boolean;
  readonly clampLines?: number;
  readonly className: string;
  readonly ink: string;
};

/**
 * LA LÉGENDE D'UN RÉEL — dans le lecteur comme sur la carte du fil. `contentCard`
 * (le lecteur seul) : le lien d'un contenu Meeshy écrit dans la légende devient
 * sa carte sous elle, et son adresse quitte le texte lu (décision #21305) ; le
 * réel ne se cite pas lui-même. La légende et la carte se posent dans la
 * colonne du chrome, sans cadre de plus : une légende qui porte une adresse se
 * dispose comme une autre.
 */
export function ReelCaption({
  text,
  contentCard,
  ...look
}: CaptionLook & {
  readonly text: FeedCardText;
  readonly contentCard?: { readonly excludePostId: string } | undefined;
}) {
  const [showingOriginal, setShowingOriginal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const captionId = useId();
  const read = showingOriginal ? { full: text.original, language: text.originalLanguage } : { full: text.full, language: text.language };
  const body = (full: string) => (
    <ReelCaptionBody
      {...look}
      full={full}
      readLanguage={read.language}
      text={text}
      captionId={captionId}
      expanded={expanded}
      onExpand={() => setExpanded(!expanded)}
      showingOriginal={showingOriginal}
      onToggleOriginal={() => setShowingOriginal(!showingOriginal)}
    />
  );
  if (contentCard === undefined || !mayCarryLink(text.original)) return body(read.full);
  return (
    <Suspense fallback={body(read.full)}>
      <CaptionWithContentCard
        linkSource={text.original}
        served={read.full}
        trackingLinks={text.trackingLinks}
        excludePostId={contentCard.excludePostId}
        cardProbe={{ 'data-reel-content-card': '' }}
      >
        {body}
      </CaptionWithContentCard>
    </Suspense>
  );
}

function ReelCaptionBody({
  full,
  readLanguage,
  text,
  mentions,
  language,
  expandable,
  clampLines,
  className,
  ink,
  captionId,
  expanded,
  onExpand,
  showingOriginal,
  onToggleOriginal,
}: CaptionLook & {
  readonly full: string;
  readonly readLanguage: string;
  readonly text: FeedCardText;
  readonly captionId: string;
  readonly expanded: boolean;
  readonly onExpand: () => void;
  readonly showingOriginal: boolean;
  readonly onToggleOriginal: () => void;
}) {
  const collapse = expandable ? collapseCaption(full) : { head: full, collapsed: false };
  const shown = collapse.collapsed && !expanded ? collapse.head : full;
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
            lang={readLanguage}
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
            onToggle={onToggleOriginal}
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
            onExpand();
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
