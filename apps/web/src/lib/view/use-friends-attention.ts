import { useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';
import { friendsAttention, newSuggestionCount, type FriendsAttention, type FriendsAttentionDuo } from '@meeshy/shared/utils/friends-attention';
import type { FriendSuggestionsResponse } from '@meeshy/shared/types/friend-suggestions';

import { apiDeps } from '@/lib/api/deps';
import { FRIEND_SUGGESTIONS_QUERY_KEY } from '@/lib/api/friends-keys';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { useGamePrefs } from '@/lib/game/preferences';
import { suggestionsSeen } from '@/lib/view/suggestions-seen';
import { usePendingFriendRequestCount } from '@/lib/view/use-pending-friend-requests';

/**
 * **CE QUE LA PORTE « AMIS » PORTE** (#21586) — les demandes reçues (`use-pending-friend-requests.ts`) et le duo du
 * jeu entre amis, lu dans le CACHE du bloc `game` sous la clé que le bandeau du joueur tient à jour. Aucune requête
 * ne part pour le duo : la porte est sur chaque écran à en-tête, elle s'ABONNE au cache (même motif que
 * `use-acts-ring.ts`). La règle est `friendsAttention` (`@meeshy/shared`) ; « Jeu masqué » retire le duo.
 *
 * **Et les personnes proposées depuis la dernière ouverture de la vue Amis** (#26118) : lues dans le cache que la
 * bande de la liste remplit et que le disque garde, comme le duo — aucune requête ne part d'ici.
 */
export function useFriendsAttention(): FriendsAttention {
  const pendingRequests = usePendingFriendRequestCount();
  const gameHidden = useGamePrefs().hidden;
  const duo = useSyncExternalStore(subscribe, readCachedDuo, readCachedDuo);
  const viewerId = useStore(sessionStore, viewerIdOf);
  const readSeenDay = (): string | null => suggestionsSeen.dayOf(viewerId);
  const seenDay = useSyncExternalStore(suggestionsSeen.subscribe, readSeenDay, readSeenDay);
  const served = useSyncExternalStore(subscribe, readCachedSuggestions, readCachedSuggestions);
  const newSuggestions = served === undefined ? 0 : newSuggestionCount({ suggestions: served.suggestions, seenDay });
  return friendsAttention({ pendingRequests, duo, newSuggestions }, { gameHidden });
}

const subscribe = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

const readCachedDuo = (): FriendsAttentionDuo | undefined =>
  appQueryClient.getQueryData<{ readonly game?: { readonly duo?: FriendsAttentionDuo } }>(ENGAGEMENT_PROGRESS_QUERY_KEY)?.game?.duo;

const viewerIdOf = (state: ReturnType<typeof sessionStore.getState>): string | null => resolveViewer({ source: apiDeps.source, session: state.session }).id;

const readCachedSuggestions = (): FriendSuggestionsResponse | undefined => appQueryClient.getQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY);
