import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * **LE JOUR DE LA DERNIÈRE OUVERTURE DE LA VUE AMIS, PAR COMPTE** (#26118) — ce qui sépare une suggestion nouvelle
 * d'une suggestion déjà vue. Une commodité d'appareil, sans route : le serveur ne sait pas ce qui a été regardé. Une
 * clé par compte, la date telle quelle : la porte « Amis » est du premier rendu, elle ne décode rien. Un jour ne recule
 * jamais ; un stockage qui refuse tient pour la séance.
 */
const keyOf = (viewerId: string): string => `meeshy.friends.suggestions-seen.${viewerId}`;

export type SuggestionsSeenStore = {
  dayOf(viewerId: string | null): string | null;
  mark(viewerId: string | null, day: string): void;
  /** Oublie le jour d'un compte : l'instance est partagée par toute une suite de tests. */
  forget(viewerId: string): void;
  subscribe(listener: () => void): () => void;
};

export function createSuggestionsSeenStore(storage: SafeStorage = safeLocalStorage()): SuggestionsSeenStore {
  const session = new Map<string, string>();
  const listeners = new Set<() => void>();
  const dayOf = (viewerId: string | null): string | null => (viewerId === null ? null : (session.get(viewerId) ?? storage.getItem(keyOf(viewerId))));

  return {
    dayOf,
    mark: (viewerId, day) => {
      if (viewerId === null || (dayOf(viewerId) ?? '') >= day) return;
      session.set(viewerId, day);
      try {
        storage.setItem(keyOf(viewerId), day);
      } catch {
        /* Stockage refusé : la date tient pour la séance. */
      }
      for (const listener of listeners) listener();
    },
    forget: (viewerId) => {
      session.delete(viewerId);
      storage.removeItem(keyOf(viewerId));
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** L'UNIQUE instance que l'application partage. */
export const suggestionsSeen = createSuggestionsSeenStore();
