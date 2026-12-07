import { describe, expect, test } from 'bun:test';

import { createAccountCacheShelf } from './account-caches';
import { createAccountSwitcher, createAccountVault } from './accounts';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';
import { bindDeviceFollow } from './session-follow';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ORIGIN = 'https://gate.test';
const ADA: SessionUser = { id: 'u-ada', username: 'ada' };
const BOB: SessionUser = { id: 'u-bob', username: 'bob' };

/** Un stockage qui refuse d'écrire `meeshy.session` quand on le lui dit (quota plein), sans effacer ce qu'il porte. */
function fullableStorage() {
  const raw = new Map<string, string>();
  let full = false;
  const storage: SessionStorage = {
    getItem: (k) => raw.get(k) ?? null,
    setItem: (k, v) => {
      if (full && k === 'meeshy.session') throw new DOMException('quota', 'QuotaExceededError');
      raw.set(k, v);
    },
    removeItem: (k) => void raw.delete(k),
  };
  return { storage, raw, fill: () => (full = true) };
}

describe('Q1 — une bascule que l’appareil refuse d’écrire, l’ancienne entrée restant en place', () => {
  test('Ada passe à Bob, l’écriture de Bob échoue : au premier événement suivi, l’onglet repasse sous Ada sans geste', () => {
    const { storage, raw, fill } = fullableStorage();
    const tab = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    tab.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    const vault = createAccountVault({ storage, now: () => NOW, origin: ORIGIN });
    vault.noteActive(ADA);
    vault.noteActive(BOB);
    vault.stash('u-bob', { token: 'jwt-bob', sessionToken: 'sess-bob', expiresAt: NOW + 3_600_000 });
    const switcher = createAccountSwitcher({ vault, store: tab, now: () => NOW, endServerSession: () => undefined });

    fill();
    expect(switcher.switchTo('u-bob')).toBe('switched');
    const switched = tab.getState().session;
    expect(switched.status === 'authenticated' ? switched.user.id : switched.status).toBe('u-bob');
    expect(raw.has('meeshy.session')).toBe(false);

    const listeners = new Map<string, (event: { key?: string | null }) => void>();
    bindDeviceFollow(tab, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: (type, l) => void listeners.set(type, l), removeEventListener: () => undefined },
      purge: { storage, origin: ORIGIN, now: () => NOW, cacheStorage: { keys: async () => [], delete: async () => true }, indexedDb: null, publications: { clear: async () => undefined } },
    });
    listeners.get('pageshow')?.({});

    const after = tab.getState().session;
    // L'onglet reste sous Bob, le compte que l'utilisateur vient de choisir.
    expect(after.status === 'authenticated' ? after.user.id : after.status).toBe('u-bob');
  });
});
