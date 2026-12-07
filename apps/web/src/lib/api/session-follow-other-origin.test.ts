import { describe, expect, test } from 'bun:test';

import { createAccountCacheShelf } from './account-caches';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';
import { bindDeviceFollow } from './session-follow';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const OLD = 'https://gate.meeshy.me';
const NEW = 'https://api.meeshy.me';
const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

function fakeStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v), removeItem: (k) => void raw.delete(k) };
}

describe('F2 — un onglet ouvert avant un changement d’origine d’API (#21245, config au démarrage du conteneur)', () => {
  test('Ada se reconnecte dans un onglet neuf (nouvelle origine) : l’onglet ancien efface ce qu’Ada est en train d’utiliser', () => {
    const storage = fakeStorage();
    const oldTab = createSessionStore({ storage, now: () => NOW, origin: OLD });
    oldTab.getState().establish({ user: ADA, token: 'jwt-ada-1', sessionToken: 'sess-ada-1', expiresIn: 3600 });
    const listeners = new Map<string, (event: { key?: string | null }) => void>();
    const erased: string[] = [];
    bindDeviceFollow(oldTab, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: (type, l) => void listeners.set(type, l), removeEventListener: () => undefined },
      purge: { storage, origin: OLD, now: () => NOW, cacheStorage: { keys: async () => [], delete: async () => true }, indexedDb: null, publications: { clear: async (id: string) => void erased.push(id) } },
    });

    const newTab = createSessionStore({ storage, now: () => NOW, origin: NEW });
    newTab.getState().restoreSession();
    expect(newTab.getState().session.status).toBe('anonymous');
    newTab.getState().establish({ user: ADA, token: 'jwt-ada-2', sessionToken: 'sess-ada-2', expiresIn: 3600 });
    listeners.get('storage')?.({ key: 'meeshy.session' });

    // Ada est connectée et active dans l'onglet neuf : rien de ce qu'elle laisse sur l'appareil ne doit partir.
    expect(erased).toEqual([]);
  });
});
