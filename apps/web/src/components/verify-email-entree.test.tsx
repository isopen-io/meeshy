import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';
import type { ResendVerificationData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import type { VerifyEmailData, VerifyEmailRequest } from '@/lib/api/verify-email';
import { forgetPendingVerification } from '@/lib/pending-verification';
import { createIntervalClock, type IntervalClockScheduler } from '@/lib/view/interval-clock';

import { VerifyEmailFlow, type VerifyEmailFlowDeps } from './verify-email-flow';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/auth/verify-email' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;
let rendreEnLigne: () => void = () => undefined;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  rendreEnLigne();
  rendreEnLigne = () => undefined;
  forgetPendingVerification();
  window.history.replaceState({}, '', '/auth/verify-email');
});

function fakeClock() {
  const scheduler: IntervalClockScheduler = {
    setInterval: () => ({}),
    clearInterval: () => undefined,
    now: () => 0,
  };
  return { clock: createIntervalClock(1_000, scheduler), now: () => 0 };
}

function verifyStub(responses: ReadonlyArray<ApiResult<VerifyEmailData>>) {
  const calls: VerifyEmailRequest[] = [];
  const verifyEmail = async (request: VerifyEmailRequest) => {
    calls.push(request);
    return responses[Math.min(calls.length - 1, responses.length - 1)] ?? { ok: false as const, status: 400, error: 'Invalid' };
  };
  return { calls, verifyEmail };
}

function resendReturning(result: ApiResult<ResendVerificationData>) {
  const calls: string[] = [];
  const resendVerification = async (email: string) => {
    calls.push(email);
    return result;
  };
  return { calls, resendVerification };
}

const SENT: ApiResult<ResendVerificationData> = { ok: true, status: 200, data: { message: 'ok' } };

