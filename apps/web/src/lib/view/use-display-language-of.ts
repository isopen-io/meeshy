import { useCallback } from 'react';
import { useStore } from 'zustand/react';

import type { Message } from '@/lib/api/types';
import { translationChoiceStore } from '@/lib/translation/choices';

/** La langue choisie sur un message du fil : son texte, ses pièces, sa copie et son plein écran la lisent ici. */
export function useDisplayLanguageOf(_messageOf: (id: string) => Message | undefined): (id: string) => string | undefined {
  const chosen = useStore(translationChoiceStore, (state) => state.byContent);
  return useCallback((id) => chosen.get(id), [chosen]);
}
