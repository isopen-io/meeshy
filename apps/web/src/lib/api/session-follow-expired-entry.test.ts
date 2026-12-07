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

const quietDevice = (storage: SessionStorage, erased: string[], now: () => number) => ({
  storage,
  now,
  cacheStorage: { keys: async () => [], delete: async () => true },
  publications: { clear: async (id: string) => void erased.push(id) },
});

describe('une session refusée dont l’entrée a déjà été purgée sans effacement', () => {
  test('un onglet neuf purge l’entrée échue (restoreSession) ; le 401 de l’onglet ancien n’efface plus rien de ce qu’Ada laisse sur l’appareil', () => {
    const storage = fakeStorage();
    let now = T0;
    const tabA = createSessionStore({ storage, now: () => now });
    tabA.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });
    const unbind = bindDeviceFollow(tabA, {
      shelf: createAccountCacheShelf(storage),
      target: { addEventListener: () => undefined, removeEventListener: () => undefined },
      purge: quietDevice(storage, [], () => now),
    });

    now = T0 + 2 * 3600 * 1000;
    const tabB = createSessionStore({ storage, now: () => now });
    tabB.getState().restoreSession();
    expect(storage.raw.has('meeshy.session')).toBe(false);

    const erased: string[] = [];
    endRevokedSession(tabA, quietDevice(storage, erased, () => now));
    unbind();

    expect(tabA.getState().session.status).toBe('anonymous');
    expect(erased).toEqual(['u-ada']);
  });
});
