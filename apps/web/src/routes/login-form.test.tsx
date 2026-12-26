import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { defaultMagicLinkDeps, type MagicLinkPanelDeps } from '@/components/magic-link-panel';
import type { LoginRequest, LoginResponseData } from '@/lib/api/auth';
import { secondClock } from '@/lib/view/interval-clock';
import type { ApiResult } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import { LoginForm, loginPropsFromSearch } from '@/routes/login';
import { authColumnIn, strayFromAuthColumn } from '@/test-support/auth-column';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { perceivableText as perceivable } from '@/test-support/perceivable-text';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

/**
 * LA CONNEXION EN UN ÉCRAN ET UN BOUTON (#23997, D-251) — un identifiant, un
 * mot de passe facultatif, « Continuer ». Le mot de passe rempli ouvre la
 * session ; vide, une adresse e-mail reçoit un code, saisi sur place. Il n'y a
 * plus de porte à choisir.
 */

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
    root.render(<LoginForm {...props} />);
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

describe('/login — l’attente ne dépend pas d’un tick réel (#6969)', () => {
  test('gateway() injecte une horloge figée : `now` ne suit pas l’horloge réelle, `clock` n’est pas l’horloge partagée', () => {
    mount();
    const { magicLinkDeps } = gateway();
    expect(magicLinkDeps.clock).not.toBe(secondClock);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 60_000;
      expect(magicLinkDeps.now()).toBeLessThan(realNow());
    } finally {
      Date.now = realNow;
    }
  });
});