function mount(deps: Partial<VerifyEmailFlowDeps> = {}, options: { readonly token?: string } = {}): HTMLDivElement {
  const { clock, now } = fakeClock();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const full: VerifyEmailFlowDeps = {
    verifyEmail: verifyStub([]).verifyEmail,
    resendVerification: resendReturning(SENT).resendVerification,
    clock,
    now,
    ...deps,
  };
  act(() => {
    root.render(<VerifyEmailFlow email="ada@meeshy.example" token={options.token ?? null} next={null} deps={full} />);
  });
  return container;
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const resendButton = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[data-verify-resend]');

async function clickResend(el: HTMLElement) {
  await act(async () => {
    resendButton(el)?.click();
    await Promise.resolve();
  });
}

async function typeCode(el: HTMLElement, value: string) {
  const input = el.querySelector('#verify-email-code') as HTMLInputElement;
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('renvoyer le code montre ce qui s’est passé', () => {
  test('un envoi refusé hors réseau ne lance aucun décompte et le dit', async () => {
    const resend = resendReturning({ ok: false, status: 0, error: 'network' });
    const el = mount({ resendVerification: resend.resendVerification });
    await clickResend(el);
    expect(resend.calls).toEqual(['ada@meeshy.example']);
    expect(resendButton(el)?.disabled).toBe(false);
    expect(text(resendButton(el))).toBe('Renvoyer le code');
    expect(text(el.querySelector('[data-verify-resend-refusal]'))).toBe('Pas de connexion. Vérifiez votre réseau et réessayez.');
    expect(el.textContent).not.toContain('Code renvoyé');
  });

  test('un refus du serveur dit que le code n’est pas parti, sans rien dire du compte', async () => {
    const el = mount({ resendVerification: resendReturning({ ok: false, status: 500, error: 'boom' }).resendVerification });
    await clickResend(el);
    expect(text(el.querySelector('[data-verify-resend-refusal]'))).toBe('Le code n’a pas pu être envoyé. Réessayez.');
  });

  test('trop de demandes : le refus le dit', async () => {
    const el = mount({ resendVerification: resendReturning({ ok: false, status: 429, error: 'slow down' }).resendVerification });
    await clickResend(el);
    expect(text(el.querySelector('[data-verify-resend-refusal]'))).toBe('Trop de tentatives — réessayez dans quelques minutes.');
  });

  test('un envoi réussi affiche « Code renvoyé ! » en fondu pendant le décompte', async () => {
    const el = mount();
    await clickResend(el);
    const done = el.querySelector('[data-verify-resend-done]');
    expect(done?.getAttribute('role')).toBe('status');
    expect(done?.hasAttribute('data-layer-motion')).toBe(true);
    expect(text(done)).toBe('Code renvoyé !');
    expect(text(resendButton(el))).toContain('30s');
    expect(el.querySelector('[data-verify-resend-refusal]')).toBeNull();
  });

  test('le nom accessible du bouton est son texte visible', async () => {
    const el = mount();
    expect(resendButton(el)?.hasAttribute('aria-label')).toBe(false);
    await clickResend(el);
    expect(resendButton(el)?.hasAttribute('aria-label')).toBe(false);
  });
});

describe('six chiffres valent un « Vérifier »', () => {
  test('coller six chiffres vérifie une seule fois', async () => {
    const stub = verifyStub([{ ok: false, status: 400, error: 'Invalid or expired verification code' }]);
    const el = mount({ verifyEmail: stub.verifyEmail });
    await typeCode(el, '123456');
    expect(stub.calls).toEqual([{ email: 'ada@meeshy.example', code: '123456' }]);
  });

  test('un code refusé ne repart pas tout seul ; un nouveau code complet, si', async () => {
    const stub = verifyStub([{ ok: false, status: 400, error: 'Invalid or expired verification code' }]);
    const el = mount({ verifyEmail: stub.verifyEmail });
    await typeCode(el, '123456');
    await typeCode(el, '123456');
    expect(stub.calls.length).toBe(1);
    await typeCode(el, '12345');
    await typeCode(el, '123457');
    expect(stub.calls.map((c) => ('code' in c ? c.code : null))).toEqual(['123456', '123457']);
  });

  test('hors ligne, six chiffres ne partent pas', async () => {
    rendreEnLigne = stubGlobal(window.navigator, 'onLine', false);
    const stub = verifyStub([]);
    const el = mount({ verifyEmail: stub.verifyEmail });
    await typeCode(el, '123456');
    expect(stub.calls.length).toBe(0);
  });
});

describe('le conseil des indésirables vit sous le champ du code', () => {
  test('entre le champ et « Vérifier », une seule fois', () => {
    const el = mount();
    const hints = el.querySelectorAll('[data-spam-hint]');
    expect(hints.length).toBe(1);
    const form = el.querySelector('form');
    const hint = hints[0];
    expect(form?.contains(hint ?? null)).toBe(true);
    const input = el.querySelector('#verify-email-code');
    const submit = el.querySelector('button[type="submit"]');
    expect(input !== null && hint !== undefined && (input.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(submit !== null && hint !== undefined && (hint.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });
});

describe('« E-mail vérifié ! » n’a qu’une sortie', () => {
  test('le retour disparaît, « Continuer » reste', async () => {
    const stub = verifyStub([{ ok: true, status: 200, data: { message: 'Email vérifié' } }]);
    const el = mount({ verifyEmail: stub.verifyEmail });
    expect(el.querySelector('[data-auth-back]')).not.toBeNull();
    await typeCode(el, '123456');
    await act(async () => {
      await Promise.resolve();
    });
    expect(el.textContent).toContain('E-mail vérifié !');
    expect(el.querySelector('[data-auth-back]')).toBeNull();
    expect([...el.querySelectorAll('a')].some((a) => text(a) === 'Continuer')).toBe(true);
  });
});

describe('la vérification du lien entre en fondu et l’enveloppe respire', () => {
  test('pendant la vérification du lien', () => {
    const verifyEmail = () => new Promise<ApiResult<VerifyEmailData>>(() => undefined);
    const el = mount({ verifyEmail, appHandoff: { target: () => null, open: () => undefined, watch: () => () => undefined } }, { token: 'tok-1' });
    const status = el.querySelector('[role="status"]');
    expect(text(status)).toContain('Vérification du lien…');
    expect(status?.hasAttribute('data-layer-motion')).toBe(true);
    expect(status?.querySelector('.auth-wait-pulse')).not.toBeNull();
  });

  test('le lien ouvert dans l’app entre en fondu', () => {
    const appHandoff = {
      target: () => 'meeshy://verify',
      open: () => undefined,
      watch: (_ms: number, done: (opened: boolean) => void) => {
        done(true);
        return () => undefined;
      },
    };
    const el = mount({ appHandoff }, { token: 'tok-1' });
    const status = el.querySelector('[role="status"]');
    expect(text(status)).toContain('Le lien a été ouvert dans l’app Meeshy.');
    expect(status?.hasAttribute('data-layer-motion')).toBe(true);
  });
});
