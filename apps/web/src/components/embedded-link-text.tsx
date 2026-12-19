import { useMemo, type ReactNode } from 'react';

import type { ContentTrackingLink } from '@meeshy/shared/types/post';

import { apiDeps } from '@/lib/api/deps';
import type { ContentLinkCandidates } from '@/lib/links/content-link';
import { withoutEmbeddedLink } from '@/lib/links/embedded-link';
import { useEmbeddedLink } from '@/lib/view/use-embedded-link';

/**
 * **LE TEXTE LU, SANS L'ADRESSE QUE SA CARTE REPRÉSENTE** (#21307, parapluie
 * #21305) — l'hôte d'un texte qui porte une carte de contenu (bulle, rangée
 * plate, publication du fil) lui remet le texte SERVI et les candidats de sa
 * carte ; il rend le texte sans l'adresse, et rien si plus rien ne reste à
 * lire (un partage nu n'est plus que sa carte). Sans candidat, il ne monte
 * aucun hook et rend le texte tel quel.
 */
export function EmbeddedLinkText({
  candidates,
  served,
  trackingLinks,
  excludePostId,
  children,
}: {
  readonly candidates: ContentLinkCandidates;
  /** Le texte que le lecteur lit (traduit par le Prisme ou non). */
  readonly served: string;
  readonly trackingLinks?: readonly ContentTrackingLink[] | undefined;
  readonly excludePostId?: string;
  readonly children: (text: string) => ReactNode;
}) {
  if (candidates.length === 0) return <>{children(served)}</>;
  return (
    <ElectedLinkText candidates={candidates} served={served} trackingLinks={trackingLinks} {...(excludePostId === undefined ? {} : { excludePostId })}>
      {children}
    </ElectedLinkText>
  );
}

function ElectedLinkText({
  candidates,
  served,
  trackingLinks,
  excludePostId,
  children,
}: {
  readonly candidates: ContentLinkCandidates;
  readonly served: string;
  readonly trackingLinks: readonly ContentTrackingLink[] | undefined;
  readonly excludePostId?: string;
  readonly children: (text: string) => ReactNode;
}) {
  const target = useEmbeddedLink({ candidates, deps: apiDeps, ...(excludePostId === undefined ? {} : { excludePostId }) });
  const text = useMemo(() => (target === null ? served : withoutEmbeddedLink(served, { target, trackingLinks })), [target, served, trackingLinks]);
  return text === '' ? null : <>{children(text)}</>;
}
