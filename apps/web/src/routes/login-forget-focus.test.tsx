import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createAccountSwitcher, createAccountVault } from '@/lib/api/accounts';
import { sessionStore, type SessionStorage, type SessionUser } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { LoginForm } from '@/routes/login';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * RETIRER UN COMPTE GARDE SA PLACE AU CLAVIER (#25452) — le ⋯ qui a servi
 * part avec sa ligne : le focus va à la ligne suivante, sinon à la
 * précédente, sinon à « Autre compte », et quand la liste se vide, à
 * l'identifiant du formulaire. Jamais à `<body>`.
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
  act(() => root.unmount());
  container.remove();
  sessionStore.getState().clearSession();
});

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

const ada: SessionUser = { id: 'a1', username: 'ada', displayName: 'Ada' };
const bob: SessionUser = { id: 'b2', username: 'bob', displayName: 'Bob' };
const zoe: SessionUser = { id: 'z3', username: 'zoe', displayName: 'Zoé' };

function mount(users: readonly SessionUser[]) {
  const now = () => Date.now();
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: () => undefined });
  users.forEach((user) => vault.noteActive(user));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<LoginForm accounts={{ vault, switcher }} />));
  return container;
}

const click = (node: Element | null) => act(() => (node as HTMLElement).click());
const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function forget(el: HTMLElement, username: string) {
  click(el.querySelector(`[data-device-account-more="${username}"]`));
  click(el.querySelector('[role="menu"] [role="menuitem"]'));
  await wait(0);
}

const focused = () => document.activeElement;

describe('/login — retirer un compte rend le focus à sa voisine (#25452)', () => {
  test('une ligne suit : le focus y va dès que la ligne sort, et y reste', async () => {
    const el = mount([ada, bob, zoe]);
    const order = [...el.querySelectorAll('[data-device-account]')].map((row) => row.getAttribute('data-device-account'));
    const middle = order[1] ?? '';
    const after = order[2] ?? '';
    await forget(el, middle);
    expect(focused()?.getAttribute('data-device-account')).toBe(after);
    await wait(LAYER_MOTION_MS + 20);
    expect(focused()?.getAttribute('data-device-account')).toBe(after);
  });

  test('la dernière ligne de la liste : le focus remonte à la précédente', async () => {
    const el = mount([ada, bob]);
    const order = [...el.querySelectorAll('[data-device-account]')].map((row) => row.getAttribute('data-device-account'));
    await forget(el, order[1] ?? '');
    await wait(LAYER_MOTION_MS + 20);
    expect(focused()?.getAttribute('data-device-account')).toBe(order[0] ?? '');
  });

  test('le seul compte : « Autre compte » pendant sa sortie, puis l’identifiant du formulaire', async () => {
    const el = mount([bob]);
    await forget(el, 'bob');
    expect(focused()?.hasAttribute('data-login-other-account')).toBe(true);
    await wait(LAYER_MOTION_MS + 20);
    expect(focused()?.id).toBe('login-username');
    expect(focused()).not.toBe(document.body);
  });
});
