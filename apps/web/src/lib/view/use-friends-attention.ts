import { useSyncExternalStore } from 'react';
import { friendsAttention, type FriendsAttention, type FriendsAttentionDuo } from '@meeshy/shared/utils/friends-attention';

import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import { appQueryClient } from '@/lib/api/query-client';
import { useGamePrefs } from '@/lib/game/preferences';
import { usePendingFriendRequestCount } from '@/lib/view/use-pending-friend-requests';

/**
 * **CE QUE LA PORTE « AMIS » PORTE** (#21586) — les demandes reçues (`use-pending-friend-requests.ts`) et le duo du
 * jeu entre amis, lu dans le CACHE du bloc `game` sous la clé que le bandeau du joueur tient à jour. Aucune requête
 * ne part pour le duo : la porte est sur chaque écran à en-tête, elle s'ABONNE au cache (même motif que
 * `use-acts-ring.ts`). La règle est `friendsAttention` (`@meeshy/shared`) ; « Jeu masqué » retire le duo.
 */
export function useFriendsAttention(): FriendsAttention {
  const pendingRequests = usePendingFriendRequestCount();
  const gameHidden = useGamePrefs().hidden;
  const duo = useSyncExternalStore(subscribe, readCachedDuo, readCachedDuo);
  return friendsAttention({ pendingRequests, duo }, { gameHidden });
}

const subscribe = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

const readCachedDuo = (): FriendsAttentionDuo | undefined =>
  appQueryClient.getQueryData<{ readonly game?: { readonly duo?: FriendsAttentionDuo } }>(ENGAGEMENT_PROGRESS_QUERY_KEY)?.game?.duo;
