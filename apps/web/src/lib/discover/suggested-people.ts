import type { FriendSuggestion } from '@meeshy/shared/types/friend-suggestions';
import { compareRelationLevel } from '@meeshy/shared/types/relation';

import type { RelationLink } from '@/lib/api/relations';

import { relationshipOf, type Relationship, type RelationshipIndex } from './view';

export type SuggestedPerson = { readonly suggestion: FriendSuggestion; readonly relationship: Relationship };

/**
 * **QUI RESTE PROPOSÉ, POUR LA BANDE DE LA LISTE ET POUR LA VUE AMIS** (#26647) — une reconnexion relit mes demandes et
 * mes cercles, jamais la file des suggestions : les deux surfaces en retirent donc elles-mêmes ceux que la passerelle
 * n'y mettrait plus (`FriendSuggestionService.loadCandidates`) — une amie, une personne bloquée, une personne qui m'a
 * écrit la première, un lien d'au moins Connaissance. Une demande que J'AI envoyée garde sa carte, « En attente » (iso
 * `FriendSuggestionStrip.cards` Android).
 *
 * Une source pas encore lue ne retire personne : la file servie fait foi.
 */
export function suggestedPeopleOf(params: {
  readonly suggestions: readonly FriendSuggestion[];
  readonly index: RelationshipIndex;
  readonly links: readonly RelationLink[] | undefined;
}): readonly SuggestedPerson[] {
  const known = new Set((params.links ?? []).filter((link) => compareRelationLevel(link.effectiveLevel, 'ACQUAINTANCE') >= 0).map((link) => link.userId));
  return params.suggestions
    .map((suggestion) => ({ suggestion, relationship: relationshipOf(params.index, suggestion.id) }))
    .filter(({ suggestion, relationship }) => (relationship.kind === 'none' || relationship.kind === 'pendingSent') && !known.has(suggestion.id));
}
