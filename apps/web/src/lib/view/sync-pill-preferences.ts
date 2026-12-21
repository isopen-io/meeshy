import { useSyncExternalStore } from 'react';

import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { parseSyncPillPreferences, type SyncPillPreferences } from './sync-pill-filter';

/**
 * **CE QUE L'UTILISATEUR CHOISIT DE VOIR DANS LA PASTILLE, SUR CET APPAREIL** (#25339) — miroir de
 * `SyncPillPreferencesStore` (iOS, #25336). Une commodité par appareil, jamais un réglage de compte : rien ne part au
 * serveur, et un stockage qui refuse laisse le réglage valable pour la séance.
 */
export const SYNC_PILL_STORAGE_KEY = 'meeshy.sync-pill.v1';

export type SyncPillPreferencesStore = {
  get(): SyncPillPreferences;
  set(patch: Partial<SyncPillPreferences>): void;
  subscribe(listener: () => void): () => void;
};

export function createSyncPillPreferencesStore(options: { readonly storage?: SafeStorage } = {}): SyncPillPreferencesStore {
  const storage = options.storage ?? safeLocalStorage();
  let current = readStored(storage);
  const listeners = new Set<() => void>();

  return {
    get: () => current,
    set: (patch) => {
      const next: SyncPillPreferences = { ...current, ...patch };
      const changed = (Object.keys(next) as (keyof SyncPillPreferences)[]).some((key) => next[key] !== current[key]);
      if (!changed) return;
      current = next;
      try {
        storage.setItem(SYNC_PILL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* Stockage refusé : le réglage tient pour la séance. */
      }
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

function readStored(storage: SafeStorage): SyncPillPreferences {
  try {
    return parseSyncPillPreferences(storage.getItem(SYNC_PILL_STORAGE_KEY));
  } catch {
    return parseSyncPillPreferences(null);
  }
}

/** L'UNIQUE instance que l'application partage. */
export const syncPillPreferences = createSyncPillPreferencesStore();

export function useSyncPillPreferences(store: SyncPillPreferencesStore = syncPillPreferences): SyncPillPreferences {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
