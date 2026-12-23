import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * **LE JOUR DE LA DERNIÈRE OUVERTURE DE LA VUE AMIS, PAR COMPTE** (#26118) — ce qui sépare une suggestion nouvelle
 * d'une suggestion déjà vue. Une commodité d'appareil, sans route : le serveur ne sait pas ce qui a été regardé. Un
 * jour ne recule jamais ; un stockage illisible vaut « jamais ouverte », un stockage qui refuse tient pour la séance.
 */
const STORAGE_KEY = 'meeshy.friends.suggestions-seen';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type SeenDays = Readonly<Record<string, string>>;

function read(storage: SafeStorage): SeenDays {
  try {
    const raw: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && DAY.test(entry[1])));
  } catch {
    return {};
  }
}

export type SuggestionsSeenStore = {
  dayOf(viewerId: string | null): string | null;
  mark(viewerId: string | null, day: string): void;
  subscribe(listener: () => void): () => void;
};

export function createSuggestionsSeenStore(options: { readonly storage?: SafeStorage } = {}): SuggestionsSeenStore {
  const storage = options.storage ?? safeLocalStorage();
  let days = read(storage);
  const listeners = new Set<() => void>();
  const dayOf = (viewerId: string | null): string | null => (viewerId === null ? null : (days[viewerId] ?? null));

  return {
    dayOf,
    mark: (viewerId, day) => {
      const seen = dayOf(viewerId);
      if (viewerId === null || !DAY.test(day) || (seen !== null && seen >= day)) return;
      days = { ...days, [viewerId]: day };
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(days));
      } catch {
        /* Stockage refusé : la date tient pour la séance. */
      }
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
