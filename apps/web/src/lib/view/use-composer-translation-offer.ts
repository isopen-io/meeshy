import { useEffect, useRef } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import type { ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';

import type { ConversationOfferPort } from '@/lib/translation/conversation-offer-port';

const NO_OFFER = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));

export type ComposerTranslationOffer = {
  readonly kind: ConversationTranslationOfferState['kind'];
  readonly port: ConversationOfferPort | undefined;
};

/**
 * L'OFFRE DE TRADUCTION, VUE DU COMPOSEUR (#26427) — il dit qu'il sait la montrer tant qu'il n'est pas replié, et ce
 * qui la retire : on écrit. Ce qu'elle devient appartient à la visite du fil.
 */
export function useComposerTranslationOffer({ port, text, isFolded }: { readonly port: ConversationOfferPort | undefined; readonly text: string; readonly isFolded: boolean }): ComposerTranslationOffer {
  const { kind } = useStore(port?.state ?? NO_OFFER);
  useEffect(() => (port === undefined || isFolded ? undefined : port.attach()), [port, isFolded]);

  const written = useRef(text);
  useEffect(() => {
    if (written.current === text) return;
    written.current = text;
    port?.tell('typed');
  }, [port, text]);
  return { kind, port };
}
