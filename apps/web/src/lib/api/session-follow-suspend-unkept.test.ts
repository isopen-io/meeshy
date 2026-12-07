import { describe, expect, test } from 'bun:test';

import { createAccountCacheShelf } from './account-caches';
import { createAccountSwitcher, createAccountVault } from './accounts';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';
import { bindDeviceFollow } from './session-follow';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ORIGIN = 'https://gate.test';
const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

function fakeStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v), removeItem: (k) => void raw.delete(k) };
}

const purgeOf = (storage: SessionStorage, erased: string[]) => ({
  storage,
  origin: ORIGIN,
  now: () => NOW,
  cacheStorage: { keys: async () => [], delete: async () => true },
  indexedDb: null,
  publications: { clear: async (id: string) => void erased.push(id) },
});

describe('F2 — mettre de côté un compte qui ne garde pas sa session', () => {
  test('un seul onglet : la mise de côté ne touche pas aux publications non envoyées d’Ada', () => {
    const storage = fakeStorage();
    const tab = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    tab.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    const erased: string[] = [];
    bindDeviceFollow(tab, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: () => undefined, removeEventListener: () => undefined },
      purge: purgeOf(storage, erased),
    });
    const vault = createAccountVault({ storage, now: () => NOW, origin: ORIGIN });
    vault.noteActive(ADA, false);
    const closed: string[] = [];
    createAccountSwitcher({ vault, store: tab, now: () => NOW, endServerSession: (s) => void closed.push(s.token) }).suspend();

    expect(closed).toEqual(['jwt-ada']);
    expect(tab.getState().session.status).toBe('anonymous');
    expect(erased).toEqual([]);
  });

  test('deux onglets : le MÊME geste fait effacer par l’onglet qui suit les publications non envoyées d’Ada', () => {
    const storage = fakeStorage();
    const tabA = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    tabA.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    const tabB = createSessionStore({ storage, now: () => NOW, origin: ORIGIN });
    tabB.getState().restoreSession();
    const listeners = new Map<string, (event: { key?: string | null }) => void>();
    const erased: string[] = [];
    bindDeviceFollow(tabB, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: (type, l) => void listeners.set(type, l), removeEventListener: () => undefined },
      purge: purgeOf(storage, erased),
    });

    const vault = createAccountVault({ storage, now: () => NOW, origin: ORIGIN });
    vault.noteActive(ADA, false);
    createAccountSwitcher({ vault, store: tabA, now: () => NOW, endServerSession: () => undefined }).suspend();
    listeners.get('storage')?.({ key: 'meeshy.session' });

    expect(tabB.getState().session.status).toBe('anonymous');
    
    expect(erased).toEqual([]);
  });
});
