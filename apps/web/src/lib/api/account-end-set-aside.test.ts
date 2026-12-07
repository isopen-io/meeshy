import { describe, expect, test } from 'bun:test';

import { forgetPendingAccountEnds } from './account-end';
import { createAccountSwitcher, createAccountVault } from './accounts';
import { endRefusedSession } from './client';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const ADA: SessionUser = { id: 'u-ada', username: 'ada' };

function fakeStorage(): SessionStorage & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return { raw, getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v), removeItem: (k) => void raw.delete(k) };
}

const unloadable = (): Promise<never> => Promise.reject(new Error('Failed to fetch dynamically imported module'));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const quietDevice = (storage: SessionStorage, erased: string[]) => ({
  storage,
  cacheStorage: { keys: async () => [], delete: async () => true },
  indexedDb: null,
  publications: { clear: async (id: string) => void erased.push(id) },
});

describe('une fin notée survit à la reconnexion du compte', () => {
  test('Ada refusée (morceau absent), reconnectée, puis mise de côté : le chargement suivant efface ses publications non envoyées', async () => {
    const storage = fakeStorage();
    const tab = createSessionStore({ storage, now: () => NOW, origin: 'https://gate.test' });
    tab.getState().establish({ user: ADA, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3600 });

    endRefusedSession(tab, { load: unloadable, storage });
    await settle();

    tab.getState().establish({ user: ADA, token: 'jwt-ada-2', sessionToken: 'sess-ada-2', expiresIn: 3600 });
    const vault = createAccountVault({ storage, now: () => NOW, origin: 'https://gate.test' });
    vault.noteActive(ADA);
    const switcher = createAccountSwitcher({ vault, store: tab, now: () => NOW, endServerSession: () => undefined });
    switcher.suspend();
    expect(vault.hasPreservedSession('u-ada')).toBe(true);

    const nextLoad = createSessionStore({ storage, now: () => NOW, origin: 'https://gate.test' });
    nextLoad.getState().restoreSession();
    const erased: string[] = [];
    forgetPendingAccountEnds(nextLoad, { ...quietDevice(storage, erased), origin: 'https://gate.test', now: () => NOW });

    expect(erased).toEqual([]);
  });
});
