import { useStore } from 'zustand/react';

import type { Message } from '@/lib/api/types';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { translationChoiceStore } from '@/lib/translation/choices';

import { MessageTranslationMark, useMessageTranslation } from './message-translation-mark';

/**
 * LE GESTE DE TRADUCTION D'UN VOCAL EN PLEIN ÉCRAN (#26318) — celui de sa bulle :
 * la même marque, la même feuille, les mêmes demandes. Le lecteur ne tient aucun
 * parcours à lui.
 */
export function ViewerMessageTranslation({ message, languages }: { readonly message: Message; readonly languages: readonly string[] }) {
  const chosen = useStore(translationChoiceStore, (state) => state.byContent.get(message.id));
  const translation = useMessageTranslation({ message, chosen, languages, isProtected: !isOpenToTranslation(message), isFullscreen: true });
  return translation === null ? null : <MessageTranslationMark translation={translation} message={message} onMedia />;
}
