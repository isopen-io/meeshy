import { useEffect, useRef } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import type { ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';

import { translateTranslationSheet } from '@/lib/i18n-translation-sheet-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ConversationOfferPort } from '@/lib/translation/conversation-offer-visit';

import { useTranslationSheetCatalog } from './translation-sheet-words';

const NO_OFFER = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));

export type ComposerTranslationOffer = {
  /** `none` aussi tant que ses phrases arrivent. */
  readonly kind: ConversationTranslationOfferState['kind'];
  /** La phrase de la bande, dite aussi au lecteur d'écran. */
  readonly sentence: string;
  readonly port: ConversationOfferPort | undefined;
};

/**
 * L'OFFRE DE TRADUCTION, VUE DU COMPOSEUR (#26427) — il dit qu'il sait la montrer tant qu'il n'est pas replié, et ce
 * qui la retire : on écrit. Ce qu'elle devient appartient à la visite du fil.
 */
export function useComposerTranslationOffer({ port, text, isFolded, language }: { readonly port: ConversationOfferPort | undefined; readonly text: string; readonly isFolded: boolean; readonly language: InterfaceLanguage }): ComposerTranslationOffer {
  const { kind } = useStore(port?.state ?? NO_OFFER);
  const hasWords = useTranslationSheetCatalog(language, kind !== 'none');

  useEffect(() => (port === undefined || isFolded ? undefined : port.attach()), [port, isFolded]);

  const written = useRef(text);
  useEffect(() => {
    if (written.current === text) return;
    written.current = text;
    port?.typed();
  }, [port, text]);

  if (kind === 'none' || !hasWords) return { kind: 'none', sentence: '', port };
  return { kind, sentence: translateTranslationSheet(language, kind === 'offer' ? 'translation_sheet.setting.conversation' : 'translation_sheet.offer.active'), port };
}
