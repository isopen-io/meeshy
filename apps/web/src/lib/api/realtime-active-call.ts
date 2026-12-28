import type { QueryClient } from '@tanstack/react-query';

import type { ConversationActiveCall as ServedActiveCall } from '@meeshy/shared/types/conversation-preview';

import { ACTIVE_CALL_QUERY_KEY, activeCallOf, conversationActiveCallQueryKey, type ConversationActiveCall } from './call-keys';
import type { CallSession } from './call-sessions';
import { patchConversationDetail } from './conversations';
import type { Conversation } from './types';

/**
 * **L'APPEL EN COURS D'UNE CONVERSATION EST POUSSÉ, IL NE SE SONDE PAS**
 * (#26649) — `conversation:updated` porte `activeCall` à chaque début, arrivée,
 * départ et fin (#7545). La ligne de liste seule le recevait : un fil ouvert,
 * qui lit la FICHE et sa propre sonde, devait redemander. Les trois le tiennent
 * désormais de l'évènement ; `null` y reste écrit (« aucun appel »), l'absence
 * voulant dire « la passerelle n'en dit rien ».
 *
 * « Suis-je dans un appel ? » (`/calls/active`) n'est pas dans la charge : la
 * fin de MON appel s'y lit, un appel qui bouge ailleurs fait relire — je l'ai
 * peut-être rejoint depuis un autre appareil.
 */
export function applyActiveCall(queryClient: QueryClient, conversationId: string, activeCall: ServedActiveCall | null): void {
  const queryKey = conversationActiveCallQueryKey(conversationId);
  void queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData<ConversationActiveCall | null>(queryKey, activeCall === null ? null : activeCallOf(activeCall));
  patchConversationDetail(queryClient, conversationId, (conversation) => ({ ...conversation, activeCall }) as Conversation);

  const mine = queryClient.getQueryData<CallSession | null>(ACTIVE_CALL_QUERY_KEY);
  if (activeCall === null) {
    if (mine?.conversationId === conversationId) queryClient.setQueryData(ACTIVE_CALL_QUERY_KEY, null);
    return;
  }
  if (mine?.callId !== activeCall.id) void queryClient.invalidateQueries({ queryKey: ACTIVE_CALL_QUERY_KEY, exact: true }, { cancelRefetch: false });
}
