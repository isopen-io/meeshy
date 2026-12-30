import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { ApiResult } from '@/lib/api/http';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { ResetPasswordFlow, type ResetPasswordFlowDeps } from './reset-password-flow';

/**
 * « RÉESSAYER » APRÈS UNE VÉRIFICATION HORS LIGNE (#7487) — le bouton relance la vérification du jeton. Il
 * ramenait seulement l'écran sur l'attente, sans second appel : l'utilisateur y restait pour toujours.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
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
  document.documentElement.lang = 'fr';
});

type VerifyTokenData = { readonly valid: boolean; readonly requires2FA?: boolean };
type ResetData = { readonly message: string };

function verifySequenceStub(responses: ReadonlyArray<ApiResult<VerifyTokenData>>) {
  const calls: string[] = [];
  let i = 0;
  const verifyResetToken = async (token: string) => {
    calls.push(token);
    const r = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return r ?? { ok: false as const, status: 0, error: 'aucune réponse programmée' };
  };
  return { calls, verifyResetToken };
}

type ResetRequest = { token: string; newPassword: string; confirmPassword: string; twoFactorCode?: string };

function resetStub(responses: ReadonlyArray<ApiResult<ResetData>>) {
  const calls: ResetRequest[] = [];
  let i = 0;
  const resetPassword = async (request: ResetRequest) => {
    calls.push(request);
    const r = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return r ?? { ok: false as const, status: 0, error: 'aucune réponse programmée' };
  };
  return { calls, resetPassword };
}

async function mount(token: string | null, deps: ResetPasswordFlowDeps): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<ResetPasswordFlow token={token} deps={deps} />);
    await Promise.resolve();
  });
  return container;
}

async function clickRetry(el: HTMLDivElement): Promise<void> {
  const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Réessayer'));
  expect(button).not.toBeUndefined();
  await act(async () => {
    button?.click();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

const OFFLINE: ApiResult<VerifyTokenData> = { ok: false, status: 0, error: 'Failed to fetch' };
const VALID: ApiResult<VerifyTokenData> = { ok: true, data: { valid: true }, status: 200 };
const EXPIRED: ApiResult<VerifyTokenData> = { ok: true, data: { valid: false }, status: 200 };

describe('ResetPasswordFlow — « Réessayer » relance la vérification du jeton', () => {
  test('hors ligne puis en ligne : le second appel porte le même jeton, le formulaire apparaît', async () => {
    const verify = verifySequenceStub([OFFLINE, VALID]);
    const el = await mount('tok-retry', { verifyResetToken: verify.verifyResetToken, resetPassword: resetStub([]).resetPassword });
    expect(el.textContent).toContain('Pas de connexion');
    expect(verify.calls).toEqual(['tok-retry']);

    await clickRetry(el);

    expect(verify.calls).toEqual(['tok-retry', 'tok-retry']);
    expect(el.querySelector('form')).not.toBeNull();
    expect(el.textContent).not.toContain('Pas de connexion');
  });

  test('le jeton est devenu invalide entre-temps : « Réessayer » retombe sur l’état invalide, jamais le formulaire', async () => {
    const verify = verifySequenceStub([OFFLINE, EXPIRED]);
    const el = await mount('tok-spent', { verifyResetToken: verify.verifyResetToken, resetPassword: resetStub([]).resetPassword });
    expect(el.textContent).toContain('Pas de connexion');

    await clickRetry(el);

    expect(verify.calls).toEqual(['tok-spent', 'tok-spent']);
    expect(el.textContent).toContain('Lien invalide ou expiré');
    expect(el.querySelector('form')).toBeNull();
  });

  test('un second échec hors ligne réaffiche « Réessayer », et le troisième essai sert le formulaire', async () => {
    const verify = verifySequenceStub([OFFLINE, OFFLINE, VALID]);
    const el = await mount('tok-back', { verifyResetToken: verify.verifyResetToken, resetPassword: resetStub([]).resetPassword });

    await clickRetry(el);
    expect(verify.calls).toEqual(['tok-back', 'tok-back']);
    expect(el.textContent).toContain('Pas de connexion');
    expect(el.querySelector('form')).toBeNull();

    await clickRetry(el);
    expect(verify.calls).toEqual(['tok-back', 'tok-back', 'tok-back']);
    expect(el.querySelector('form')).not.toBeNull();
  });

  test('pendant que la vérification relancée est en vol, aucun formulaire ni bouton « Réessayer » : l’attente est affichée', async () => {
    const calls: string[] = [];
    let resolveVerify: ((value: ApiResult<VerifyTokenData>) => void) | undefined;
    const gate = new Promise<ApiResult<VerifyTokenData>>((resolve) => {
      resolveVerify = resolve;
    });
    const verifyResetToken = async (token: string) => {
      calls.push(token);
      return calls.length === 1 ? OFFLINE : gate;
    };
    const el = await mount('tok-pending', { verifyResetToken, resetPassword: resetStub([]).resetPassword });
    expect(el.textContent).toContain('Pas de connexion');

    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Réessayer'));
    expect(button).not.toBeUndefined();
    act(() => {
      button?.click();
    });

    expect(calls).toEqual(['tok-pending', 'tok-pending']);
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.includes('Réessayer'))).toBe(false);

    await act(async () => {
      resolveVerify?.(VALID);
      await gate;
    });
    expect(el.querySelector('form')).not.toBeNull();
  });
});
