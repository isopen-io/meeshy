import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import type { PhoneRecoveryDeps } from '@/components/phone-recovery';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import ForgotPasswordScreen, { type ForgotPasswordDeps } from '@/routes/forgot-password';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { defaultCountry } from '@/lib/signup-form';
import { stubOnline } from '@/test-support/navigator-online';

/**
 * LA RÉCUPÉRATION PAR TÉLÉPHONE (#6650) — numéro → lookup → identité
 * masquée → code SMS → `/reset-password#token=` (fragment #10859, jamais
 * `?token=`). La passerelle sert déjà les quatre appels
 * (`password-reset.ts:597-918`) ; c'est l'écran qui manque.
 *
 * Les deps téléphone sont injectées comme `request` l'est déjà
 * (`ForgotPasswordDeps.phone`), à la forme du client
 * (`lib/api/phone-recovery.ts`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/forgot-password' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all(
    (['fr', 'en'] as const).flatMap((language) => [loadInterfaceCatalog(language), loadAccountRecoveryCatalog(language)]),
  );
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

/** L'écran attend un module chargé au geste : on laisse passer ses tours de boucle. */
async function settleUntil(done: () => boolean) {
  for (let turn = 0; turn < 200 && !done(); turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.documentElement.lang = 'fr';
  window.history.pushState(null, '', '/forgot-password');
});

type LookupData = {
  readonly tokenId: string;
  readonly maskedUserInfo: { readonly displayName: string; readonly username: string; readonly email: string; readonly hasAvatar: boolean };
};

type PhoneDeps = {
  request: (email: string) => Promise<ApiResult<unknown>>;
  phoneLookup: (input: { readonly phoneNumber: string; readonly countryCode: string }) => Promise<ApiResult<LookupData>>;
  phoneVerifyIdentity: (input: { readonly tokenId: string; readonly fullUsername: string; readonly fullEmail: string }) => Promise<
    ApiResult<{ readonly codeSent: boolean }>
  >;
  phoneVerifyCode: (input: { readonly tokenId: string; readonly code: string }) => Promise<ApiResult<{ readonly resetToken: string }>>;
  phoneResendCode: (tokenId: string) => Promise<ApiResult<unknown>>;
};

const MASKED = { displayName: 'Ada Lovelace', username: 'a******e', email: 'a...e@x***io', hasAvatar: false };

/** Les quatre appels aboutissent ; chaque appel est mémorisé. */
function acceptedPhoneDeps() {
  const lookups: { readonly phoneNumber: string; readonly countryCode: string }[] = [];
  const identities: { readonly tokenId: string; readonly fullUsername: string; readonly fullEmail: string }[] = [];
  const codes: { readonly tokenId: string; readonly code: string }[] = [];
  const resends: string[] = [];
  const deps: PhoneDeps = {
    request: async () => ({ ok: true as const, status: 200, data: { message: 'ok' } }),
    phoneLookup: async (input) => {
      lookups.push(input);
      return { ok: true as const, status: 200, data: { tokenId: 'tok-1', maskedUserInfo: MASKED } };
    },
    phoneVerifyIdentity: async (input) => {
      identities.push(input);
      return { ok: true as const, status: 200, data: { codeSent: true } };
    },
    phoneVerifyCode: async (input) => {
      codes.push(input);
      return { ok: true as const, status: 200, data: { resetToken: 'reset-token-1' } };
    },
    phoneResendCode: async (tokenId) => {
      resends.push(tokenId);
      return { ok: true as const, status: 200, data: undefined };
    },
  };
  return { deps, lookups, identities, codes, resends };
}

const phoneOf = (deps: PhoneDeps): PhoneRecoveryDeps => ({
  lookup: deps.phoneLookup,
  verifyIdentity: deps.phoneVerifyIdentity,
  verifyCode: deps.phoneVerifyCode,
  resendCode: deps.phoneResendCode,
});

function mount(deps: PhoneDeps): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<ForgotPasswordScreen deps={{ request: deps.request as ForgotPasswordDeps['request'], phone: phoneOf(deps) }} />);
  });
  return container;
}

const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/gu, ' ');

