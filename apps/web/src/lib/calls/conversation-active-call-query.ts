import type { QueryClient } from '@tanstack/react-query';

import type { ConversationActiveCall as ServedActiveCall } from '@meeshy/shared/types/conversation-preview';

import { conversationActiveCallQueryKey, loadConversationActiveCall, type ConversationActiveCall } from '@/lib/api/call-sessions';
import { activeCallOf } from '@/lib/api/call-keys';
import { unwrap } from '@/lib/api/client';
import { conversationQueryKey, findCachedConversation } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { realtimeHolds } from '@/lib/api/return-rereads';

/**
 * « QUEL APPEL EST EN COURS ICI ? » — une clé, une lecture, partagées par la
 * pastille de l'en-tête (`ThreadCallButton`) et la carte d'appel du fil
 * (`CallNotice`, qui la reconfirme à chaque montage, #19778). Chaque hôte y
 * ajoute son rythme ; la réponse est la même pour tous.
 */
export function conversationActiveCallQuery(conversationId: string) {
  return {
    queryKey: conversationActiveCallQueryKey(conversationId),
    queryFn: async ({ signal }: { readonly signal: AbortSignal }) => unwrap(await loadConversationActiveCall(apiDeps, conversationId, signal)),
    retry: false,
  } as const;
}

/** Une fiche lue depuis moins longtemps que cela vaut une sonde, même sans temps réel. */
const FRESH_FICHE_MS = 15_000;

export type KnownActiveCall = { readonly data: ConversationActiveCall | null; readonly at: number };

/**
 * CE QUE LA FICHE OU LA LIGNE DISENT DÉJÀ DE L'APPEL (#26649) — la clé
 * ABSENTE est une passerelle d'avant, qui n'en dit rien : la sonde reste.
 * Une copie ne se croit que tenue par le temps réel, ou lue à l'instant : une
 * ligne gardée sur le disque offrait de rejoindre un appel fini (#19778).
 */
export function knownActiveCall(queryClient: QueryClient, conversationId: string, now: number = Date.now()): KnownActiveCall | undefined {
  const fiche = queryClient.getQueryState<object>(conversationQueryKey(conversationId));
  const holds = realtimeHolds(queryClient);
  const at = fiche?.dataUpdatedAt ?? 0;
  const source = [holds || now - at < FRESH_FICHE_MS ? fiche?.data : undefined, holds ? findCachedConversation(queryClient, conversationId) : undefined].find(
    (copy) => copy !== undefined && 'activeCall' in copy,
  ) as { readonly activeCall: ServedActiveCall | null } | undefined;
  if (source === undefined) return undefined;
  return { data: source.activeCall === null ? null : activeCallOf(source.activeCall), at };
}
