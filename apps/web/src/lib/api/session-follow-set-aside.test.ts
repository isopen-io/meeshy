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

describe('un onglet qui suit un compte mis de côté ne l’efface pas', () => {
  test('Ada mise de côté dans l’onglet A (session gardée au coffre) : l’onglet B la quitte sans effacer ses publications', () => {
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
      purge: {
        storage,
        origin: ORIGIN,
        now: () => NOW,
        cacheStorage: { keys: async () => [], delete: async () => true },
        indexedDb: null,
        publications: { clear: async (id: string) => void erased.push(id) },
      },
    });

    const vault = createAccountVault({ storage, now: () => NOW, origin: ORIGIN });
    vault.noteActive(ADA);
    createAccountSwitcher({ vault, store: tabA, now: () => NOW, endServerSession: () => undefined }).suspend();
    expect(vault.hasPreservedSession('u-ada')).toBe(true);
    listeners.get('storage')?.({ key: 'meeshy.session' });

    expect(tabB.getState().session.status).toBe('anonymous');
    expect(erased).toEqual([]);
  });
});
