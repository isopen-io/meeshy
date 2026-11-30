import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { sessionStore } from '@/lib/api/session';
import { LoginDoors } from '@/routes/login';
import SignupScreen from '@/routes/signup';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * UN IDENTIFIANT N'EST PAS DE LA PROSE (#21151) — le correcteur du navigateur
 * ne souligne ni ne réécrit l'identifiant de connexion ni l'adresse
 * d'inscription, et le code de second facteur s'arrête à ses six chiffres.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/login?methode=password' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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
    sessionStore.getState().clearSession();
  });
  container.remove();
  window.history.replaceState({}, '', '/login?methode=password');
});

function render(node: ReactNode): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return container;
}

function typeCode(input: HTMLInputElement, value: string): void {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const PENDING_USER = {
  id: 'u-9',
  username: 'ada',
  email: 'ada@example.io',
  firstName: 'Ada',
  lastName: 'Lovelace',
  displayName: 'Ada',
  avatar: 'https://cdn.example/a.png',
};

describe('/login — l’identifiant échappe au correcteur', () => {
  test('le champ identifiant porte spellcheck="false"', () => {
    const el = render(<LoginDoors method="password" />);
    expect(el.querySelector('#login-username')?.getAttribute('spellcheck')).toBe('false');
  });
});

describe('/login — le code de second facteur est borné à six chiffres', () => {
  function twoFactorScreen(): HTMLInputElement {
    act(() => {
      sessionStore.getState().beginTwoFactor({ user: PENDING_USER, twoFactorToken: 'tok' });
    });
    const el = render(<LoginDoors method="password" />);
    const code = el.querySelector<HTMLInputElement>('#login-2fa-code');
    if (code === null) throw new Error('champ du code absent');
    return code;
  }

  test('aucun maxlength : un code collé « 123 456 » garderait sinon « 123 45 » avant le tri des chiffres', () => {
    expect(twoFactorScreen().hasAttribute('maxlength')).toBe(false);
  });

  test('« 1234567 » laisse « 123456 »', () => {
    const code = twoFactorScreen();
    typeCode(code, '1234567');
    expect(code.value).toBe('123456');
  });

  test('les non-chiffres tombent avant la borne', () => {
    const code = twoFactorScreen();
    typeCode(code, '12-34 56 78');
    expect(code.value).toBe('123456');
  });
});

describe('/signup — l’adresse échappe au correcteur', () => {
  test('le champ e-mail porte spellcheck="false"', () => {
    window.history.replaceState({}, '', '/signup');
    const el = render(<SignupScreen />);
    const phone = el.querySelector<HTMLInputElement>('#signup-phone');
    if (phone !== null && el.querySelector('#signup-email') === null) typeInto(phone, '612345678');
    expect(el.querySelector('#signup-email')?.getAttribute('spellcheck')).toBe('false');
  });
});
