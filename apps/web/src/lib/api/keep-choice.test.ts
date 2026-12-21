import { describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault } from './accounts';
import { createKeepChoice } from './keep-choice';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

const ada: SessionUser = { id: 'a'.repeat(24), username: 'ada', displayName: 'Ada' };

function device() {
  const now = () => 1_000;
  const store = createSessionStore({ storage: memoryStorage(), now });
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store, now, endServerSession: () => undefined });
  return { store, vault, keepChoice: createKeepChoice({ store, switcher }) };
}

const kept = (store: ReturnType<typeof device>['store']) => {
  const session = store.getState().session;
  return session.status === 'authenticated' ? session.kept !== false : null;
};

describe('le choix « Rester connecté », posé sur la session ouverte', () => {
  test('décoché : la session tenue est marquée non gardée, et le coffre le retient', () => {
    const { store, vault, keepChoice } = device();
    store.getState().establish({ user: ada, token: 't', sessionToken: 's', expiresIn: 3600 });

    keepChoice(false);

    expect(kept(store)).toBe(false);
    expect(vault.list().map((account) => account.keepsSession)).toEqual([false]);
  });

  test('coché : la session est gardée', () => {
    const { store, vault, keepChoice } = device();
    store.getState().establish({ user: ada, token: 't', sessionToken: 's', expiresIn: 3600, kept: false });

    keepChoice(true);

    expect(kept(store)).toBe(true);
    expect(vault.list().map((account) => account.keepsSession)).toEqual([true]);
  });

  test('sans session ouverte, rien n’est écrit', () => {
    const { store, vault, keepChoice } = device();

    keepChoice(false);

    expect(store.getState().session.status).toBe('anonymous');
    expect(vault.list()).toEqual([]);
  });
});
