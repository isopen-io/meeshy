import { COMMUNITY_LINKS_QUERY_KEY, type CommunityLink } from './community-links';
import type { CommunityJoinLinkDeps } from './community-join-link';
import { updateCommunity } from './community-settings';
import type { LinkFamilyOutcome } from './link-family-actions';

/**
 * **FERMER OU ROUVRIR LES ENTRÉES** depuis la fiche du lien d'une communauté — miroir de
 * `CommunityLinkDetailViewModel.setPrivate` : la confidentialité s'écrit par la route des
 * réglages (`PUT /communities/:id`, `isPrivate`), optimiste avec retour arrière. Aucun
 * nouveau contrat.
 */

const withPrivate = (links: readonly CommunityLink[] | undefined, communityId: string, isPrivate: boolean): readonly CommunityLink[] | undefined =>
  links?.map((link) => (link.id === communityId ? { ...link, isPrivate } : link));

export async function performSetCommunityLinkPrivate({
  link,
  isPrivate,
  deps,
}: {
  readonly link: CommunityLink;
  readonly isPrivate: boolean;
  readonly deps: CommunityJoinLinkDeps;
}): Promise<LinkFamilyOutcome> {
  if (!deps.isOnline()) return 'offline';
  const { queryClient } = deps;
  queryClient.setQueryData<readonly CommunityLink[]>(COMMUNITY_LINKS_QUERY_KEY, (links) => withPrivate(links, link.id, isPrivate));
  const result = await updateCommunity(deps, link.id, { isPrivate });
  if (result.ok) return 'done';
  queryClient.setQueryData<readonly CommunityLink[]>(COMMUNITY_LINKS_QUERY_KEY, (links) => withPrivate(links, link.id, link.isPrivate));
  void queryClient.invalidateQueries({ queryKey: COMMUNITY_LINKS_QUERY_KEY });
  return 'failed';
}
