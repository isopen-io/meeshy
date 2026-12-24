import { useStore } from 'zustand/react';

import { translationDisplayIn, translationDisplayOf } from '@/lib/api/preferences';
import type { Conversation } from '@/lib/api/types';
import { conversationStore } from '@/lib/conversation-store';

import { useConversationPreferences } from './use-conversation-preferences';
import { useDisplayLanguages, useDisplayPrism } from './use-display-languages';

const useChosenDisplay = (conversationId: string | undefined): unknown =>
  useStore(conversationStore, (state) => (conversationId === undefined ? undefined : state.overrides[conversationId]?.preferences?.translationDisplay));

/** « Traduction » de cette conversation : ce que la personne vient de choisir, avant que le serveur le confirme. */
export function useConversationTranslationDisplay(conversation: Conversation | undefined): unknown {
  return useChosenDisplay(conversation?.id) ?? translationDisplayOf(conversation);
}

/** Ce que le fil MONTRE sans geste (#26314) : le réglage de la conversation, puis celui du compte. */
export const useThreadDisplayLanguages = (conversation: Conversation | undefined): readonly string[] => useDisplayLanguages(useConversationTranslationDisplay(conversation));

/** Ce que montre un écran d'UNE conversation qui n'en porte pas l'objet (médias, épinglés) : son réglage, puis celui du compte. */
export function useConversationDisplayLanguages(conversationId: string): readonly string[] {
  const displayPrismOf = useDisplayPrism();
  const preferencesOf = useConversationPreferences();
  const chosen = useChosenDisplay(conversationId);
  return displayPrismOf(chosen ?? translationDisplayIn(preferencesOf(conversationId)));
}
