import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { EmailCodeForm } from '@/components/email-code-form';
import { MagicLinkPanel, defaultMagicLinkDeps, type MagicLinkPanelDeps } from '@/components/magic-link-panel';
import { createAccountSwitcher, createAccountVault } from '@/lib/api/accounts';
import type { LoginRequest, LoginResponseData, RegisterBody, RegisterResponseData, VerifyEmailData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { createKeepChoice } from '@/lib/api/keep-choice';
import { sessionStore, type SessionStorage, type SessionUser } from '@/lib/api/session';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { forgetPendingVerification } from '@/lib/pending-verification';
import { createIntervalClock } from '@/lib/view/interval-clock';
import { LoginForm } from '@/routes/login';
import SignupScreen from '@/routes/signup';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * « RESTER CONNECTÉ » À CHAQUE PORTE D'ENTRÉE (#24012, décision porteur du
 * 2026-12-15) : une case native, cochée par défaut, que l'on peut décocher —
 * au premier compte du navigateur comme à un compte supplémentaire. Décochée,
 * `rememberDevice: false` part avec la demande et la session ouverte est
 * marquée `kept: false`.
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
    sessionStore.getState().clearSession();
  });
  container.remove();
  forgetPendingVerification();
  window.history.replaceState({}, '', '/login');
});

function memoryStorage(): SessionStorage {
  const raw = new Map<string, string>();
  return { getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
}

function makeAccounts() {
  const now = () => Date.now();
  const vault = createAccountVault({ storage: memoryStorage(), now });
  const switcher = createAccountSwitcher({ vault, store: sessionStore, now, endServerSession: () => undefined });
  return { vault, switcher };
}

const ada: SessionUser = { id: 'a'.repeat(24), username: 'ada', displayName: 'Ada' };
const EMAIL = 'ada@meeshy.example';
const OPENED = { user: ada, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400 };
const clock = createIntervalClock(1_000, { setInterval: () => ({}), clearInterval: () => undefined, now: () => 0 });

function render(node: ReactNode): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return container;
}

const box = (el: HTMLElement) => el.querySelector<HTMLInputElement>('[data-keep-signed-in] input[type="checkbox"]');

function uncheck(el: HTMLElement) {
  act(() => {
    box(el)?.click();
  });
}

