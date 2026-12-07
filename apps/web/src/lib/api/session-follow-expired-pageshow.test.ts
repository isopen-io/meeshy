import { describe, expect, test } from 'bun:test';

import { createAccountCacheShelf } from './account-caches';
import { endRevokedSession } from './account-end';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';
import { bindDeviceFollow } from './session-follow';

const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

function fakeStorage(): SessionStorage & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return { raw, getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v), removeItem: (k) => void raw.delete(k) };
}

describe('un SEUL onglet, revenu du cache de navigation après l’échéance', () => {
  test('pageshow fait suivre l’appareil (entrée échue ⇒ anonyme) : rien de ce qu’Ada laisse n’est effacé, ni alors ni plus tard', () => {
    const storage = fakeStorage();
    let now = T0;
    const tab = createSessionStore({ storage, now: () => now });
    tab.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    const listeners = new Map<string, (event: { key?: string | null }) => void>();
    const erased: string[] = [];
    const device = {
      storage,
      now: () => now,
      cacheStorage: { keys: async () => [], delete: async () => true },
      indexedDb: null,
      publications: { clear: async (id: string) => void erased.push(id) },
    };
    bindDeviceFollow(tab, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: (type, l) => void listeners.set(type, l), removeEventListener: () => undefined },
      purge: device,
    });

    now = T0 + 2 * 3600 * 1000;
    listeners.get('pageshow')?.({});

    expect(tab.getState().session.status).toBe('anonymous');
    endRevokedSession(tab, device);
    const nextLoad = createSessionStore({ storage, now: () => now });
    nextLoad.getState().restoreSession();
    expect(storage.raw.has('meeshy.session')).toBe(false);
    expect(erased).toEqual(['u-ada']);
  });
});