function typeIn(input: HTMLInputElement, value: string) {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitThrough(input: HTMLInputElement) {
  const form = input.closest('form') as HTMLFormElement;
  await act(async () => {
    form.requestSubmit();
  });
}

/** Choisit la voie téléphone : le champ e-mail disparaît, le champ `tel` apparaît. */
async function choosePhone(el: HTMLDivElement): Promise<HTMLInputElement> {
  const toggle = [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Téléphone');
  expect(toggle).toBeDefined();
  act(() => {
    toggle!.click();
  });
  await settleUntil(() => el.querySelector('input[type="tel"]') !== null);
  expect(el.querySelector('#forgot-email')).toBeNull();
  const tel = el.querySelector('input[type="tel"]') as HTMLInputElement | null;
  expect(tel).not.toBeNull();
  return tel!;
}

/** Numéro → lookup abouti : l'étape identité est affichée. */
async function reachIdentityStep(el: HTMLDivElement): Promise<void> {
  const tel = await choosePhone(el);
  typeIn(tel, '612345678');
  await submitThrough(tel);
}

async function reachCodeStep(el: HTMLDivElement): Promise<void> {
  await reachIdentityStep(el);
  const username = el.querySelector('input[autocomplete="username"]') as HTMLInputElement;
  const email = el.querySelector('input[type="email"]') as HTMLInputElement;
  typeIn(username, 'ada');
  typeIn(email, 'ada@x.io');
  await submitThrough(email);
}

describe('le choix téléphone est offert, l’e-mail reste la porte par défaut', () => {
  test('un contrôle « Téléphone » existe à côté du champ e-mail', () => {
    const { deps } = acceptedPhoneDeps();
    const el = mount(deps);
    expect(el.querySelector('#forgot-email')).not.toBeNull();
    const toggle = [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Téléphone');
    expect(toggle).toBeDefined();
  });

  test('champ téléphone vide : bouton désactivé, rien ne part', async () => {
    const { deps, lookups } = acceptedPhoneDeps();
    const el = mount(deps);
    const tel = await choosePhone(el);
    const bouton = el.querySelector('form button[type="submit"]') as HTMLButtonElement;
    expect(bouton.disabled).toBe(true);
    await submitThrough(tel);
    expect(lookups).toEqual([]);
    typeIn(tel, '612345678');
    expect(bouton.disabled).toBe(false);
  });
});

describe('lookup → identité masquée', () => {
  test('le lookup part avec les chiffres et le pays par défaut, puis l’identité masquée s’affiche', async () => {
    const { deps, lookups } = acceptedPhoneDeps();
    const el = mount(deps);
    await reachIdentityStep(el);

    expect(lookups).toEqual([{ phoneNumber: '612345678', countryCode: defaultCountry(navigator.language).id }]);
    expect(text(el)).toContain('a******e');
    expect(text(el)).toContain('a...e@x***io');
    // Jamais le trait non masqué : le compte complet ne se révèle pas.
    expect(text(el)).not.toContain('ada@x.io');
    expect(el.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(el.querySelector('input[type="email"]')).not.toBeNull();
  });

  test('numéro inconnu, non vérifié ou invalide : un refus traduit, sans jeton machine', async () => {
    const errors = ['user_not_found', 'phone_not_verified', 'invalid_phone'];
    for (const [index, error] of errors.entries()) {
      const { deps } = acceptedPhoneDeps();
      deps.phoneLookup = async () => ({ ok: false as const, status: 400, error });
      const el = mount(deps);
      const tel = await choosePhone(el);
      typeIn(tel, '612345678');
      await submitThrough(tel);

      const alert = el.querySelector('[role="alert"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent ?? '').not.toContain(error);
      // L’étape téléphone reste : pas de retour forcé, pas d’étape identité.
      expect(el.querySelector('input[type="tel"]')).not.toBeNull();
      expect(el.querySelector('input[autocomplete="username"]')).toBeNull();
      if (index < errors.length - 1) {
        act(() => {
          root.unmount();
        });
        container.remove();
        window.history.pushState(null, '', '/forgot-password');
      }
    }
  });
});

describe('identité → code SMS', () => {
  test('l’identité complète part avec le tokenId, puis le champ code apparaît', async () => {
    const { deps, identities } = acceptedPhoneDeps();
    const el = mount(deps);
    await reachCodeStep(el);

    expect(identities).toEqual([{ tokenId: 'tok-1', fullUsername: 'ada', fullEmail: 'ada@x.io' }]);
    expect(el.querySelector('input[autocomplete="one-time-code"]')).not.toBeNull();
  });

  test('identité fausse : le refus se dit, jamais le jeton machine, et l’étape reste', async () => {
    const { deps } = acceptedPhoneDeps();
    deps.phoneVerifyIdentity = async () => ({
      ok: false as const,
      status: 400,
      error: 'identity_mismatch',
    });
    const el = mount(deps);
    await reachIdentityStep(el);
    const username = el.querySelector('input[autocomplete="username"]') as HTMLInputElement;
    const email = el.querySelector('input[type="email"]') as HTMLInputElement;
    typeIn(username, 'mauvais');
    typeIn(email, 'mauvais@x.io');
    await submitThrough(email);

    const alert = el.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toBe('Ces informations ne correspondent pas à ce compte.');
    expect(alert?.textContent ?? '').not.toContain('identity_mismatch');
    expect(el.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
  });
});

describe('code → resetToken en fragment', () => {
  test('le code vérifié navigue vers /reset-password#token=, jamais ?token=', async () => {
    const { deps, codes } = acceptedPhoneDeps();
    const el = mount(deps);
    await reachCodeStep(el);
    const code = el.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement;
    typeIn(code, '123456');
    await submitThrough(code);

    expect(codes).toEqual([{ tokenId: 'tok-1', code: '123456' }]);
    expect(window.location.pathname).toBe('/reset-password');
    expect(window.location.hash).toBe('#token=reset-token-1');
    expect(window.location.search).not.toContain('token');
  });

  test('session expirée (token_expired) : retour au choix, état vidé, code oublié', async () => {
    const { deps } = acceptedPhoneDeps();
    deps.phoneVerifyCode = async () => ({ ok: false as const, status: 400, error: 'token_expired' });
    const el = mount(deps);
    await reachCodeStep(el);
    const code = el.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement;
    typeIn(code, '123456');
    await submitThrough(code);

    expect(el.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
    expect(el.querySelector('input[type="tel"]')).not.toBeNull();
  });
});

describe('renvoi du code', () => {
  test('renvoi : un seul appel, puis le bouton est bloqué pendant le cooldown', async () => {
    const { deps, resends } = acceptedPhoneDeps();
    const el = mount(deps);
    await reachCodeStep(el);
    const renvoi = [...el.querySelectorAll('button')].find((b) => /Renvoyer/i.test(b.textContent ?? ''))!;
    expect(renvoi).toBeDefined();
    expect(renvoi.disabled).toBe(false);

    await act(async () => {
      renvoi.click();
    });

    expect(resends).toEqual(['tok-1']);
    expect(renvoi.disabled).toBe(true);
  });
});

describe('chargement et hors ligne', () => {
  test('lookup en vol : bouton occupé, double envoi impossible', async () => {
    const { deps } = acceptedPhoneDeps();
    const appels: string[] = [];
    let release: ((value: ApiResult<LookupData>) => void) | undefined;
    deps.phoneLookup = (input) => {
      appels.push(input.phoneNumber);
      return new Promise<ApiResult<LookupData>>((resolve) => {
        release = resolve;
      });
    };
    const el = mount(deps);
    const tel = await choosePhone(el);
    typeIn(tel, '612345678');
    await submitThrough(tel);

    const bouton = el.querySelector('form button[type="submit"]') as HTMLButtonElement;
    expect(bouton.disabled || bouton.getAttribute('aria-busy') === 'true').toBe(true);
    await submitThrough(tel);
    expect(appels).toEqual(['612345678']);
    await act(async () => {
      release!({ ok: true as const, status: 200, data: { tokenId: 'tok-1', maskedUserInfo: MASKED } });
    });
  });

  test('hors ligne : le bouton est désactivé et rien ne part', async () => {
    const rendre = stubOnline(false);
    try {
      const { deps, lookups } = acceptedPhoneDeps();
      const el = mount(deps);
      const tel = await choosePhone(el);
      typeIn(tel, '612345678');
      const bouton = el.querySelector('form button[type="submit"]') as HTMLButtonElement;
      expect(bouton.disabled).toBe(true);
      await submitThrough(tel);
      expect(lookups).toEqual([]);
    } finally {
      rendre();
    }
  });
});
