import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import SignupScreen from '@/routes/signup';
import type { RegisterBody, RegisterResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { accountVault } from '@/lib/api/device-accounts';
import { sessionStore } from '@/lib/api/session';
import { forgetPendingVerification, pendingVerificationFor } from '@/lib/pending-verification';
import { emptySignupForm } from '@/lib/signup-form';
import { getLanguageInfo } from '@meeshy/shared/utils/languages';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';

/**
 * L'INSCRIPTION EN PHASES VIVANTES, JUSQU'AU PIXEL (#8288), ÉPURÉE (#23998).
 *
 * `signup-phases.test.ts` prouve la LOI ; celui-ci prouve qu'elle gouverne
 * l'écran : téléphone en verre qui ondule, adresse, puis une rangée de deux
 * puces (`@pseudo`, langue de lecture) et UN bouton, « S'inscrire ». Aucune
 * note permanente sous un champ ; la preuve de l'adresse a quitté l'écran.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/signup' });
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
  forgetPendingVerification();
  accountVault.list().forEach((account) => accountVault.forget(account.user.id));
});

const EMAIL = 'ada.lovelace@meeshy.example';

const WITH_SESSION: ApiResult<RegisterResponseData> = {
  ok: true,
  status: 200,
  data: { user: { id: 'u-1', username: 'ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400, pendingSessionToken: 'attente-1' },
};

type Harness = {
  readonly el: HTMLDivElement;
  readonly sent: RegisterBody[];
};

function mount({
  reply = WITH_SESSION,
  url = '/signup',
}: {
  readonly reply?: ApiResult<RegisterResponseData>;
  readonly url?: string;
} = {}): Harness {
  window.history.replaceState({}, '', url);
  const sent: RegisterBody[] = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <SignupScreen
        register={async (body) => {
          sent.push(body);
          return reply;
        }}
      />,
    );
  });
  return { el: container, sent };
}

function type(el: HTMLElement, selector: string, value: string) {
  const input = el.querySelector(selector) as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(el: HTMLElement, selector: string) {
  await act(async () => {
    (el.querySelector(selector) as HTMLElement).click();
  });
}

const has = (el: HTMLElement, selector: string) => el.querySelector(selector) !== null;
const phase = (el: HTMLElement) => el.querySelector('[data-signup-phase]')?.getAttribute('data-signup-phase');
const primaryButton = (el: HTMLElement) => el.querySelector('[data-signup-primary]') as HTMLButtonElement;
const primary = (el: HTMLElement) => {
  const button = primaryButton(el);
  return { textContent: button.textContent, disabled: button.disabled || button.getAttribute('aria-disabled') === 'true' };
};
const chip = (el: HTMLElement, name: 'identity' | 'language') => el.querySelector(`[data-signup-chip="${name}"]`) as HTMLButtonElement;
const value = (el: HTMLElement, selector: string) => (el.querySelector(selector) as HTMLInputElement | null)?.value;
const location = () => `${window.location.pathname}${window.location.search}`;

/** La langue de lecture que l'écran DÉDUIT de la locale du poste — lue, jamais supposée. */
function readingLanguageName(): string {
  const info = getLanguageInfo(emptySignupForm(navigator.language).systemLanguage);
  return info.nativeName ?? info.name;
}

function toChips(el: HTMLElement) {
  type(el, '#signup-phone', '0612345678');
  type(el, '#signup-email', EMAIL);
}

describe('phase 1 — le téléphone d’abord, en verre liquide', () => {
  test('à l’ouverture : le numéro et son pays — et rien d’autre, aucun moyen de passer (#9343)', () => {
    const { el } = mount();
    expect(phase(el)).toBe('phone');
    expect(has(el, '[data-signup-phone-glass] #signup-phone')).toBe(true);
    expect(has(el, '[data-signup-country]')).toBe(true);
    expect(el.querySelector('label[for="signup-phone"]')?.textContent).toBe('Téléphone');
    expect(el.querySelector('#signup-phone')?.getAttribute('aria-required')).toBe('true');
    expect(has(el, '[data-signup-skip-phone]')).toBe(false);
    expect(el.textContent).not.toContain('Plus tard');
    expect(has(el, '#signup-email')).toBe(false);
    expect(has(el, '[data-signup-chip]')).toBe(false);
  });

  test('le système propose mon numéro national, le pays étant choisi à côté (#21160)', () => {
    const { el } = mount();
    const input = el.querySelector('#signup-phone');
    expect(input?.getAttribute('type')).toBe('tel');
    expect(input?.getAttribute('autocomplete')).toBe('tel-national');
  });

  test('aucune note ne reste sous le numéro : le champ ne cite rien au repos (#23998)', () => {
    const { el } = mount();
    expect(has(el, '#signup-phone-hint')).toBe(false);
    expect(el.querySelector('#signup-phone')?.getAttribute('aria-describedby')).toBeNull();
    expect(el.textContent).not.toContain('Il vous permettra');
  });

  test('le titre est seul : aucune phrase d’accroche sous lui (#23998)', () => {
    const { el } = mount();
    expect(el.querySelector('h1')?.textContent).toBe('Créer votre compte');
    expect(el.querySelector('h1')?.parentElement?.textContent).toBe('Créer votre compte');
  });

  test('« Créer mon compte » est déjà là, inactif à l’œil mais jamais sourd au doigt', () => {
    const { el } = mount();
    expect(primary(el).textContent).toBe('Créer mon compte');
    expect(primary(el).disabled).toBe(true);
    expect(primaryButton(el).disabled).toBe(false);
    expect(primaryButton(el).getAttribute('aria-disabled')).toBe('true');
  });

  test('toucher « Créer mon compte » sans numéro dit le motif sous le champ et y rend la main', () => {
    const { el } = mount();
    act(() => primaryButton(el).click());
    expect(el.querySelector('#signup-phone-error')?.textContent).toBe('Saisissez votre numéro de téléphone pour continuer.');
    expect(document.activeElement?.id).toBe('signup-phone');
    expect(primaryButton(el).getAttribute('aria-describedby')).toBe('signup-phone-error');
  });

  test('chaque frappe fait onduler le verre', () => {
    const { el } = mount();
    const glass = el.querySelector('[data-signup-phone-glass]') as HTMLElement;
    const waves: unknown[] = [];
    Object.defineProperty(glass, 'animate', {
      configurable: true,
      value: (keyframes: unknown) => {
        waves.push(keyframes);
        return { cancel: () => undefined };
      },
    });
    type(el, '#signup-phone', '06');
    type(el, '#signup-phone', '061');
    expect(waves.length).toBe(2);
  });

  test('le focus allume l’anneau en fondu, sans repeindre l’ombre du verre (#18322)', () => {
    const { el } = mount();
    const glass = el.querySelector('[data-signup-phone-glass]') as HTMLElement;
    const ring = () => el.querySelector('[data-signup-phone-ring]') as HTMLElement;
    const shadowAtRest = glass.style.boxShadow;
    expect(ring().style.opacity).toBe('0');
    act(() => {
      (el.querySelector('#signup-phone') as HTMLInputElement).focus();
    });
    expect(ring().style.opacity).toBe('1');
    expect(glass.style.boxShadow).toBe(shadowAtRest);
    expect(glass.style.transition).not.toContain('box-shadow');
  });
});

describe('phase 2 — l’adresse paraît', () => {
  test('dès que le numéro est donné', () => {
    const { el } = mount();
    type(el, '#signup-phone', '0612');
    expect(has(el, '#signup-email')).toBe(false);
    type(el, '#signup-phone', '0612345678');
    expect(phase(el)).toBe('email');
    expect(has(el, '#signup-email')).toBe(true);
  });

  test('jamais sans numéro plausible — « 42424242 » ou « 1111100000 » ne l’ouvrent pas (#9343)', () => {
    const { el } = mount();
    type(el, '#signup-phone', '42424242');
    expect(has(el, '#signup-email')).toBe(false);
    type(el, '#signup-phone', '1111100000');
    expect(has(el, '#signup-email')).toBe(false);
    expect(phase(el)).toBe('phone');
  });
});

/**
 * LE REFUS DU NUMÉRO SE DIT SOUS LE CHAMP (#9343) — lié à la saisie par
 * `aria-describedby`, annoncé par `role="alert"` ; jamais pendant la première
 * frappe, dès que le champ est quitté avec une saisie.
 */
describe('le refus du numéro, sous le champ', () => {
  const phoneInput = (el: HTMLElement) => el.querySelector('#signup-phone') as HTMLInputElement;
  const errorOf = (el: HTMLElement) => el.querySelector('#signup-phone-error');

  function blurPhone(el: HTMLElement) {
    act(() => {
      phoneInput(el).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      phoneInput(el).dispatchEvent(new FocusEvent('blur'));
    });
  }

  test('pendant la frappe, rien ne s’affiche', () => {
    const { el } = mount();
    type(el, '#signup-phone', '061');
    expect(errorOf(el)).toBeNull();
    expect(phoneInput(el).getAttribute('aria-invalid')).toBe('false');
  });

  test('quitté trop court ⇒ « trop court », cité par le champ et annoncé', () => {
    const { el } = mount();
    type(el, '#signup-phone', '061234');
    blurPhone(el);
    expect(errorOf(el)?.textContent).toBe('Ce numéro est trop court : 9 chiffres au moins.');
    expect(errorOf(el)?.getAttribute('role')).toBe('alert');
    expect(phoneInput(el).getAttribute('aria-describedby')).toBe('signup-phone-error');
    expect(phoneInput(el).getAttribute('aria-invalid')).toBe('true');
  });

  test('quitté rempli d’un motif ⇒ « ne semble pas réel »', () => {
    const { el } = mount();
    type(el, '#signup-phone', '1111100000');
    blurPhone(el);
    expect(errorOf(el)?.textContent).toBe('Ce numéro ne semble pas réel : vérifiez-le.');
  });

  test('corrigé ⇒ le refus disparaît et l’adresse paraît', () => {
    const { el } = mount();
    type(el, '#signup-phone', '061234');
    blurPhone(el);
    type(el, '#signup-phone', '0612345678');
    expect(errorOf(el)).toBeNull();
    expect(has(el, '#signup-email')).toBe(true);
  });

  test('donné puis EFFACÉ ⇒ l’absence se dit, et « Créer mon compte » s’éteint', () => {
    const { el } = mount();
    toChips(el);
    expect(primary(el).disabled).toBe(false);
    type(el, '#signup-phone', '');
    expect(errorOf(el)?.textContent).toBe('Saisissez votre numéro de téléphone pour continuer.');
    expect(primary(el).disabled).toBe(true);
  });
});

describe('l’adresse parue ne porte aucune note (#23998)', () => {
  function emailShown() {
    const harness = mount();
    type(harness.el, '#signup-phone', '0612345678');
    return harness.el;
  }

  test('ni phrase sous le champ, ni (i) : ce qui est envoyé se dit dans l’e-mail lui-même', () => {
    const el = emailShown();
    expect(has(el, '[data-field-note]')).toBe(false);
    expect(el.textContent).not.toContain('Un lien et un code');
    expect(el.querySelector('#signup-email')?.getAttribute('aria-describedby')).toBeNull();
  });

  test('le champ vide ne s’annonce pas invalide pour autant', () => {
    const el = emailShown();
    expect(el.querySelector('#signup-email')?.getAttribute('aria-invalid')).toBe('false');
  });
});

describe('phase 3 — deux puces, pas une carte (#23998)', () => {
  test('une adresse cohérente fait paraître `@pseudo` et la langue de lecture, et rien de déplié', () => {
    const { el } = mount();
    toChips(el);
    expect(phase(el)).toBe('identity');
    expect(chip(el, 'identity').textContent).toBe('@ada-lovelace');
    expect(chip(el, 'identity').getAttribute('aria-expanded')).toBe('false');
    expect(chip(el, 'language').textContent).toContain(readingLanguageName());
    expect(has(el, '#signup-username')).toBe(false);
    expect(has(el, '#signup-display-name')).toBe(false);
    expect(has(el, '#signup-password')).toBe(false);
    expect(has(el, '[data-signup-card]')).toBe(false);
    expect(el.textContent).not.toContain('Votre compte');
  });

  test('chaque puce est une cible de 44 px et se nomme en contenant ce qu’elle montre', () => {
    const { el } = mount();
    toChips(el);
    for (const name of ['identity', 'language'] as const) {
      expect(chip(el, name).style.minHeight).toBe('44px');
      expect(chip(el, name).getAttribute('type')).toBe('button');
    }
    expect(chip(el, 'identity').getAttribute('aria-label')).toBe('@ada-lovelace — modifier mon profil');
    expect(chip(el, 'language').getAttribute('aria-label')).toBe(`${readingLanguageName()} — changer ma langue de lecture`);
  });

  test('toucher `@pseudo` ouvre le nom affiché, le pseudo et le mot de passe, pré-dérivés et modifiables', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    expect(chip(el, 'identity').getAttribute('aria-expanded')).toBe('true');
    expect(chip(el, 'identity').getAttribute('aria-controls')).toBe('signup-identity-editor');
    expect(has(el, '#signup-identity-editor #signup-display-name')).toBe(true);
    expect(value(el, '#signup-username')).toBe('ada-lovelace');
    expect(value(el, '#signup-display-name')).not.toBe('');
    expect(el.querySelector('#signup-password')?.getAttribute('autocomplete')).toBe('new-password');
    type(el, '#signup-username', 'ada_l');
    expect(chip(el, 'identity').textContent).toBe('@ada_l');
  });

  test('retoucher `@pseudo` referme la zone, la saisie gardée', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    type(el, '#signup-username', 'ada_l');
    await click(el, '[data-signup-chip="identity"]');
    expect(el.querySelector('[data-signup-identity-editor]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(has(el, '#signup-username')).toBe(false);
    expect(chip(el, 'identity').textContent).toBe('@ada_l');
  });

  test('toucher la langue ouvre la feuille des langues', async () => {
    const { el } = mount();
    toChips(el);
    expect(document.querySelector('dialog')).toBeNull();
    await click(el, '[data-signup-chip="language"]');
    expect(document.querySelector('dialog')).not.toBeNull();
  });

  test('« Créer mon compte » s’active : l’inscription sans code est permise', () => {
    const { el } = mount();
    toChips(el);
    expect(primary(el).disabled).toBe(false);
  });

  test('le pseudo pris OUVRE la zone de lui-même, avec son refus et ses suggestions — une suggestion touchée le remplace', async () => {
    const { el } = mount({
      reply: { ok: false, status: 409, code: 'USERNAME_TAKEN', field: 'username', error: 'pris', suggestions: ['ada_l2', 'ada_l3'] },
    });
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(chip(el, 'identity').getAttribute('aria-expanded')).toBe('true');
    expect(has(el, '#signup-username-error')).toBe(true);
    const suggestion = [...el.querySelectorAll<HTMLButtonElement>('[data-username-suggestions] button')].find((b) => b.textContent === '@ada_l2');
    await act(async () => {
      suggestion?.click();
    });
    expect(value(el, '#signup-username')).toBe('ada_l2');
    expect(chip(el, 'identity').textContent).toBe('@ada_l2');
  });

  test('un pseudo refusé par ses bornes ne se referme pas sous les doigts', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    type(el, '#signup-username', 'a');
    await click(el, '[data-signup-chip="identity"]');
    expect(has(el, '#signup-username-error')).toBe(true);
    expect(primary(el).disabled).toBe(true);
  });

  test('« Est-ce vous ? » (#8216) se dit sous l’adresse', async () => {
    const { el } = mount({
      reply: {
        ok: false,
        status: 409,
        code: 'EMAIL_TAKEN',
        field: 'email',
        error: 'pris',
        emailOwner: { maskedDisplayName: 'A** L***', maskedUsername: 'a*******e', avatar: null },
      },
    });
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(el.textContent).toContain('Est-ce vous ?');
    expect(chip(el, 'identity').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('UN bouton : « Créer mon compte » (#23998)', () => {
  test('ni « Valider mon compte maintenant », ni code, ni « Parler aux autres » sur cet écran', () => {
    const { el } = mount();
    toChips(el);
    expect(has(el, '[data-signup-validate-now]')).toBe(false);
    expect(el.textContent).not.toContain('Valider mon compte');
    expect(el.textContent).not.toContain('Parler aux autres');
    expect([...el.querySelectorAll('button[type="submit"]')].map((b) => b.textContent)).toEqual(['Créer mon compte']);
  });

  test('crée le compte et entre dans l’onboarding, sans jamais montrer de code', async () => {
    const { el, sent } = mount();
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(sent.length).toBe(1);
    expect(location()).toBe('/onboarding');
    expect(has(el, '#verify-email-code')).toBe(false);
  });

  /** `auth.register` ÉTABLIT la session avant de répondre (#4264) : la
   * redirection des comptes déjà connectés ne doit pas mener à la liste. */
  test('la session que l’inscription établit mène à l’onboarding, pas à la liste', async () => {
    window.history.replaceState({}, '', '/signup');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <SignupScreen
          register={async () => {
            sessionStore.getState().establish({ user: { id: 'u-1', username: 'ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 86_400 });
            await Promise.resolve();
            return WITH_SESSION;
          }}
        />,
      );
    });
    toChips(container);
    await click(container, '[data-signup-primary]');
    expect(location()).toBe('/onboarding');
  });

  test('la charge porte le couple numéro + pays, et aucune alerte ne s’interpose (#9343)', async () => {
    const { el, sent } = mount();
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(el.querySelector('dialog[data-confirm-dialog="signup-phone-nudge"]')).toBeNull();
    expect(sent.length).toBe(1);
    expect(sent[0]?.phoneNumber).toBe('0612345678');
    expect(typeof sent[0]?.phoneCountryCode).toBe('string');
  });

  test('la charge ne perd AUCUN champ : ce que les puces replient part comme avant', async () => {
    const { el, sent } = mount();
    toChips(el);
    await click(el, '[data-signup-referral-toggle]');
    type(el, '#signup-referral', 'aff_ami');
    await click(el, '[data-signup-chip="identity"]');
    type(el, '#signup-display-name', 'Ada L.');
    type(el, '#signup-username', 'ada_l');
    type(el, '#signup-password', 'Un-mot-de-passe-solide-2026!');
    await click(el, '[data-signup-chip="identity"]');
    await click(el, '[data-signup-primary]');
    expect(Object.keys(sent[0] ?? {}).sort()).toEqual(
      ['affiliateToken', 'displayName', 'email', 'password', 'phoneCountryCode', 'phoneNumber', 'regionalLanguage', 'systemLanguage', 'username'].sort(),
    );
    expect(sent[0]).toMatchObject({
      email: EMAIL,
      phoneNumber: '0612345678',
      username: 'ada_l',
      displayName: 'Ada L.',
      password: 'Un-mot-de-passe-solide-2026!',
      affiliateToken: 'aff_ami',
    });
  });

  test('sans rien déplier, le pseudo et le nom DÉRIVÉS partent quand même, et aucun mot de passe', async () => {
    const { el, sent } = mount();
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(sent[0]?.username).toBe('ada-lovelace');
    expect(typeof sent[0]?.displayName).toBe('string');
    expect(sent[0] !== undefined && 'password' in sent[0]).toBe(false);
  });

  test('une invitation (`next`) garde la priorité', async () => {
    const { el } = mount({ url: '/signup?next=%2Fchat%2Fmshy_equipe' });
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(location()).toBe('/chat/mshy_equipe');
  });

  test('un compte créé SANS session va saisir son code sur l’écran du code, jeton d’attente retenu en mémoire vive', async () => {
    const { el } = mount({
      url: '/signup?next=%2Fchat%2Fmshy_equipe',
      reply: { ok: true, status: 200, data: { status: 'verification-required', accountCreated: true, email: EMAIL, pendingSessionToken: 'attente-2' } },
    });
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(window.location.pathname).toBe('/auth/verify-email');
    const search = new URLSearchParams(window.location.search);
    expect(search.get('email')).toBe(EMAIL);
    expect(search.get('next')).toBe('/chat/mshy_equipe');
    expect(pendingVerificationFor(EMAIL)).toEqual({ email: EMAIL, accountCreated: true, keepsSession: true, pendingSessionToken: 'attente-2' });
  });
});

/**
 * ÉPURE DES ÉCRANS D'ENTRÉE (#17584, #17666, #23998) — l'inscription ne dit
 * rien deux fois, et rien qu'on ne lui demande pas.
 */
describe('l’inscription ne dit rien deux fois', () => {
  test('les conditions et la confidentialité ne sont liées QU’UNE fois : par la phrase de consentement, pas aussi par le pied de page', () => {
    const { el } = mount();
    expect(el.querySelectorAll('a[href$="/terms"]').length).toBe(1);
    expect(el.querySelectorAll('a[href$="/privacy"]').length).toBe(1);
    expect(has(el, '[data-auth-site-footer]')).toBe(true);
    expect(has(el, '[data-auth-site-link="contact"]')).toBe(true);
  });

  test('le mot de passe déplié ne porte AUCUNE note : ni ce que fait son absence, ni « facultatif », ni déroulant', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    const block = el.querySelector('[data-signup-password-block]') as HTMLElement;
    expect(block.querySelectorAll('p').length).toBe(0);
    expect(block.textContent).toBe('Mot de passe');
    expect(el.textContent).not.toMatch(/Sans mot de passe|Facultatif|Pourquoi mettre un mot de passe/u);
    expect(has(block, 'button[aria-expanded]')).toBe(false);
  });

  test('un mot de passe valable ne fait paraître aucune phrase non plus', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    type(el, '#signup-password', 'Un-mot-de-passe-solide-2026!');
    const block = el.querySelector('[data-signup-password-block]') as HTMLElement;
    expect(block.querySelectorAll('p').length).toBe(0);
    expect(el.textContent).not.toContain('Votre compte sera actif');
  });

  test('un mot de passe refusé par la passerelle OUVRE la zone et se dit sous son champ', async () => {
    const { el } = mount({ reply: { ok: false, status: 400, code: 'VALIDATION_ERROR', field: 'password', error: 'Mot de passe trop faible' } });
    toChips(el);
    await click(el, '[data-signup-primary]');
    expect(has(el, '#signup-password')).toBe(true);
    expect(el.querySelector('#signup-password')?.getAttribute('aria-invalid')).toBe('true');
  });

  test('sous le bouton, UNE ligne de texte : la phrase légale, ses deux liens DANS la phrase', () => {
    const { el } = mount();
    toChips(el);
    const after = [...el.querySelectorAll('p')].filter(
      (p) => (primaryButton(el).compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && p.closest('[data-auth-site-footer]') === null,
    );
    expect(after.map((p) => p.textContent)).toEqual(['En continuant, vous acceptez les conditions d’utilisation et la politique de confidentialité.']);
    expect(after[0]?.querySelector('a[href$="/terms"]')?.textContent).toBe('conditions d’utilisation');
    expect(after[0]?.querySelector('a[href$="/privacy"]')?.textContent).toBe('politique de confidentialité');
  });

  test('« Je me connecte à mon compte » reste, et le parrainage reste replié', () => {
    const { el } = mount();
    toChips(el);
    expect(el.querySelector('a[data-signup-login]')?.textContent).toBe('Je me connecte à mon compte');
    expect(has(el, '[data-signup-referral-toggle]')).toBe(true);
    expect(has(el, '#signup-referral')).toBe(false);
  });
});

describe('/signup — ce qui paraît le dit en mouvement (#25365)', () => {
  test('les puces entrent en ressort, comme le barreau de l’adresse', () => {
    const { el } = mount();
    toChips(el);
    expect(el.querySelector('[data-signup-chip="identity"]')?.closest('[data-rung-reveal]')).not.toBeNull();
  });

  test('l’éditeur d’identité entre en ressort et sort en fondu', async () => {
    const { el } = mount();
    toChips(el);
    await click(el, '[data-signup-chip="identity"]');
    const editor = el.querySelector<HTMLElement>('[data-signup-identity-editor]');
    expect(editor?.className).toContain('signup-spring');
    expect(editor?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('le bandeau de refus glisse depuis le haut', async () => {
    const { el } = mount({ reply: { ok: false, status: 500, error: 'panne' } });
    toChips(el);
    await act(async () => {
      primaryButton(el).click();
      await Promise.resolve();
    });
    const banner = [...el.querySelectorAll<HTMLElement>('div[role="alert"]')].at(-1);
    expect(banner?.hasAttribute('data-layer-motion')).toBe(true);
    expect(banner?.style.getPropertyValue('--layer-shift')).toBe('0 -6px');
  });

  test('« Rester connecté » paraît en ressort avec les puces', () => {
    const { el } = mount();
    toChips(el);
    expect(el.querySelector('[data-keep-signed-in]')?.closest('[data-rung-reveal]')).not.toBeNull();
  });

  test('« Je me connecte à mon compte » répond au doigt', () => {
    expect(mount().el.querySelector('[data-signup-login]')?.className).toContain('btn-press');
  });

  test('pendant l’envoi, le bouton tourne la roue d’attente, jamais l’horloge de l’envoi en attente', async () => {
    const { el } = mount({ reply: new Promise(() => undefined) as never });
    toChips(el);
    await act(async () => {
      primaryButton(el).click();
      await Promise.resolve();
    });
    expect(primaryButton(el).getAttribute('aria-busy')).toBe('true');
    expect(primaryButton(el).querySelector('[data-auth-busy] .kit-progress-ring')).not.toBeNull();
    expect(primaryButton(el).querySelector('.animate-pulse')).toBeNull();
  });
});

describe('« Créer mon compte » inactif n’est jamais muet (#25365)', () => {
  function goOffline(): () => void {
    const rendre = stubGlobal(window.navigator, 'onLine', false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    return () => {
      rendre();
      act(() => {
        window.dispatchEvent(new Event('online'));
      });
    };
  }

  test('numéro valide, adresse vide : l’appui va à l’adresse et y dit son refus', () => {
    const { el } = mount();
    type(el, '#signup-phone', '0612345678');
    act(() => primaryButton(el).click());
    expect(document.activeElement?.id).toBe('signup-email');
    expect(el.querySelector('#signup-email')?.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('[role="alert"]')?.textContent?.length ?? 0).toBeGreaterThan(0);
  });

  test('numéro et adresse valides, mot de passe trop court : l’appui ouvre l’identité et va au mot de passe', () => {
    const { el } = mount();
    toChips(el);
    act(() => chip(el, 'identity').click());
    type(el, '#signup-password', 'abc');
    act(() => chip(el, 'identity').click());
    act(() => primaryButton(el).click());
    expect(has(el, '[data-signup-identity-editor]')).toBe(true);
    expect(document.activeElement?.id).toBe('signup-password');
    expect(el.querySelector('#signup-password')?.getAttribute('aria-invalid')).toBe('true');
  });

  test('hors ligne, le bouton est éteint pour de bon : le bandeau répond', () => {
    const { el } = mount();
    toChips(el);
    const backOnline = goOffline();
    try {
      expect(primaryButton(el).disabled).toBe(true);
      const banner = el.querySelector('[data-signup-offline]');
      expect(banner?.getAttribute('role')).toBe('status');
      expect(banner?.hasAttribute('data-layer-motion')).toBe(true);
    } finally {
      backOnline();
    }
  });
});

describe('/signup — le pays et le refus du numéro répondent (#25365)', () => {
  test('le bouton pays presse ; le refus du numéro glisse, garde son id et son marqueur', () => {
    const { el } = mount();
    expect(el.querySelector('[data-signup-country]')?.className).toContain('btn-press');
    act(() => primaryButton(el).click());
    const refusal = el.querySelector<HTMLElement>('#signup-phone-error');
    expect(refusal?.hasAttribute('data-signup-phone-error')).toBe(true);
    expect(refusal?.getAttribute('role')).toBe('alert');
    expect(refusal?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('la feuille Pays marque le pays courant', async () => {
    const { el } = mount();
    await click(el, '[data-signup-country]');
    const current = document.querySelectorAll('[aria-current="true"]');
    expect(current.length).toBe(1);
    expect(current[0]?.querySelector('svg')).not.toBeNull();
  });
});
