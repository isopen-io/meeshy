import { act } from 'react';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault } from '@/lib/api/accounts';
import type { LoginRequest, LoginResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { PRODUCTION_ORIGIN } from '@/lib/api/production-origin';
import { sessionStore, type SessionStorage, type SessionUser } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LoginForm } from '@/routes/login';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * LES COMPTES DE L'APPAREIL À L'ÉCRAN DE CONNEXION (#8286) — la liste (avatar,
 * nom, @pseudo), la bascule SANS mot de passe vers un compte gardé, et la case
 * « Rester connecté », proposée à chaque compte (#24012).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/login' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  sessionStore.getState().clearSession();
  window.history.replaceState({}, '', '/login');
});

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

const alice: SessionUser = { id: 'a1', username: 'alice', displayName: 'Alice' };
const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob' };

function makeAccounts() {
  const now = () => Date.now();
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: () => undefined });
  return { vault, switcher };
}

function withSuspended(accounts: ReturnType<typeof makeAccounts>, user: SessionUser, token: string) {
  sessionStore.getState().establish({ user, token, sessionToken: `s-${token}`, expiresIn: 3600 });
  accounts.vault.noteActive(user);
  accounts.switcher.suspend();
}

function loginStub() {
  const calls: LoginRequest[] = [];
  const login = async (request: LoginRequest): Promise<ApiResult<LoginResponseData>> => {
    calls.push(request);
    return { ok: false, status: 401, error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' };
  };
  return { calls, login };
}

function mount(accounts: ReturnType<typeof makeAccounts>, login = loginStub().login) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<LoginForm passwordLogin={login} accounts={accounts} />);
  });
  return container;
}

function openForm(el: HTMLElement) {
  const other = [...el.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Autre compte');
  if (other !== undefined) act(() => other.click());
}

async function submit(el: HTMLElement) {
  openForm(el);
  typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'carol');
  typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
  await act(async () => {
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

const activeToken = () => {
  const session = sessionStore.getState().session;
  return session.status === 'authenticated' ? session.token : null;
};

describe('la liste des comptes de l’appareil', () => {
  test('montre avatar, nom et @pseudo, et dit quel compte s’ouvre sans mot de passe', () => {
    const accounts = makeAccounts();
    withSuspended(accounts, alice, 'tA');
    const el = mount(accounts);

    const row = el.querySelector('[data-device-account="alice"]');
    expect(row?.textContent).toContain('Alice');
    expect(row?.textContent).toContain('@alice');
    expect(row?.textContent).toContain('Connecté');
  });

  test('un nom d’affichage vide laisse la place au pseudo (mesuré sur staging)', () => {
    const accounts = makeAccounts();
    accounts.vault.noteActive({ id: 'c3', username: 'carol', displayName: '' });
    const el = mount(accounts);

    expect(el.querySelector('[data-device-account="carol"] .truncate.text-body')?.textContent).toBe('carol');
  });

  test('toucher un compte gardé l’ouvre, sans mot de passe', () => {
    const accounts = makeAccounts();
    withSuspended(accounts, alice, 'tA');
    const stub = loginStub();
    const el = mount(accounts, stub.login);

    act(() => {
      (el.querySelector('[data-device-account="alice"]') as HTMLButtonElement).click();
    });

    expect(activeToken()).toBe('tA');
    expect(stub.calls).toEqual([]);
  });

  test('toucher un compte déconnecté préremplit son identifiant et attend le mot de passe', () => {
    const accounts = makeAccounts();
    accounts.vault.noteActive(bob);
    const el = mount(accounts);

    act(() => {
      (el.querySelector('[data-device-account="bob"]') as HTMLButtonElement).click();
    });

    expect(activeToken()).toBeNull();
    expect(el.querySelector<HTMLInputElement>('[data-login-selected-account] input[autocomplete="username"]')?.value).toBe('bob');
    expect(el.querySelector('#login-password')).not.toBeNull();
  });

  test('le ⋯ de la ligne retire le compte de l’appareil', async () => {
    const accounts = makeAccounts();
    accounts.vault.noteActive(bob);
    const el = mount(accounts);

    act(() => {
      (el.querySelector('[data-device-account-more="bob"]') as HTMLButtonElement).click();
    });
    act(() => {
      (el.querySelector('[role="menu"] [role="menuitem"]') as HTMLButtonElement).click();
    });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 20)));

    expect(el.querySelector('[data-device-account="bob"]')).toBeNull();
    expect(accounts.vault.list()).toEqual([]);
  });
});

