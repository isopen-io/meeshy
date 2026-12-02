import { lazy, Suspense, useMemo, type CSSProperties } from 'react';

import type { ContentTrackingLink } from '@meeshy/shared/types/post';

import { EmbeddedLinkText } from '@/components/embedded-link-text';
import { ViewerCaption } from '@/components/viewer-caption';
import { contentLinksIn } from '@/lib/links/content-link';
import { CLAIMS_GESTURE_ATTRIBUTE } from '@/lib/view/shortcut-scope';

import type { StoryCaption } from '@/routes/story-parts';

/** La carte elle-même, à son tour à la demande : le lecteur ne liste pas ses dépendances. */
const ContentLinkCards = lazy(() => import('@/components/content-link-cards').then((m) => ({ default: m.ContentLinkCards })));

/**
 * **LA LÉGENDE D'UNE STORY ET LA CARTE DE SON LIEN** (#21307, parapluie
 * #21305) — un lien Meeshy vers un contenu, écrit dans la story, devient sa
 * carte sous la légende, et son adresse quitte le texte lu. La carte prend ses
 * gestes (`data-claims-gesture`) : la toucher n'avance pas la story.
 */
export default function StoryCaptionWithCard({
  caption,
  trackingLinks,
  storyId,
  style,
}: {
  readonly caption: StoryCaption;
  readonly trackingLinks: readonly ContentTrackingLink[] | undefined;
  readonly storyId?: string;
  readonly style: CSSProperties;
}) {
  const candidates = useMemo(
    () => contentLinksIn(caption.text, { trackingLinks, ...(storyId === undefined ? {} : { excludePostId: storyId }) }),
    [caption.text, trackingLinks, storyId],
  );
  return (
    <>
      <EmbeddedLinkText candidates={candidates} served={caption.text} trackingLinks={trackingLinks} {...(storyId === undefined ? {} : { excludePostId: storyId })}>
        {(text) => <ViewerCaption text={text} trackingLinks={trackingLinks} className="text-body" style={style} lang={caption.language} />}
      </EmbeddedLinkText>
      {candidates.length === 0 ? null : (
        <div data-story-content-card {...{ [CLAIMS_GESTURE_ATTRIBUTE]: '' }} className="pointer-events-auto">
          <Suspense fallback={null}>
            <ContentLinkCards candidates={candidates} {...(storyId === undefined ? {} : { excludePostId: storyId })} />
          </Suspense>
        </div>
      )}
    </>
  );
}
