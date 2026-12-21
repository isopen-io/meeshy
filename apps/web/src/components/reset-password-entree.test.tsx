import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { ApiResult } from '@/lib/api/http';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { ResetPasswordFlow, type ResetPasswordFlowDeps } from './reset-password-flow';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/reset-password' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadAccountRecoveryCatalog('fr')]);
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
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
});

type TokenReply = ApiResult<{ readonly valid: boolean; readonly requires2FA?: boolean }>;
type ResetReply = ApiResult<{ readonly message: string }>;

const VALID: TokenReply = { ok: true, status: 200, data: { valid: true } };
const SAVED: ResetReply = { ok: true, status: 200, data: { message: 'ok' } };

function deps(token: TokenReply | null, reply: ResetReply = SAVED): ResetPasswordFlowDeps {
  return {
    verifyResetToken: token === null ? () => new Promise<TokenReply>(() => undefined) : async () => token,
    resetPassword: async () => reply,
  };
}

async function mount(token: string | null, flowDeps: ResetPasswordFlowDeps): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<ResetPasswordFlow token={token} deps={flowDeps} />);
    await Promise.resolve();
  });
  return container;
}

function fill(el: HTMLElement, id: string, value: string) {
  const input = el.querySelector(`#${id}`) as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function sendPassword(el: HTMLElement) {
  fill(el, 'reset-password', 'Sup3r!Secret1');
  fill(el, 'reset-password-confirm', 'Sup3r!Secret1');
  await act(async () => {
    el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const link = (el: HTMLElement, label: string) => [...el.querySelectorAll('a')].find((a) => text(a) === label);
const button = (el: HTMLElement, label: string) => [...el.querySelectorAll('button')].find((b) => text(b) === label);

describe('« Mot de passe enregistré » confirme d’un rebond, sans redire le bouton', () => {
  test('fondu, coche qui rebondit, « Se connecter » qui répond au doigt, aucune phrase en trop', async () => {
    const el = await mount('tok', deps(VALID));
    await sendPassword(el);
    const status = el.querySelector('[role="status"]');
    expect(text(status)).toContain('Mot de passe enregistré');
    expect(status?.hasAttribute('data-layer-motion')).toBe(true);
    expect(status?.querySelector('.kit-toggle-pop svg')).not.toBeNull();
    expect(link(el, 'Se connecter')?.className).toContain('btn-press');
    expect(status?.querySelectorAll('p').length).toBe(0);
  });
});

describe('la vérification du lien respire', () => {
  test('la clé pulse et l’état entre en fondu', async () => {
    const el = await mount('tok', deps(null));
    const checking = el.querySelector('[data-reset-checking]');
    expect(text(checking)).toContain('Vérification du lien…');
    expect(checking?.hasAttribute('data-layer-motion')).toBe(true);
    expect(checking?.querySelector('.auth-wait-pulse')).not.toBeNull();
  });
});

describe('les refus parlent comme sur les autres portes', () => {
  test('lien invalide : l’état entre en fondu, « Demander un nouveau lien » répond au doigt', async () => {
    const el = await mount('tok', deps({ ok: true, status: 200, data: { valid: false } }));
    const refused = el.querySelector('[data-reset-refused]');
    expect(refused?.hasAttribute('data-layer-motion')).toBe(true);
    expect(link(el, 'Demander un nouveau lien')?.className).toContain('btn-press');
  });

  test('hors ligne à la vérification : un refus animé et « Réessayer » qui répond au doigt', async () => {
    const el = await mount('tok', deps({ ok: false, status: 0, error: 'network' }));
    const offline = el.querySelector('[data-reset-offline]');
    expect(offline?.hasAttribute('data-layer-motion')).toBe(true);
    expect(offline?.querySelector('[role="alert"]')?.hasAttribute('data-layer-motion')).toBe(true);
    expect(button(el, 'Réessayer')?.className).toContain('btn-press');
  });

  test('un refus à l’envoi paraît comme un refus de la connexion', async () => {
    const el = await mount('tok', deps(VALID, { ok: false, status: 429, error: 'slow' }));
    await sendPassword(el);
    const alert = el.querySelector('form [role="alert"]');
    expect(text(alert).length > 0).toBe(true);
    expect(alert?.hasAttribute('data-layer-motion')).toBe(true);
  });
});

describe('le code de second facteur entre comme un palier et prend le focus', () => {
  test('exigé à l’envoi : le champ paraît en ressort, le curseur y est', async () => {
    const el = await mount('tok', deps(VALID, { ok: false, status: 400, error: '2FA code required', code: 'TWO_FACTOR_REQUIRED' }));
    await sendPassword(el);
    const field = el.querySelector('#reset-2fa-code');
    expect(field?.closest('[data-rung-reveal]')).not.toBeNull();
    expect(el.querySelector('#reset-2fa-code-lead')?.closest('[data-rung-reveal]')).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

describe('le code exigé dès l’ouverture du lien ne vole pas le focus du mot de passe', () => {
  test('le premier champ garde le curseur', async () => {
    const el = await mount('tok', deps({ ok: true, status: 200, data: { valid: true, requires2FA: true } }));
    expect(el.querySelector('#reset-2fa-code')).not.toBeNull();
    expect(document.activeElement).not.toBe(el.querySelector('#reset-2fa-code'));
  });
});
