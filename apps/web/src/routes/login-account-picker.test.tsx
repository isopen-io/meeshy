import { act } from 'react';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault } from '@/lib/api/accounts';
import type { LoginRequest, LoginResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { sessionStore, type SessionStorage, type SessionUser } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LoginForm } from '@/routes/login';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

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
  act(() => root.unmount());
  container.remove();
  sessionStore.getState().clearSession();
  window.history.replaceState({}, '', '/login');
});

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob' };

function makeAccounts(users: readonly SessionUser[] = []) {
  const now = () => Date.now();
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: () => undefined });
  users.forEach((user) => vault.noteActive(user));
  return { vault, switcher };
}

const refused = async (_request: LoginRequest): Promise<ApiResult<LoginResponseData>> => ({ ok: false, status: 401, error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });

function mount(props: Partial<Parameters<typeof LoginForm>[0]> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<LoginForm notify={() => undefined} passwordLogin={refused} accounts={makeAccounts()} {...props} />));
  return container;
}

const buttonNamed = (el: HTMLElement, name: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === name) ?? null;

const click = (node: Element | null) => act(() => (node as HTMLElement).click());

describe('/login avec des comptes sur l’appareil — la liste remplace le formulaire, comme LoginView', () => {
  test('au repos : la liste et « Autre compte », sans formulaire ni lien e-mail', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    expect(el.querySelector('[data-device-account="bob"]')).not.toBeNull();
    expect(el.querySelector('#login-username')).toBeNull();
    expect(el.querySelector('form')).toBeNull();
    const other = buttonNamed(el, 'Autre compte');
    expect(other?.className).toContain('btn-press');
    expect(other?.style.minHeight).toBe('44px');
  });

  test('« Autre compte » ouvre le formulaire, que « Comptes sauvegardés » referme', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    click(buttonNamed(el, 'Autre compte'));
    expect(el.querySelector('#login-username')).not.toBeNull();
    expect(el.querySelector('[data-device-account="bob"]')).toBeNull();
    const form = el.querySelector('form');
    expect(form?.hasAttribute('data-layer-motion')).toBe(true);
    const saved = buttonNamed(el, 'Comptes sauvegardés');
    expect(saved?.querySelector('svg')?.getAttribute('class')).toContain('rtl:-scale-x-100');
    click(saved);
    expect(el.querySelector('#login-username')).toBeNull();
    expect(el.querySelector('[data-device-account="bob"]')).not.toBeNull();
  });

  test('choisir un compte déconnecté montre ce compte et attend son mot de passe', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    click(el.querySelector('[data-device-account="bob"]'));
    expect(el.querySelector('[data-login-selected-account]')?.textContent).toContain('@bob');
    expect(el.querySelector<HTMLInputElement>('[data-login-selected-account] input[autocomplete="username"]')?.value).toBe('bob');
  });

  test('une adresse transmise ouvre directement le formulaire', () => {
    const el = mount({ accounts: makeAccounts([bob]), email: 'bob@meeshy.example' });
    expect(el.querySelector<HTMLInputElement>('#login-username')?.value).toBe('bob@meeshy.example');
  });

  test('retirer un compte passe par le ⋯ de sa ligne, jamais par une croix au repos', async () => {
    const accounts = makeAccounts([bob]);
    const el = mount({ accounts });
    expect(el.querySelector('[data-device-account-forget="bob"]')).toBeNull();
    const more = el.querySelector<HTMLButtonElement>('[data-device-account-more="bob"]');
    expect(more?.getAttribute('aria-haspopup')).toBe('menu');
    expect(more?.getAttribute('aria-label')).toBe('Retirer Bob de cet appareil');
    expect(more?.style.width).toBe('44px');
    click(more);
    const menu = el.querySelector<HTMLElement>('[role="menu"]');
    expect(menu?.hasAttribute('data-layer-motion')).toBe(true);
    const item = el.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]');
    expect(item?.textContent).toBe('Retirer Bob de cet appareil');
    expect(item?.className).toContain('btn-press-fade');
    click(item);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 20)));
    expect(accounts.vault.list()).toEqual([]);
    expect(el.querySelector('#login-username')).not.toBeNull();
  });
});

describe('/login — le refus se dit juste au-dessus du bouton qui l’a provoqué', () => {
  test('« Rester connecté », puis le refus, puis « Me connecter »', async () => {
    const el = mount({ passwordLogin: async () => ({ ok: false, status: 429, error: 'Too many attempts' }) });
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'carol');
    typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
    await act(async () => {
      el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    const form = el.querySelector('form');
    const order = [...(form?.children ?? [])].map((node) =>
      node.hasAttribute('data-keep-signed-in') || node.querySelector('[data-keep-signed-in]') !== null
        ? 'keep'
        : node.getAttribute('role') === 'alert'
          ? 'refusal'
          : node.getAttribute('type') === 'submit'
            ? 'submit'
            : null,
    ).filter((value) => value !== null);
    expect(order).toEqual(['keep', 'refusal', 'submit']);
  });

  test('« Mot de passe oublié ? » glisse et répond au doigt après un refus', async () => {
    const el = mount();
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'carol');
    typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
    await act(async () => {
      el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    const form = el.querySelector('form');
    const forgot = form?.querySelector<HTMLAnchorElement>('a[href^="/forgot-password"]');
    expect(forgot?.hasAttribute('data-layer-motion')).toBe(true);
    expect(forgot?.className).toContain('btn-press');
  });

  test('« Je veux créer un compte ! » répond au doigt', () => {
    expect(mount().querySelector('[data-login-signup]')?.className).toContain('btn-press');
  });
});
