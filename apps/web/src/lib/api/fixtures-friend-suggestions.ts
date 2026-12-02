import type { FriendSuggestion, FriendSuggestionsResponse } from '@meeshy/shared/types/friend-suggestions';

import type { ApiResult } from './http';

/**
 * **LE CORPUS DE RECETTE DES SUGGESTIONS** (#21316) — trois personnes que
 * `fixtures-friends.ts` ne connaît pas (aucune relation, et la recherche de
 * recette ne les rend pas : les gestes de la recherche et ceux des suggestions
 * ne se marchent pas dessus), une raison de chaque poids. Aucun nom ne contient
 * « am », la recherche que `check-list-actions.mjs` tape. `dismissed` mémorise,
 * le temps du processus, ce que la passerelle simulée a écarté.
 */
const CORPUS: readonly FriendSuggestion[] = [
  {
    id: 'u-selma',
    username: 'selma.okoye',
    displayName: 'Selma Okoye',
    avatarUrl: null,
    reasons: [
      { kind: 'shared-language', languages: ['fr'] },
      { kind: 'mutual-friends', count: 3 },
    ],
  },
  { id: 'u-tiago', username: 'tiago.reis', displayName: 'Tiago Reis', avatarUrl: null, reasons: [{ kind: 'shared-community', count: 1, communityName: 'Dakar Tech' }] },
  { id: 'u-nora', username: 'nora.haddad', displayName: 'Nora Haddad', avatarUrl: null, reasons: [{ kind: 'in-a-friends-contacts', count: 2 }] },
];

let dismissed: ReadonlySet<string> = new Set();

export function resetFixtureFriendSuggestionsForTests(): void {
  dismissed = new Set();
}

export function fixtureFriendSuggestions(): FriendSuggestionsResponse {
  return {
    day: '2026-12-02',
    dailyLimit: 10,
    refreshesAt: '2026-12-03T00:00:00.000Z',
    suggestions: CORPUS.filter((suggestion) => !dismissed.has(suggestion.id)),
  };
}

export function fixtureDismissFriendSuggestion(userId: string): ApiResult<null> {
  dismissed = new Set([...dismissed, userId]);
  return { ok: true, data: null };
}
