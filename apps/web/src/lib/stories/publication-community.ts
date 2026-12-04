import type { PostVisibility } from '@meeshy/shared/types/post';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';

import type { PublicationKind } from './publication-kind';

/**
 * **LA COMMUNAUTÉ OÙ L'ON PUBLIE** (#21454) — `?community=<id>`, posé par
 * l'onglet Publications d'une communauté. Seul un ObjectId est lu : une valeur
 * libre n'est jamais envoyée à la passerelle, qui reste juge de l'appartenance
 * (`mayPublishInCommunity`, 403 `COMMUNITY_POST_FORBIDDEN`).
 */
export function studioCommunityFromSearch(search: URLSearchParams): string | null {
  const value = search.get('community');
  return isValidObjectId(value) ? value : null;
}

/**
 * **CE QUE LA PUBLICATION EMPORTE DE SA COMMUNAUTÉ** — `communityId` et, faute
 * d'audience choisie, `COMMUNITY` : publiée DANS une communauté, une
 * publication est réservée à ses membres tant que l'auteur ne dit pas
 * autrement (la passerelle poserait sinon `PUBLIC`). Une story n'y part
 * jamais : l'onglet Publications ne lit que posts et réels. Sans communauté,
 * seule l'audience CHOISIE voyage (D-111 : aucun défaut recopié ici).
 */
export function communityPublicationFields(params: {
  readonly kind: PublicationKind;
  readonly communityId: string | null;
  readonly visibility: PostVisibility | null;
}): { readonly communityId?: string; readonly visibility?: PostVisibility } {
  const travels = params.communityId !== null && params.kind !== 'STORY';
  const visibility = params.visibility ?? (travels ? 'COMMUNITY' : null);
  return {
    ...(travels && params.communityId !== null ? { communityId: params.communityId } : {}),
    ...(visibility !== null ? { visibility } : {}),
  };
}
