import { useMemo, useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { ConversationEngagementSnapshot } from '@meeshy/shared/types/engagement-scale';

import { effectiveEngagementOf, engagementStore, type EngagementStoreApi } from '@/lib/api/conversation-engagement';
import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { ConversationsInfiniteData } from '@/lib/api/conversations-pages';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation } from '@/lib/api/types';

import { directsByPeer } from './friend-row';

/**
 * **LES FLAMMES D'AMITIÉ, LUES DANS LE CACHE** (#22495, A4) — la série d'un ami est celle du DIRECT avec lui :
 * son instantané d'engagement vient de la liste des conversations déjà en cache (`viewerEngagement`) ou de la socket
 * (`engagementStore`). Ces crochets OBSERVENT ces caches et n'émettent aucune requête : une ligne d'ami ne coûte rien
 * au réseau.
 */

const subscribeTo = (client: QueryClient) => (listener: () => void): (() => void) => client.getQueryCache().subscribe(listener);

/** Les conversations déjà en cache, telles que la liste les a reçues ; aucune si la liste n'a pas encore paru. */
export function useCachedConversations(client: QueryClient = appQueryClient): readonly Conversation[] {
  const subscribe = useMemo(() => subscribeTo(client), [client]);
  const read = (): ConversationsInfiniteData | undefined => client.getQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY);
  const data = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => (data?.pages ?? []).flatMap((page) => page.conversations), [data]);
}

/** L'instantané d'engagement du direct avec chaque ami, par identifiant de personne. */
export function useFriendEngagements(viewerId: string | null, client: QueryClient = appQueryClient, store: EngagementStoreApi = engagementStore): (peerId: string) => ConversationEngagementSnapshot | undefined {
  const conversations = useCachedConversations(client);
  const byConversation = useStore(store, (state) => state.byConversation);
  const directs = useMemo(() => directsByPeer(conversations, viewerId), [conversations, viewerId]);
  return useMemo(
    () => (peerId: string) => {
      const direct = directs.get(peerId);
      return direct === undefined ? undefined : effectiveEngagementOf({ byConversation }, direct);
    },
    [directs, byConversation],
  );
}
