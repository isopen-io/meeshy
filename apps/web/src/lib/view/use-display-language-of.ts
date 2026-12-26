import { useCallback } from 'react';

import type { Message } from '@/lib/api/types';
import { translationChoiceStore } from '@/lib/translation/choices';
import { useStandingLanguageOf, type ReadContent } from '@/lib/translation/standing-choice';

import { translatedLanguagesOf } from './message';

export const readMessage = (message: Message): ReadContent => ({ id: message.id, originalLanguage: message.originalLanguage, languages: translatedLanguagesOf(message), editedAt: message.editedAt });

/** La langue choisie sur un message du fil, tant qu'elle vaut encore : son texte, ses pièces, sa copie et son plein écran la lisent ici. */
export function useDisplayLanguageOf(messageOf: (id: string) => Message | undefined): (id: string) => string | undefined {
  const standing = useStandingLanguageOf();
  return useCallback(
    (id) => {
      const message = translationChoiceStore.getState().byContent.has(id) ? messageOf(id) : undefined;
      return message === undefined ? undefined : standing(readMessage(message));
    },
    [messageOf, standing],
  );
}
