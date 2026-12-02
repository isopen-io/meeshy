import { createStore } from 'zustand/vanilla';

/**
 * L'OUVERTURE DES RÉSULTATS D'UN SONDAGE (#12639) — le menu d'appui long
 * (« Voir les résultats ») et la bulle du sondage actionnent le même magasin ;
 * la bulle VISÉE monte la feuille (`poll-card.tsx`), aucun hôte de plus dans
 * le fil. Mémoire seule, rien de persisté.
 */
export type PollResultsTarget = { readonly conversationId: string; readonly messageId: string };

export type PollResultsState = {
  readonly target: PollResultsTarget | null;
  open(target: PollResultsTarget): void;
  close(): void;
};

export const pollResultsStore = createStore<PollResultsState>((set, get) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => {
    if (get().target !== null) set({ target: null });
  },
}));

export const openPollResults = (target: PollResultsTarget): void => pollResultsStore.getState().open(target);
