import { lazy, Suspense, useMemo, type CSSProperties, type ReactNode } from 'react';

import type { ContentTrackingLink } from '@meeshy/shared/types/post';

import { EmbeddedLinkText } from '@/components/embedded-link-text';
import { ViewerCaption } from '@/components/viewer-caption';
import { contentLinksIn } from '@/lib/links/content-link';
import { CLAIMS_GESTURE_ATTRIBUTE } from '@/lib/view/shortcut-scope';

import type { StoryCaption } from '@/routes/story-parts';

/** La carte elle-même, à son tour à la demande : le lecteur ne liste pas ses dépendances. */
const ContentLinkCards = lazy(() => import('@/components/content-link-cards').then((m) => ({ default: m.ContentLinkCards })));

/**
 * **LA LÉGENDE D'UN LECTEUR ET LA CARTE DE SON LIEN** (#21307, #19363,
 * parapluie #21305) — le site UNIQUE des légendes posées sur une scène (story,
 * réel) : un lien Meeshy vers un contenu, écrit dans la légende, devient sa
 * carte sous la légende, et son adresse quitte le texte lu. La carte prend ses
 * gestes (`data-claims-gesture`) : la toucher n'avance pas la story et ne met
 * pas le réel en pause.
 *
 * - `linkSource` : le texte où chercher les liens — l'ORIGINAL quand l'hôte en
 *   a un (une URL ne se traduit pas) ;
 * - `served` : le texte que le lecteur lit (Prisme), remis SANS l'adresse à
 *   `children`, qui n'est pas appelé si plus rien ne reste à lire ;
 * - `excludePostId` : le contenu qui porte la légende ne se cite pas lui-même ;
 * - `cardProbe` : la prise de l'hôte, posée sur le cadre de la carte.
 *
 * Le cadre se pose au DÉBUT de la colonne, à la largeur de la carte : étiré,
 * il prendrait le geste sur toute la largeur du pied, et le tap à côté de la
 * carte n'avancerait plus la story ni ne mettrait le réel en pause.
 */
export function CaptionWithContentCard({
  linkSource,
  served,
  trackingLinks,
  excludePostId,
  cardProbe,
  children,
}: {
  readonly linkSource: string;
  readonly served: string;
  readonly trackingLinks: readonly ContentTrackingLink[] | undefined;
  readonly excludePostId?: string | undefined;
  readonly cardProbe: Readonly<Record<`data-${string}`, string>>;
  readonly children: (text: string) => ReactNode;
}) {
  const candidates = useMemo(
    () => contentLinksIn(linkSource, { trackingLinks, ...(excludePostId === undefined ? {} : { excludePostId }) }),
    [linkSource, trackingLinks, excludePostId],
  );
  const exclusion = excludePostId === undefined ? {} : { excludePostId };
  return (
    <>
      <EmbeddedLinkText candidates={candidates} served={served} trackingLinks={trackingLinks} {...exclusion}>
        {children}
      </EmbeddedLinkText>
      {candidates.length === 0 ? null : (
        <div {...cardProbe} {...{ [CLAIMS_GESTURE_ATTRIBUTE]: '' }} className="pointer-events-auto self-start">
          <Suspense fallback={null}>
            <ContentLinkCards candidates={candidates} {...exclusion} />
          </Suspense>
        </div>
      )}
    </>
  );
}

/** La légende d'une STORY (#21307) : le texte lu est aussi celui où la carte cherche son lien. */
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
  return (
    <CaptionWithContentCard
      linkSource={caption.text}
      served={caption.text}
      trackingLinks={trackingLinks}
      excludePostId={storyId}
      cardProbe={{ 'data-story-content-card': '' }}
    >
      {(text) => <ViewerCaption text={text} trackingLinks={trackingLinks} className="text-body" style={style} lang={caption.language} />}
    </CaptionWithContentCard>
  );
}
