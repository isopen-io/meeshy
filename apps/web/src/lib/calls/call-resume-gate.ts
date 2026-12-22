import { appContentFirst, type ContentFirst } from '@/lib/view/content-first';

import { callStore } from './call-store';

/**
 * **LA BANNIÈRE « REPRENDRE L'APPEL » PASSE APRÈS LE CONTENU** (#25659) — son chunk en fait charger vingt et un : sur une
 * story ouverte à froid, ils partaient sur les mêmes connexions que le premier média. Elle attend donc que la route ait
 * montré son contenu (`content-first.ts` : déjà vrai hors de `/story/$post`), sauf si un appel vit sur cet appareil —
 * sa reprise ne se retarde pas.
 */
export function callResumeGate(gate: ContentFirst = appContentFirst): Promise<void> {
  if (callStore.getState().call !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = callStore.subscribe((state) => {
      if (state.call === null) return;
      unsubscribe();
      resolve();
    });
    void gate.shown.then(() => {
      unsubscribe();
      resolve();
    });
  });
}
