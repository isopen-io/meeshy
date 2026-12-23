import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import type { FriendSuggestion } from '@meeshy/shared/types/friend-suggestions';
import { newestSuggestionDay } from '@meeshy/shared/utils/friends-attention';

import { apiDeps } from '@/lib/api/deps';
import { performDismissSuggestion, type FriendActionDeps, type FriendActionOutcome } from '@/lib/api/friend-actions';
import { friendSuggestionsQueryOptions } from '@/lib/api/friend-suggestions';
import { appQueryClient } from '@/lib/api/query-client';
import { suggestionsSeen } from '@/lib/view/suggestions-seen';

const NO_SUGGESTIONS: readonly FriendSuggestion[] = [];

/**
 * **LES SUGGESTIONS DU JOUR, UNE ENTRÉE DE CACHE POUR LA BANDE ET POUR LA VUE
 * AMIS** (#21316, #21317) — persistée (`query-client.ts`), donc peinte au
 * premier rendu ; tant qu'elle n'a rien, les deux surfaces ne peignent rien
 * (ni squelette ni roue : une bande absente ne promet rien).
 */
export function useFriendSuggestions(enabled: boolean): readonly FriendSuggestion[] {
  const query = useQuery({ ...friendSuggestionsQueryOptions(apiDeps), enabled }, appQueryClient);
  return query.data?.suggestions ?? NO_SUGGESTIONS;
}

/** La file sous les yeux du lecteur (la vue Amis) : ses personnes ne sont plus nouvelles, la pastille de la porte se tait (#26118). */
export function useSeenFriendSuggestions(enabled: boolean, viewerId: string | null): readonly FriendSuggestion[] {
  const query = useQuery({ ...friendSuggestionsQueryOptions(apiDeps), enabled }, appQueryClient);
  const day = enabled && query.data !== undefined ? newestSuggestionDay(query.data.suggestions) : null;
  useEffect(() => {
    if (day !== null) suggestionsSeen.mark(viewerId, day);
  }, [day, viewerId]);
  return query.data?.suggestions ?? NO_SUGGESTIONS;
}

/** Écarter une suggestion, au geste ; `report` dit l'issue (hors ligne, refus). */
export function useDismissSuggestion(deps: FriendActionDeps, report: (outcome: FriendActionOutcome) => void): (suggestion: FriendSuggestion) => void {
  return useCallback(
    (suggestion: FriendSuggestion) => {
      void performDismissSuggestion({ userId: suggestion.id, deps }).then(report);
    },
    [deps, report],
  );
}

export function useFriendActionDeps(viewerId: string | null): FriendActionDeps {
  return useMemo(() => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine, viewerId: () => viewerId }), [viewerId]);
}
