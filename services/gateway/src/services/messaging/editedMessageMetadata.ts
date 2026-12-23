import type { Prisma } from '@meeshy/shared/prisma/client';
import { withoutBringMark } from '@meeshy/shared/utils/bring-message';
import type { ContentTrackingLink } from '../TrackingLinkService';
import { mergeTrackingLinksIntoMetadata } from './messageLinks';

/**
 * Le `metadata` qu'une MODIFICATION écrit, ou `{}` quand rien ne change. Les liens se recomposent seulement si leur
 * réconciliation a ÉTABLI quelque chose ; l'indicateur Bring tombe toujours (#26042) : un texte réécrit n'est plus la
 * phrase choisie, et le lecteur la lirait à la place du texte.
 */
export function editedMessageMetadata(
  existingMetadata: unknown,
  links: { readonly reconciled: boolean; readonly trackingLinks: readonly ContentTrackingLink[] },
): { readonly metadata?: Prisma.InputJsonValue | null } {
  const kept = withoutBringMark(existingMetadata);
  if (links.reconciled) return { metadata: mergeTrackingLinksIntoMetadata(kept, links.trackingLinks) };
  if (kept === existingMetadata) return {};
  return { metadata: Object.keys(kept as Record<string, unknown>).length > 0 ? (kept as Prisma.InputJsonValue) : null };
}