describe('/login — un seul formulaire', () => {
  test('un identifiant, un mot de passe, « Me connecter » — et aucune porte à choisir', () => {
    const el = mount();
    const identifier = el.querySelector('#login-username');
    const password = el.querySelector('#login-password');

    expect(identifier?.getAttribute('autocomplete')).toBe('username');
    expect(password?.getAttribute('autocomplete')).toBe('current-password');
    expect(text(el.querySelector('button[type="submit"]'))).toBe('Me connecter');
    expect(el.querySelectorAll('form')).toHaveLength(1);
    expect(el.querySelector('#magic-link-email')).toBeNull();
    expect([...el.querySelectorAll('a')].filter((a) => (a.getAttribute('href') ?? '').startsWith('/login'))).toEqual([]);
  });

  test('au repos, le formulaire ne dit que ses libellés : ni phrase d’explication, ni « Mot de passe oublié ? »', () => {
    const el = mount();
    const form = el.querySelector('form') as HTMLFormElement;

    expect((form.textContent ?? '').trim()).toBe(['E-mail, téléphone ou pseudo', 'Mot de passe', 'Rester connecté', 'Me connecter'].join(''));
    expect(form.querySelector('p')).toBeNull();
    expect(forgotPassword(el)).toBeUndefined();
    expect(el.querySelector('[data-magic-link-lead]')).toBeNull();
  });

  test('les champs ne redisent pas leur libellé : aucun placeholder (épure #17666)', () => {
    const el = mount();
    expect(el.querySelector('#login-username')?.getAttribute('placeholder') ?? '').toBe('');
    expect(el.querySelector('#login-password')?.getAttribute('placeholder') ?? '').toBe('');
  });

  test('l’écran se nomme « Connexion », et « Je veux créer un compte ! » est UN lien de 44 px vers l’inscription', () => {
    const el = mount();
    const signup = el.querySelector<HTMLAnchorElement>('a[data-login-signup]');
    expect(signup?.getAttribute('href')).toBe('/signup');
    expect(text(signup)).toBe('Je veux créer un compte !');
    expect(signup?.style.minHeight).toBe('44px');
    expect(el.textContent).not.toContain('Pas de compte');
    expect([...el.querySelectorAll('h1, h2')].map((title) => text(title))).toContain('Connexion');
    expect([...el.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/signup')).toBe(true);
  });

  test('aucun libellé perçu ne dit « magique »', () => {
    expect(perceivable(mount())).not.toMatch(/magi(que|c)/iu);
  });

  test('le formulaire tient dans LA colonne d’accès (#6643)', () => {
    const el = mount();
    expect(authColumnIn(el)?.querySelector('#login-password')).not.toBeNull();
    expect(strayFromAuthColumn(el)).toEqual([]);
  });

  test('le second facteur — l’étape de code — tient dans la même colonne', () => {
    act(() => {
      sessionStore.getState().beginTwoFactor({
        twoFactorToken: 'jeton-du-temoin',
        user: { id: '0'.repeat(24), username: 'ada', email: 'ada@meeshy.example', firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada', avatar: '' },
      });
    });
    const el = mount();
    expect(authColumnIn(el)?.querySelector('#login-2fa-code')).not.toBeNull();
    expect(strayFromAuthColumn(el)).toEqual([]);
  });

  test('sans identifiant, « Me connecter » n’envoie rien', async () => {
    const { logins, codes, passwordLogin, magicLinkDeps } = gateway();
    const el = mount({ passwordLogin, magicLinkDeps });

    expect((el.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await submit(el);

    expect(logins).toEqual([]);
    expect(codes).toEqual([]);
  });
});

describe('/login — le bouton dit ce qu’il va faire (#25911)', () => {
  const button = (el: HTMLElement) => el.querySelector('button[type="submit"]') as HTMLButtonElement;

  test('un e-mail seul annonce le lien ; un mot de passe commencé rend « Me connecter »', () => {
    const el = mount();
    type(el, '#login-username', 'ada@meeshy.example');
    expect(text(button(el))).toBe('Envoyer un lien de connexion par e-mail');
    expect(button(el).getAttribute('aria-disabled')).toBeNull();

    type(el, '#login-password', 'abc');
    expect(text(button(el))).toBe('Me connecter');
    expect(button(el).getAttribute('aria-disabled')).toBe('true');

    type(el, '#login-password', 'abcd');
    expect(button(el).getAttribute('aria-disabled')).toBeNull();
  });

  test('un pseudo garde « Me connecter », inactif ; le toucher dit ce qui manque', () => {
    const el = mount();
    type(el, '#login-username', 'ada');
    expect(text(button(el))).toBe('Me connecter');
    expect(button(el).getAttribute('aria-disabled')).toBe('true');

    act(() => button(el).click());
    expect(el.textContent).toContain('Saisissez votre mot de passe, ou votre e-mail pour recevoir un code.');
  });
});

describe('/login — l’adresse ne choisit plus de porte', () => {
  test('`?methode=password` et `?methode=motdepasse`, émis par d’anciens liens, sont acceptés et ne changent rien', () => {
    const bare = loginPropsFromSearch(new URLSearchParams(''));
    expect(loginPropsFromSearch(new URLSearchParams('methode=password'))).toEqual(bare);
    expect(loginPropsFromSearch(new URLSearchParams('methode=motdepasse'))).toEqual(bare);
    expect(loginPropsFromSearch(new URLSearchParams('methode=nimportequoi'))).toEqual(bare);
  });

  test('`?email=` préremplit toujours l’identifiant, `?next=` et `?motif=age` voyagent', () => {
    expect(loginPropsFromSearch(new URLSearchParams('methode=password&email=ada%40meeshy.example&next=%2Fc%2F1&motif=age'))).toEqual({
      email: 'ada@meeshy.example',
      next: '/c/1',
      ageBlocked: true,
    });
    const el = mount({ email: 'ada@meeshy.example' });
    expect((el.querySelector('#login-username') as HTMLInputElement).value).toBe('ada@meeshy.example');
  });
});

describe('/login — mot de passe rempli : la connexion par mot de passe', () => {
  test('l’identifiant et le mot de passe partent ; la case, cochée, demande une session gardée', async () => {
    const { logins, codes, passwordLogin, magicLinkDeps } = gateway();
    const el = mount({ passwordLogin, magicLinkDeps });
    type(el, '#login-username', 'ada@meeshy.example');
    type(el, '#login-password', 'secret-1');

    await submit(el);

    expect(logins).toEqual([{ username: 'ada@meeshy.example', password: 'secret-1', rememberDevice: true }]);
    expect(codes).toEqual([]);
  });

  test('« Mot de passe oublié ? » n’apparaît qu’APRÈS un refus de mot de passe, avec l’adresse tapée', async () => {
    const { passwordLogin } = gateway();
    const el = mount({ passwordLogin });
    type(el, '#login-username', 'ada@meeshy.example');
    type(el, '#login-password', 'faux');
    expect(forgotPassword(el)).toBeUndefined();

    await submit(el);

    expect(text(el.querySelector('[role="alert"]'))).toBe('Identifiants invalides.');
    expect(forgotPassword(el)?.getAttribute('href')).toBe('/forgot-password?email=ada%40meeshy.example');
  });

  test('une panne de réseau n’est pas un refus de mot de passe : « Mot de passe oublié ? » reste absent', async () => {
    const { passwordLogin } = gateway({ login: { ok: false, status: 0, error: 'Failed to fetch' } });
    const el = mount({ passwordLogin });
    type(el, '#login-username', 'ada');
    type(el, '#login-password', 'secret-1');

    await submit(el);

    expect(forgotPassword(el)).toBeUndefined();
  });
});

describe('/login — mot de passe vide, adresse e-mail : un code, saisi sur place', () => {
  test('la demande part pour l’adresse, et la saisie du code remplace le formulaire sans changer d’écran', async () => {
    const { logins, codes, passwordLogin, magicLinkDeps } = gateway();
    const el = mount({ passwordLogin, magicLinkDeps });
    type(el, '#login-username', ' ada@meeshy.example ');

    await submit(el);

    expect(codes).toEqual([{ email: 'ada@meeshy.example', rememberDevice: true }]);
    expect(logins).toEqual([]);
    expect(el.querySelector('#verify-email-code')).not.toBeNull();
    expect(el.querySelector('#login-password')).toBeNull();
    expect(window.location.pathname).toBe('/login');
  });

  test('un `next` sûr voyage en `returnUrl` ; un `next` hostile ne voyage pas (#6742)', async () => {
    const safe = gateway();
    const el = mount({ magicLinkDeps: safe.magicLinkDeps, next: '/chat/mshy_equipe_7f3a' });
    type(el, '#login-username', 'ada@meeshy.example');
    await submit(el);
    expect(safe.codes).toEqual([{ email: 'ada@meeshy.example', rememberDevice: true, returnUrl: '/chat/mshy_equipe_7f3a' }]);

    act(() => root.unmount());
    container.remove();
    const hostile = gateway();
    const other = mount({ magicLinkDeps: hostile.magicLinkDeps, next: '//evil.com' });
    type(other, '#login-username', 'ada@meeshy.example');
    await submit(other);
    expect(hostile.codes).toEqual([{ email: 'ada@meeshy.example', rememberDevice: true }]);
  });

  test('« Annuler » rend le formulaire, l’adresse toujours là', async () => {
    const { magicLinkDeps } = gateway();
    const el = mount({ magicLinkDeps });
    type(el, '#login-username', 'ada@meeshy.example');
    await submit(el);

    const cancel = [...el.querySelectorAll('button')].find((button) => text(button) === 'Annuler') as HTMLButtonElement;
    act(() => cancel.click());

    expect((el.querySelector('#login-username') as HTMLInputElement).value).toBe('ada@meeshy.example');
    expect(el.querySelector('#verify-email-code')).toBeNull();
    expect(el.querySelector('form')?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('la saisie du code entre en fondu à la place du formulaire', async () => {
    const { magicLinkDeps } = gateway();
    const el = mount({ magicLinkDeps });
    type(el, '#login-username', 'ada@meeshy.example');
    await submit(el);
    expect(el.querySelector('#verify-email-code')?.closest('[data-layer-motion]')).not.toBeNull();
  });

  test('la demande refusée (trop de demandes) se dit sur le formulaire, qui reste', async () => {
    const { magicLinkDeps } = gateway({ code: { ok: false, status: 429, error: 'Too many requests' } });
    const el = mount({ magicLinkDeps });
    type(el, '#login-username', 'ada@meeshy.example');

    await submit(el);

    expect(text(el.querySelector('[role="alert"]'))).toBe('Trop de demandes — réessayez dans une heure.');
    expect(el.querySelector('#login-username')).not.toBeNull();
    expect(el.querySelector('#verify-email-code')).toBeNull();
  });
});

describe('/login — mot de passe vide, pseudo ou numéro : une erreur de champ, courte', () => {
  for (const identifier of ['ada', '+33612345678']) {
    test(`« ${identifier} » sans mot de passe : rien ne part, le champ mot de passe dit quoi faire`, async () => {
      const { logins, codes, passwordLogin, magicLinkDeps } = gateway();
      const el = mount({ passwordLogin, magicLinkDeps });
      type(el, '#login-username', identifier);

      await submit(el);

      expect(logins).toEqual([]);
      expect(codes).toEqual([]);
      const password = el.querySelector('#login-password') as HTMLInputElement;
      const described = document.getElementById(password.getAttribute('aria-describedby') ?? '');
      expect(text(described)).toBe('Saisissez votre mot de passe, ou votre e-mail pour recevoir un code.');
    });
  }

  test('l’erreur part dès qu’on tape le mot de passe', async () => {
    const el = mount(gateway());
    type(el, '#login-username', 'ada');
    await submit(el);

    type(el, '#login-password', 's');

    expect(text(el)).not.toContain('Saisissez votre mot de passe');
  });
});
