import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { SYNC_PILL_DEFAULTS } from './sync-pill-filter';
import { createSyncPillPreferencesStore, SYNC_PILL_STORAGE_KEY } from './sync-pill-preferences';

const memoire = (initial: Record<string, string> = {}): SafeStorage & { readonly lu: () => Record<string, string> } => {
  const data = { ...initial };
  return {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
    lu: () => data,
  };
};

describe('les réglages de la pastille sur l’appareil (#25339)', () => {
  test('sans rien d’enregistré, ce sont les défauts', () => {
    expect(createSyncPillPreferencesStore({ storage: memoire() }).get()).toEqual(SYNC_PILL_DEFAULTS);
  });

  test('un réglage changé se relit après un rechargement', () => {
    const storage = memoire();
    createSyncPillPreferencesStore({ storage }).set({ typingInGroups: true, showsGame: false });
    expect(createSyncPillPreferencesStore({ storage }).get()).toEqual({ ...SYNC_PILL_DEFAULTS, typingInGroups: true, showsGame: false });
  });

  test('un changement prévient ses abonnés, un geste sans effet ne les dérange pas', () => {
    const store = createSyncPillPreferencesStore({ storage: memoire() });
    let appels = 0;
    store.subscribe(() => {
      appels += 1;
    });
    store.set({ typingInDirect: true });
    store.set({ showsOutbox: false });
    expect(appels).toBe(1);
  });

  test('un stockage qui refuse laisse le réglage valable pour la séance', () => {
    const refus: SafeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    const store = createSyncPillPreferencesStore({ storage: refus });
    store.set({ showsConnection: false });
    expect(store.get().showsConnection).toBe(false);
  });

  test('une charge ancienne ou abîmée ne fait rien tomber', () => {
    const storage = memoire({ [SYNC_PILL_STORAGE_KEY]: '{"showsGame":false' });
    expect(createSyncPillPreferencesStore({ storage }).get()).toEqual(SYNC_PILL_DEFAULTS);
  });
});