describe('« Rester connecté »', () => {
  test('est proposée, cochée, au premier compte du navigateur aussi (#24012)', async () => {
    const accounts = makeAccounts();
    const stub = loginStub();
    const el = mount(accounts, stub.login);

    expect(el.querySelector<HTMLInputElement>('[data-keep-signed-in] input[type="checkbox"]')?.checked).toBe(true);
    await submit(el);
    expect(stub.calls[0]).toEqual({ username: 'carol', password: 'secret-1', rememberDevice: true });
  });

  test('est proposée, cochée, dès qu’un autre compte garde sa session', async () => {
    const accounts = makeAccounts();
    withSuspended(accounts, alice, 'tA');
    const stub = loginStub();
    const el = mount(accounts, stub.login);
    openForm(el);

    const box = el.querySelector<HTMLInputElement>('[data-keep-signed-in] input[type="checkbox"]');
    expect(box?.checked).toBe(true);
    await submit(el);
    expect(stub.calls[0]).toEqual({ username: 'carol', password: 'secret-1', rememberDevice: true });
  });

  test('décochée, la session du nouveau compte ne sera pas gardée', async () => {
    const accounts = makeAccounts();
    withSuspended(accounts, alice, 'tA');
    const stub = loginStub();
    const el = mount(accounts, stub.login);
    openForm(el);

    act(() => {
      el.querySelector<HTMLInputElement>('[data-keep-signed-in] input[type="checkbox"]')?.click();
    });
    await submit(el);
    expect(stub.calls[0]?.rememberDevice).toBe(false);
  });

  test('le choix est retenu pour le compte qui vient de se connecter', () => {
    const accounts = makeAccounts();
    withSuspended(accounts, alice, 'tA');
    const el = mount(accounts);
    openForm(el);

    act(() => {
      el.querySelector<HTMLInputElement>('[data-keep-signed-in] input[type="checkbox"]')?.click();
    });
    act(() => {
      sessionStore.getState().establish({ user: bob, token: 'tB', sessionToken: 's-tB', expiresIn: 3600 });
    });

    expect(accounts.vault.list().find((account) => account.user.id === 'b2')?.keepsSession).toBe(false);
  });
});

describe('sept sessions gardées en production (#21245)', () => {
  test('la 8e connexion ferme côté serveur la session gardée la moins récemment utilisée, son compte reste listé', () => {
    const clock = { now: Date.now() };
    const now = () => clock.now;
    const ended: string[] = [];
    const vault = createAccountVault({ storage: memoryStorage(), now, origin: PRODUCTION_ORIGIN });
    const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: (session) => void ended.push(session.token) });
    const accounts = { vault, switcher };
    Array.from({ length: 7 }, (_, index) => {
      clock.now += 1000;
      withSuspended(accounts, { id: `u${index + 1}`, username: `user${index + 1}` }, `t${index + 1}`);
    });
    mount(accounts);

    clock.now += 1000;
    act(() => {
      sessionStore.getState().establish({ user: bob, token: 'tB', sessionToken: 's-tB', expiresIn: 3600 });
    });

    expect(ended).toEqual(['t1']);
    expect(vault.list()).toHaveLength(8);
    expect(vault.hasPreservedSession('u1')).toBe(false);
    expect(vault.hasPreservedSession('u2')).toBe(true);
  });
});
