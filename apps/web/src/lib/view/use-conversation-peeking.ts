import { useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import { acquireConversationPeeking, peekersIn, peekingStore, suspendConversationPeeking } from '@/lib/api/conversation-peeking';
import { onConversationEngaged } from '@/lib/api/peek-engagement';

import { useConversationViewing, useConversationViewingSuspension } from './use-conversation-viewing';

/**
 * L'ÉPIAGE, VU DES ÉCRANS (#26258) — l'aperçu TIENT sa conversation tant qu'il
 * est monté ; l'avatar d'une conversation lit SES épieurs, et lui seul se
 * redessine quand ils changent.
 */
export function useConversationPeeking(conversationId: string | undefined): void {
  useEffect(
    () => (conversationId === undefined || conversationId === '' ? undefined : acquireConversationPeeking(conversationId)),
    [conversationId],
  );
}

export function usePeekersIn(conversationId: string | undefined): readonly string[] {
  return useStore(peekingStore, (state) => peekersIn(state, conversationId ?? ''));
}

/**
 * CE QUE LE FIL ANNONCE — ouvert, il dit « est dans la conversation » ; en
 * aperçu (`preview`), il l'épie, jusqu'à ce qu'on y réponde. Rend `true` tant
 * que rien ne doit y être marqué lu.
 */
export function useThreadPresence({ conversationId, preview }: { readonly conversationId: string; readonly preview: boolean }): boolean {
  const [engagedIn, setEngagedIn] = useState<string | null>(null);
  const peeking = preview && engagedIn !== conversationId;

  useEffect(
    () =>
      peeking
        ? onConversationEngaged((engaged) => {
            if (engaged === conversationId) setEngagedIn(engaged);
          })
        : undefined,
    [peeking, conversationId],
  );
  useConversationPeeking(peeking ? conversationId : undefined);
  useConversationViewing(peeking ? undefined : conversationId);
  return peeking;
}

/** Un appel plein écran couvre tout : on n'est plus dans aucune conversation (#9065), et on n'en épie plus aucune. */
export function useThreadPresenceSuspension(suspended: boolean): void {
  useConversationViewingSuspension(suspended);
  useEffect(() => (suspended ? suspendConversationPeeking() : undefined), [suspended]);
}