async function submit(el: HTMLElement, selector = 'form') {
  await act(async () => {
    (el.querySelector(selector) as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

/** Le code, comme `auth.verifyEmail` : la session s'établit, puis la réponse revient. */
const opensSession = async (): Promise<ApiResult<VerifyEmailData>> => {
  sessionStore.getState().establish(OPENED);
  return { ok: true, status: 200, data: OPENED as VerifyEmailData };
};

function codeGateway() {
  const requests: Parameters<MagicLinkPanelDeps['request']>[0][] = [];
  const request: MagicLinkPanelDeps['request'] = async (body) => {
    requests.push(body);
    return { ok: true, status: 200, data: { expiresInSeconds: 600 } };
  };
  return { requests, deps: { ...defaultMagicLinkDeps, request, clock, now: () => 0, verifyEmail: opensSession } satisfies MagicLinkPanelDeps };
}

const heldKept = () => {
  const session = sessionStore.getState().session;
  return session.status === 'authenticated' ? session.kept !== false : null;
};

describe('la case « Rester connecté »', () => {
  test('est une case native, cochée, que son libellé court enveloppe, dans une cible de 44 px', () => {
    const el = render(<LoginForm accounts={makeAccounts()} />);
    const label = el.querySelector<HTMLLabelElement>('label[data-keep-signed-in]');

    expect(box(el)?.checked).toBe(true);
    expect(label?.textContent).toBe('Rester connecté');
    expect(label?.style.minHeight).toBe('44px');
    expect(label?.querySelector('p, small')).toBeNull();
  });

  test('tient en trois mots au plus dans chaque langue, traduite, sans phrase d’explication', async () => {
    await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
    const labels = SUPPORTED_INTERFACE_LANGUAGES.map((language) => translate(language, 'accounts.keep_signed_in'));

    expect(new Set(labels).size).toBe(SUPPORTED_INTERFACE_LANGUAGES.length);
    for (const label of labels) expect(label.split(/\s+/u).length).toBeLessThanOrEqual(3);
    expect(translate('fr', 'accounts.keep_signed_in')).toBe('Rester connecté');
  });
});

describe('/login — le premier compte du navigateur choisit aussi', () => {
  test('cochée : le mot de passe part avec `rememberDevice: true`', async () => {
    const calls: LoginRequest[] = [];
    const el = render(
      <LoginForm
        accounts={makeAccounts()}
        passwordLogin={async (request): Promise<ApiResult<LoginResponseData>> => {
          calls.push(request);
          return { ok: false, status: 401, error: 'x', code: 'INVALID_CREDENTIALS' };
        }}
      />,
    );
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'ada');
    typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
    await submit(el);

    expect(calls).toEqual([{ username: 'ada', password: 'secret-1', rememberDevice: true }]);
  });

  test('décochée : le mot de passe part avec `rememberDevice: false`, et la session ouverte n’est pas gardée', async () => {
    const accounts = makeAccounts();
    const calls: LoginRequest[] = [];
    const el = render(
      <LoginForm
        accounts={accounts}
        passwordLogin={async (request): Promise<ApiResult<LoginResponseData>> => {
          calls.push(request);
          sessionStore.getState().establish(OPENED);
          return { ok: true, status: 200, data: OPENED as LoginResponseData };
        }}
      />,
    );
    uncheck(el);
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), 'ada');
    typeInto(el.querySelector<HTMLInputElement>('#login-password'), 'secret-1');
    await submit(el);

    expect(calls[0]?.rememberDevice).toBe(false);
    expect(heldKept()).toBe(false);
    expect(accounts.vault.list().find((account) => account.user.id === ada.id)?.keepsSession).toBe(false);
  });

  test('décochée : le code par e-mail est demandé avec `rememberDevice: false`, et le code saisi sur place ouvre une session non gardée', async () => {
    const accounts = makeAccounts();
    const gateway = codeGateway();
    const el = render(<LoginForm accounts={accounts} magicLinkDeps={gateway.deps} />);
    uncheck(el);
    typeInto(el.querySelector<HTMLInputElement>('#login-username'), EMAIL);
    await submit(el);

    expect(gateway.requests).toEqual([{ email: EMAIL, rememberDevice: false }]);

    typeInto(el.querySelector<HTMLInputElement>('#verify-email-code'), '123456');
    await submit(el);

    expect(heldKept()).toBe(false);
    expect(accounts.vault.list().find((account) => account.user.id === ada.id)?.keepsSession).toBe(false);
  });
});

describe('/auth/magic-link — la demande de code porte le même choix', () => {
  const panel = (gateway: ReturnType<typeof codeGateway>, accounts = makeAccounts()) =>
    render(<MagicLinkPanel deps={{ ...gateway.deps, keepChoice: createKeepChoice({ store: sessionStore, switcher: accounts.switcher }) }} />);

  test('la case est là, cochée, et la demande part avec `rememberDevice: true`', async () => {
    const gateway = codeGateway();
    const el = panel(gateway);

    expect(box(el)?.checked).toBe(true);
    typeInto(el.querySelector<HTMLInputElement>('#magic-link-email'), EMAIL);
    await submit(el);
    expect(gateway.requests).toEqual([{ email: EMAIL, rememberDevice: true }]);

    typeInto(el.querySelector<HTMLInputElement>('#verify-email-code'), '123456');
    await submit(el);
    expect(heldKept()).toBe(true);
  });

  test('décochée : `rememberDevice: false`, et le code ouvre une session non gardée', async () => {
    const gateway = codeGateway();
    const el = panel(gateway);
    uncheck(el);
    typeInto(el.querySelector<HTMLInputElement>('#magic-link-email'), EMAIL);
    await submit(el);
    expect(gateway.requests).toEqual([{ email: EMAIL, rememberDevice: false }]);

    typeInto(el.querySelector<HTMLInputElement>('#verify-email-code'), '123456');
    await submit(el);
    expect(heldKept()).toBe(false);
  });

  test('un hôte qui porte déjà le choix (`rememberDevice`) ne voit pas une seconde case', () => {
    const el = render(<MagicLinkPanel deps={codeGateway().deps} rememberDevice={false} />);
    expect(box(el)).toBeNull();
  });
});

describe('la saisie du code, où qu’elle soit montée', () => {
  test('`keepsSession={false}` marque la session que le code ouvre', async () => {
    const accounts = makeAccounts();
    const el = render(
      <EmailCodeForm
        email={EMAIL}
        next={null}
        onVerified={() => undefined}
        verifyEmail={opensSession}
        keepsSession={false}
        keepChoice={createKeepChoice({ store: sessionStore, switcher: accounts.switcher })}
      />,
    );
    typeInto(el.querySelector<HTMLInputElement>('#verify-email-code'), '123456');
    await submit(el);

    expect(heldKept()).toBe(false);
  });

  test('sans choix transmis, la session reste gardée', async () => {
    const el = render(<EmailCodeForm email={EMAIL} next={null} onVerified={() => undefined} verifyEmail={opensSession} />);
    typeInto(el.querySelector<HTMLInputElement>('#verify-email-code'), '123456');
    await submit(el);

    expect(heldKept()).toBe(true);
  });
});

describe('/signup — l’inscription porte le même choix', () => {
  function signup(accounts = makeAccounts()) {
    window.history.replaceState({}, '', '/signup');
    const sent: RegisterBody[] = [];
    const el = render(
      <SignupScreen
        keepChoice={createKeepChoice({ store: sessionStore, switcher: accounts.switcher })}
        register={async (body): Promise<ApiResult<RegisterResponseData>> => {
          sent.push(body);
          sessionStore.getState().establish(OPENED);
          return { ok: true, status: 200, data: OPENED as RegisterResponseData };
        }}
      />,
    );
    return { el, sent, accounts };
  }

  function fill(el: HTMLElement) {
    typeInto(el.querySelector<HTMLInputElement>('#signup-form input[type="tel"]'), '0612345678');
    typeInto(el.querySelector<HTMLInputElement>('#signup-email'), EMAIL);
  }

  test('la case paraît avec les puces, cochée', () => {
    const { el } = signup();
    expect(box(el)).toBeNull();
    fill(el);
    expect(box(el)?.checked).toBe(true);
  });

  test('cochée : le compte créé garde sa session, et la charge de l’inscription ne change pas', async () => {
    const { el, sent } = signup();
    fill(el);
    await submit(el, '#signup-form');

    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0] ?? {})).not.toContain('rememberDevice');
    expect(heldKept()).toBe(true);
  });

  test('décochée : la session du compte créé n’est pas gardée', async () => {
    const { el, accounts } = signup();
    fill(el);
    uncheck(el);
    await submit(el, '#signup-form');

    expect(heldKept()).toBe(false);
    expect(accounts.vault.list().find((account) => account.user.id === ada.id)?.keepsSession).toBe(false);
  });
});
