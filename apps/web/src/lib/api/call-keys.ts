import type { ConversationActiveCall as ServedActiveCall } from '@meeshy/shared/types/conversation-preview';

/**
 * LES CLÉS DE L'APPEL EN COURS (#26649) — module SANS dépendance, motif
 * `me-keys.ts` : le temps réel les écrit sans tirer les décodeurs de session
 * d'appel ni `zod`. `call-sessions.ts` les réexporte.
 */

/** L'appel dont le lecteur est membre (`GET /calls/active`). */
export const ACTIVE_CALL_QUERY_KEY = ['calls', 'active'] as const;

/** L'appel en cours de CHAQUE conversation (`GET /conversations/:id/active-call`). */
export const CONVERSATION_ACTIVE_CALLS_ROOT = ['calls', 'in'] as const;
export const conversationActiveCallQueryKey = (conversationId: string) => ['calls', 'in', conversationId] as const;

export type ConversationActiveCall = { readonly callId: string; readonly media: 'audio' | 'video' };

/** Ce que la ligne, la fiche et `conversation:updated` portent, dans la forme de la sonde. */
export const activeCallOf = (served: Pick<ServedActiveCall, 'id'> & { readonly kind: string }): ConversationActiveCall => ({
  callId: served.id,
  media: served.kind === 'video' ? 'video' : 'audio',
});
