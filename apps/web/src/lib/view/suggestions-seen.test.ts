import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { createSuggestionsSeenStore } from './suggestions-seen';

const memory = (seed: Readonly<Record<string, string>> = {}): SafeStorage => {
  const map = new Map(Object.entries(seed));
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) };
};

describe('le jour de la dernière ouverture de la vue Amis', () => {
  test('il se tient par compte et survit à un rechargement', () => {
    const storage = memory();
    createSuggestionsSeenStore(storage).mark('u-1', '2026-12-23');
    const reloaded = createSuggestionsSeenStore(storage);
    expect(reloaded.dayOf('u-1')).toBe('2026-12-23');
    expect(reloaded.dayOf('u-2')).toBeNull();
  });

  test('il ne recule jamais, et ne prévient que d’un changement', () => {
    const store = createSuggestionsSeenStore(memory());
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    store.mark('u-1', '2026-12-23');
    store.mark('u-1', '2026-12-22');
    store.mark('u-1', '2026-12-23');
    store.mark(null, '2026-12-24');
    expect(store.dayOf('u-1')).toBe('2026-12-23');
    expect(told).toBe(1);
  });

  test('oublier un compte rend ses suggestions nouvelles, sans toucher aux autres', () => {
    const storage = memory();
    const store = createSuggestionsSeenStore(storage);
    store.mark('u-1', '2026-12-23');
    store.mark('u-2', '2026-12-23');
    store.forget('u-1');
    expect(store.dayOf('u-1')).toBeNull();
    expect(createSuggestionsSeenStore(storage).dayOf('u-1')).toBeNull();
    expect(store.dayOf('u-2')).toBe('2026-12-23');
  });

  test('un stockage qui refuse laisse la porte utilisable', () => {
    const refusing = createSuggestionsSeenStore({
      ...memory(),
      setItem: () => {
        throw new Error('quota');
      },
    });
    refusing.mark('u-1', '2026-12-23');
    expect(refusing.dayOf('u-1')).toBe('2026-12-23');
  });
});
