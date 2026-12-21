import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { defaultMagicLinkDeps, type MagicLinkPanelDeps } from '@/components/magic-link-panel';
import { createAccountSwitcher, createAccountVault } from '@/lib/api/accounts';
import type { LoginRequest, LoginResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { sessionStore, type SessionStorage, type SessionUser } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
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

const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob Marley' };
const zoe: SessionUser = { id: 'z3', username: 'zoe', displayName: 'Zoé' };

function makeAccounts(users: readonly SessionUser[] = []) {
  const now = () => Date.now();
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: () => undefined });
  users.forEach((user) => vault.noteActive(user));
  return { vault, switcher };
}

function gateway() {
  const logins: LoginRequest[] = [];
  const passwordLogin = async (request: LoginRequest): Promise<ApiResult<LoginResponseData>> => {
    logins.push(request);
    return { ok: false, status: 401, error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' };
  };
  const request: MagicLinkPanelDeps['request'] = async () => ({ ok: true, status: 200, data: { expiresInSeconds: 600 } });
  return { logins, passwordLogin, magicLinkDeps: { ...defaultMagicLinkDeps, request } };
}

function mount(props: Partial<Parameters<typeof LoginForm>[0]> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<LoginForm accounts={makeAccounts()} {...props} />));
  return container;
}

const click = (node: Element | null) => act(() => (node as HTMLElement).click());
const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function submit(el: HTMLElement) {
  await act(async () => {
    el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

describe('/login — un compte de l’appareil choisi se montre, puis demande son seul mot de passe', () => {
  test('la rangée du compte : retour, avatar, nom et @pseudo ; aucun champ d’identifiant à retaper', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    click(el.querySelector('[data-device-account="bob"]'));
    const row = el.querySelector<HTMLElement>('[data-login-selected-account]');
    expect(row?.textContent).toContain('Bob Marley');
    expect(row?.textContent).toContain('@bob');
    const back = row?.querySelector<HTMLButtonElement>('button');
    expect(back?.getAttribute('aria-label')).toBe('Comptes sauvegardés');
    expect(back?.style.width).toBe('44px');
    expect(el.querySelector('#login-username')).toBeNull();
    const hidden = el.querySelector<HTMLInputElement>('input[autocomplete="username"]');
    expect(hidden?.hidden).toBe(true);
    expect(hidden?.value).toBe('bob');
    expect(document.activeElement?.id).toBe('login-password');
    expect(el.querySelector('form')?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('l’envoi part pour le compte choisi', async () => {
    const { logins, passwordLogin } = gateway();
    const el = mount({ accounts: makeAccounts([bob]), passwordLogin });
    click(el.querySelector('[data-device-account="bob"]'));
    typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
    await submit(el);
    expect(logins.map((login) => login.username)).toEqual(['bob']);
  });

  test('le retour rend la liste ; « Autre compte » garde le formulaire complet', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    click(el.querySelector('[data-device-account="bob"]'));
    click(el.querySelector('[data-login-selected-account] button'));
    expect(el.querySelector('[data-device-account="bob"]')).not.toBeNull();
    const other = [...el.querySelectorAll('button')].find((button) => button.textContent === 'Autre compte');
    click(other ?? null);
    expect(el.querySelector('#login-username')).not.toBeNull();
    expect(el.querySelector('[data-login-selected-account]')).toBeNull();
  });
});

describe('/login — la saisie du code ne montre que ses gestes', () => {
  test('ni « Créer un compte » ni l’origine du serveur pendant la saisie ; « Annuler » les rend', async () => {
    const { magicLinkDeps } = gateway();
    const el = mount({ magicLinkDeps, serverLabel: 'localhost:3000' });
    expect(el.querySelector('[data-login-signup]')).not.toBeNull();
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'ada@meeshy.example');
    await submit(el);
    expect(el.querySelector('#verify-email-code')).not.toBeNull();
    expect(el.querySelector('[data-login-signup]')).toBeNull();
    expect(el.querySelector('[data-login-server]')).toBeNull();
  });
});

describe('/login — le second facteur entre et sort en fondu', () => {
  test('le formulaire du code est en mouvement, et « Annuler » rend un formulaire qui entre en fondu', () => {
    act(() => {
      sessionStore.getState().beginTwoFactor({
        twoFactorToken: 'jeton',
        user: { id: '0'.repeat(24), username: 'ada', email: 'ada@meeshy.example', firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada', avatar: '' },
      });
    });
    const el = mount();
    expect(el.querySelector('#login-2fa-code')?.closest('form')?.hasAttribute('data-layer-motion')).toBe(true);
    click([...el.querySelectorAll('button')].find((button) => button.textContent === 'Annuler') ?? null);
    expect(el.querySelector('#login-username')?.closest('form')?.hasAttribute('data-layer-motion')).toBe(true);
  });
});

describe('/login — oublier un compte se voit', () => {
  function forget(el: HTMLElement, username: string) {
    click(el.querySelector(`[data-device-account-more="${username}"]`));
    click(el.querySelector('[role="menu"] [role="menuitem"]'));
  }

  test('la ligne sort en fondu avant de quitter la liste', async () => {
    const accounts = makeAccounts([bob, zoe]);
    const el = mount({ accounts });
    forget(el, 'bob');
    const leaving = el.querySelector('[data-device-account="bob"]')?.closest('li');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    await wait(LAYER_MOTION_MS + 20);
    expect(el.querySelector('[data-device-account="bob"]')).toBeNull();
    expect(accounts.vault.list().map((account) => account.user.username)).toEqual(['zoe']);
  });

  test('le dernier compte oublié rend un formulaire qui entre en fondu', async () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    forget(el, 'bob');
    await wait(LAYER_MOTION_MS + 20);
    expect(el.querySelector('#login-username')?.closest('form')?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('en placement menu, la ligne est la carte : le ⋯ est posé dedans, et le clic droit l’ouvre', () => {
    const el = mount({ accounts: makeAccounts([bob]) });
    const row = el.querySelector<HTMLElement>('[data-device-account="bob"]')?.closest('li');
    expect(row?.style.backgroundColor).toBe('var(--color-ios-card)');
    expect(row?.className).toContain('relative');
    expect(row?.querySelector('[data-device-account-more="bob"]')?.closest('button[data-device-account]')).toBeNull();
    act(() => {
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(el.querySelector('[role="menu"]')).not.toBeNull();
  });
});

describe('/login — le bandeau hors ligne est un statut qui glisse', () => {
  test('role="status" et mouvement', () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      const el = mount();
      const banner = el.querySelector<HTMLElement>('[data-login-offline]');
      expect(banner?.getAttribute('role')).toBe('status');
      expect(banner?.hasAttribute('data-layer-motion')).toBe(true);
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
  });
});
