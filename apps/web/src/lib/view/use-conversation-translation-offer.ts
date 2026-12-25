import { useCallback, useEffect, useMemo, useRef } from 'react';

import type { ConversationOfferReader } from '@/lib/translation/conversation-offer-live';
import { lazyConversationOffer, type ConversationOfferPort } from '@/lib/translation/conversation-offer-port';

type ThreadReader = ConversationOfferReader & { readonly conversationId: string; readonly viewerId: string; readonly hasAccount: boolean };

/**
 * L'OFFRE DE TOUT TRADUIRE, DANS UN FIL OUVERT (#26427) — une visite par conversation et par compte ; un invité, qui
 * n'a pas de compte pour tenir le réglage, n'en a pas.
 */
export function useConversationTranslationOffer(reader: ThreadReader): { readonly port: ConversationOfferPort | undefined; readonly noteTranslated: (suite: readonly string[]) => void } {
  const { conversationId, viewerId, hasAccount, conversationDisplay, accountDisplay } = reader;
  const latest = useRef(reader);
  latest.current = reader;
  const offer = useMemo(
    () =>
      lazyConversationOffer<readonly string[]>(async (stage) =>
        (await import('@/lib/translation/conversation-offer-live')).openDeviceConversationOffer({ stage, conversationId, viewerId, reader: () => latest.current }),
      ),
    [conversationId, viewerId],
  );
  useEffect(() => offer.leave, [offer]);
  useEffect(() => offer.settingsChanged({ conversationDisplay, accountDisplay }), [offer, conversationDisplay, accountDisplay]);
  const noteTranslated = useCallback((suite: readonly string[]): void => (latest.current.hasAccount ? offer.noteTranslated(suite) : undefined), [offer]);
  return { port: hasAccount ? offer.port : undefined, noteTranslated };
}
