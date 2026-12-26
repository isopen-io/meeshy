import { useCallback, useEffect, useRef, useState } from 'react';

import type { ConversationOffer, ConversationOfferReader } from '@/lib/translation/conversation-offer-port';

/**
 * L'OFFRE DE TOUT TRADUIRE, DANS UN FIL OUVERT (#26427) — une visite par conversation et par compte ; un invité, qui
 * n'a pas de compte pour tenir le réglage, n'en a pas. Tout ce qu'elle est (la loi, la mémoire, l'écriture, ses vues)
 * se charge au premier geste de traduction : le fil que personne ne traduit n'en paie que ce crochet.
 */
export function useConversationTranslationOffer(reader: ConversationOfferReader): { readonly offer: ConversationOffer | undefined; readonly noteTranslated: (messageId: string) => void } {
  const { conversationId, viewerId, conversationDisplay, accountDisplay } = reader;
  const latest = useRef(reader);
  latest.current = reader;
  const [offer, setOffer] = useState<ConversationOffer>();
  useEffect(() => offer?.leave, [offer]);
  useEffect(() => () => setOffer(undefined), [conversationId, viewerId]);
  useEffect(() => offer?.settingsChanged({ conversationDisplay, accountDisplay }), [offer, conversationDisplay, accountDisplay]);
  const noteTranslated = useCallback((messageId: string): void => {
    if (latest.current.hasAccount)
      void import('@/lib/translation/conversation-offer-live').then(
        (live) => live.noteTranslatedMessage(latest, messageId, setOffer),
        () => undefined,
      );
  }, []);
  return { offer, noteTranslated };
}
