import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { defaultMagicLinkDeps, type MagicLinkPanelDeps } from '@/components/magic-link-panel';
import type { LoginRequest, LoginResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import { LoginForm } from '@/routes/login';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/login' });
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
});

type LoginOutcome = ApiResult<LoginResponseData>;

const REFUSED: LoginOutcome = { ok: false, status: 401, error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' };

function gateway({ login = REFUSED, code = { ok: true, status: 200, data: { expiresInSeconds: 600 } } }: { readonly login?: LoginOutcome; readonly code?: Awaited<ReturnType<MagicLinkPanelDeps['request']>> } = {}) {
  const logins: LoginRequest[] = [];
  const codes: Parameters<MagicLinkPanelDeps['request']>[0][] = [];
  const passwordLogin = async (request: LoginRequest): Promise<LoginOutcome> => {
    logins.push(request);
    return login;
  };
  const request: MagicLinkPanelDeps['request'] = async (body) => {
    codes.push(body);
    return code;
  };
  return { logins, codes, passwordLogin, magicLinkDeps: { ...defaultMagicLinkDeps, request } };
}

function mount(props: Partial<Parameters<typeof LoginForm>[0]> = {}): HTMLDivElement {
  window.history.replaceState({}, '', '/login');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<LoginForm notify={() => undefined} {...props} />);
  });
  return container;
}

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function type(el: HTMLElement, selector: string, value: string) {
  const input = el.querySelector(selector) as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(el: HTMLElement) {
  await act(async () => {
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

const forgotPassword = (el: HTMLElement) => [...el.querySelectorAll('a')].find((a) => (a.getAttribute('href') ?? '').startsWith('/forgot-password'));

const NOT_SET: LoginOutcome = { ok: false, status: 401, error: 'Password Not Set', code: 'PASSWORD_NOT_SET' };

const buttonNamed = (el: HTMLElement, label: string) => [...el.querySelectorAll('button')].find((b) => text(b) === label) as HTMLButtonElement | undefined;
const linkTo = (el: HTMLElement, path: string) => [...el.querySelectorAll('a')].find((a) => (a.getAttribute('href') ?? '').startsWith(path));

/**
 * UN COMPTE SANS MOT DE PASSE (#25979, #6424) — le mot de passe n'est pas faux,
 * il n'existe pas : le champ n'est pas marqué refusé, « Mot de passe oublié ? »
 * ne paraît pas, et l'envoi du lien de connexion est à UN geste.
 */
describe('/login — un compte sans mot de passe mène au lien de connexion (#25979)', () => {
  test('le champ mot de passe n’est pas marqué refusé, et « Mot de passe oublié ? » ne paraît pas', async () => {
    const { passwordLogin } = gateway({ login: NOT_SET });
    const el = mount({ passwordLogin });
    type(el, '#login-username', 'ada@meeshy.example');
    type(el, '#login-password', 'secret-1');

    await submit(el);

    expect(text(el.querySelector('[role="alert"]'))).toBe('Ce compte n’a pas encore de mot de passe. Recevez un lien par e-mail.');
    expect(el.querySelector('#login-password')?.getAttribute('aria-invalid')).not.toBe('true');
    expect(forgotPassword(el)).toBeUndefined();
  });

  test('avec une adresse e-mail, UN geste envoie le lien à cette adresse et ouvre la saisie du code sur place', async () => {
    const { codes, passwordLogin, magicLinkDeps } = gateway({ login: NOT_SET });
    const el = mount({ passwordLogin, magicLinkDeps });
    type(el, '#login-username', ' ada@meeshy.example ');
    type(el, '#login-password', 'secret-1');
    await submit(el);

    const send = buttonNamed(el, 'Envoyer un lien de connexion par e-mail');
    expect(send).toBeDefined();
    expect(send?.getAttribute('type')).toBe('button');
    await act(async () => {
      send?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(codes).toEqual([{ email: 'ada@meeshy.example', rememberDevice: true }]);
    expect(el.querySelector('#verify-email-code')).not.toBeNull();
  });

  test('avec un pseudo, UN geste mène à l’écran d’envoi du lien', async () => {
    const { codes, passwordLogin, magicLinkDeps } = gateway({ login: NOT_SET });
    const el = mount({ passwordLogin, magicLinkDeps });
    type(el, '#login-username', 'ada');
    type(el, '#login-password', 'secret-1');
    await submit(el);

    const link = linkTo(el, '/auth/magic-link');
    expect(link).toBeDefined();
    expect(text(link ?? null)).toBe('Envoyer un lien de connexion par e-mail');
    expect(codes).toEqual([]);
  });

  test('des identifiants invalides gardent « Mot de passe oublié ? » et n’offrent pas le lien', async () => {
    const { passwordLogin } = gateway();
    const el = mount({ passwordLogin });
    type(el, '#login-username', 'ada@meeshy.example');
    type(el, '#login-password', 'faux');
    await submit(el);

    expect(forgotPassword(el)).toBeDefined();
    expect(buttonNamed(el, 'Envoyer un lien de connexion par e-mail')).toBeUndefined();
    expect(linkTo(el, '/auth/magic-link')).toBeUndefined();
  });
});
