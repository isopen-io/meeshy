import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PhoneTransferDeps } from '@/components/phone-transfer-dialog';
import type { RegisterBody, RegisterResponseData } from '@/lib/api/auth';
import type { ApiResult } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import SignupScreen from '@/routes/signup';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * REPRENDRE UN NUMÉRO RATTACHÉ À L’INSCRIPTION (#6650) — le conflit
 * `phoneOwnershipConflict` n’est plus une phrase sous le champ : il ouvre un
 * panneau (traits masqués, `initiate-registration` → code SMS →
 * `verify-registration` → `register` rejoué avec `phoneTransferToken`).
 *
 * `register` est injecté comme dans `signup-email-taken.test.tsx`, les deux
 * appels de transfert par la prop `phoneTransferDeps`.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/signup' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadAccountRecoveryCatalog('fr');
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
    sessionStore.getState().clearSession();
  });
  container.remove();
  window.history.pushState(null, '', '/signup');
});

const EMAIL = 'ada@meeshy.example';

const OWNER = {
  maskedDisplayName: 'N***',
  maskedUsername: 'n***a',
  maskedEmail: 'n***@x.io',
  phoneNumber: '0612345678',
  phoneCountryCode: 'FR',
} as const;

const CONFLICT: ApiResult<RegisterResponseData> = {
  ok: true,
  status: 200,
  data: {
    phoneOwnershipConflict: true,
    phoneOwnerInfo: OWNER,
    pendingRegistration: { email: EMAIL },
  },
};

const createdWith = (extra: { readonly phoneTransferFailed?: boolean } = {}): ApiResult<RegisterResponseData> => {
  const user = { id: 'u-9', username: 'ada', displayName: 'Ada' };
  return { ok: true, status: 200, data: { user, token: 'jwt-9', sessionToken: 'sess-9', expiresIn: 86400, ...extra } };
};
const CREATED = createdWith();
const CREATED_WITHOUT_NUMBER = createdWith({ phoneTransferFailed: true });

function render(node: ReactNode): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return container;
}

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) => text(b) === label) as HTMLButtonElement | undefined;

function type(el: HTMLElement, selector: string, value: string) {
  if (selector === '#signup-email' && el.querySelector('#signup-email') === null) {
    const phone = el.querySelector('#signup-phone') as HTMLInputElement;
    act(() => {
      phone.value = '612345678';
      phone.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  const input = el.querySelector(selector) as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitForm(el: HTMLElement) {
  await act(async () => {
    el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

/** Premier envoi : conflit de numéro. Renvoie l’écran et les appels. */
async function conflictedSignup(registerResponses: ApiResult<RegisterResponseData>[]) {
  const registerCalls: RegisterBody[] = [];
  let index = 0;
  const register = async (body: RegisterBody) => {
    registerCalls.push(body);
    return registerResponses[Math.min(index++, registerResponses.length - 1)]!;
  };
  const initiations: { phoneNumber: string; phoneCountryCode: string; pendingUsername: string; pendingEmail: string }[] = [];
  const verifications: { transferId: string; code: string }[] = [];
  const phoneTransferDeps: PhoneTransferDeps = {
    initiateTransfer: async (input) => {
      initiations.push(input);
      return { ok: true as const, status: 200, data: { transferId: 'transfer-1' } };
    },
    verifyTransfer: async (input) => {
      verifications.push(input);
      return { ok: true as const, status: 200, data: { verified: true, transferToken: 'transfer-token-1' } };
    },
  };
  const el = render(
    <SignupScreen
      register={register}
      phoneTransferDeps={phoneTransferDeps}
    />,
  );
  type(el, '#signup-email', EMAIL);
  type(el, '#signup-phone', '612345678');
  await submitForm(el);
  await settleUntil(() => el.querySelector('[data-phone-transfer-owner]') !== null);
  return { el, registerCalls, initiations, verifications };
}

/** Le panneau ouvert : traits masqués, puis le geste qui demande le code. */
async function startTransfer(el: HTMLElement) {
  const action = [...el.querySelectorAll('button')].find((b) => /reprendre|transf[ée]r|retrouver/i.test(text(b)))!;
  expect(action).toBeDefined();
  await act(async () => {
    action.click();
  });
  const code = el.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement | null;
  expect(code).not.toBeNull();
  return code!;
}

async function completeTransfer(el: HTMLElement) {
  const code = await startTransfer(el);
  act(() => {
    code.value = '123456';
    code.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    code.closest('form')?.requestSubmit();
  });
  await settleUntil(() => el.querySelector('input[autocomplete="one-time-code"]') === null);
}

describe('le conflit ouvre un panneau, pas une phrase', () => {
  test('les traits masqués du détenteur sont affichés, jamais le compte complet', async () => {
    const { el, registerCalls } = await conflictedSignup([CONFLICT]);
    expect(registerCalls).toHaveLength(1);
    expect(text(el)).toContain('N***');
    expect(text(el)).toContain('n***a');
    expect(text(el)).toContain('n***@x.io');
    expect(text(el)).not.toContain('nora@x.io');
  });

  test('initiate → code → verify → register rejoué avec phoneTransferToken', async () => {
    const { el, registerCalls, initiations, verifications } = await conflictedSignup([CONFLICT, CREATED]);
    await completeTransfer(el);

    expect(registerCalls).toHaveLength(2);
    expect(registerCalls[0]?.phoneTransferToken).toBeUndefined();
    expect(initiations).toHaveLength(1);
    expect(initiations[0]?.phoneNumber).toBe('612345678');
    expect(initiations[0]?.phoneCountryCode).toBe(registerCalls[0]?.phoneCountryCode ?? '');
    expect(initiations[0]?.pendingEmail).toBe(EMAIL);
    expect(typeof initiations[0]?.pendingUsername).toBe('string');
    expect(initiations[0]?.pendingUsername?.length ?? 0).toBeGreaterThan(0);
    expect(verifications).toEqual([{ transferId: 'transfer-1', code: '123456' }]);
    expect(registerCalls[1]?.phoneTransferToken).toBe('transfer-token-1');
    expect(registerCalls[1]?.phoneNumber).toBe('612345678');
  });
});

describe('jeton de transfert refusé', () => {
  test('400 INVALID_TRANSFER_TOKEN : retour au conflit, sans compte créé', async () => {
    const { el, registerCalls } = await conflictedSignup([
      CONFLICT,
      { ok: false, status: 400, code: 'INVALID_TRANSFER_TOKEN', error: 'Token de transfert invalide ou expiré' },
    ]);
    await completeTransfer(el);

    expect(registerCalls).toHaveLength(2);
    await settleUntil(() => el.querySelector('[data-phone-transfer-owner]') !== null);
    expect(text(el)).toContain('n***a');
    expect(text(el)).toContain('La demande a expiré. Recommencez.');
    expect(el.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
    expect(window.location.pathname).toBe('/signup');
  });
});

describe('claimEmail + transfert', () => {
  test('revendiquer l’adresse pendant un transfert : refus sans appel', async () => {
    const { el, registerCalls } = await conflictedSignup([
      CONFLICT,
      { ok: false, status: 409, code: 'EMAIL_TAKEN', field: 'email', error: 'Email already used', emailOwner: { maskedDisplayName: 'A***', maskedUsername: 'a***a', avatar: null } },
    ]);
    await completeTransfer(el);

    expect(registerCalls).toHaveLength(2);
    const claim = button(el, 'Ce n’est pas moi');
    expect(claim).toBeDefined();
    await act(async () => {
      claim?.click();
    });
    // Aucun troisième appel : ni claimEmail ni jeton ne partent ensemble.
    expect(registerCalls).toHaveLength(2);
    expect(text(el)).toContain('Un numéro repris ne peut pas accompagner une adresse déjà utilisée.');
  });
});

describe('la preuve ne vaut que pour le numéro prouvé', () => {
  test('numéro changé après la reprise : l’inscription part sans le jeton', async () => {
    const { el, registerCalls } = await conflictedSignup([CONFLICT, { ok: false, status: 500, error: 'panne' }, CREATED]);
    await completeTransfer(el);
    expect(registerCalls[1]?.phoneTransferToken).toBe('transfer-token-1');

    type(el, '#signup-phone', '698765432');
    await submitForm(el);
    expect(registerCalls[2]?.phoneNumber).toBe('698765432');
    expect('phoneTransferToken' in (registerCalls[2] ?? {})).toBe(false);
  });

  test('numéro inchangé après une panne : la preuve ressert, sans second SMS', async () => {
    const { el, registerCalls, initiations } = await conflictedSignup([CONFLICT, { ok: false, status: 500, error: 'panne' }, CREATED]);
    await completeTransfer(el);
    await submitForm(el);
    expect(registerCalls[2]?.phoneTransferToken).toBe('transfer-token-1');
    expect(initiations).toHaveLength(1);
  });
});

describe('ce que la reprise change, et ce qu’elle a donné', () => {
  test('le titulaire se reconnaît à ses traits masqués et à ses initiales, sans image', async () => {
    const served = { ...OWNER, avatar: 'https://cdn.example/n.png' };
    const { el } = await conflictedSignup([{ ok: true, status: 200, data: { phoneOwnershipConflict: true, phoneOwnerInfo: served, pendingRegistration: { email: EMAIL } } }]);
    const owner = el.querySelector('[data-phone-transfer-owner]');
    expect(owner?.querySelector('img')).toBeNull();
    expect(el.innerHTML).not.toContain('cdn.example');
    expect(text(owner)).toContain('N***');
  });

  test('ce que l’autre compte perd se dit avant la demande et avant la confirmation', async () => {
    const { el } = await conflictedSignup([CONFLICT]);
    const consequence = 'L’autre compte n’aura plus ce numéro pour se connecter, et son titulaire sera prévenu.';
    expect(text(el)).toContain(consequence);
    await startTransfer(el);
    expect(text(el)).toContain(consequence);
  });

  test('compte créé sans le numéro : l’écran le dit et mène au profil', async () => {
    const { el } = await conflictedSignup([CONFLICT, CREATED_WITHOUT_NUMBER]);
    await completeTransfer(el);
    await settleUntil(() => el.querySelector('[data-phone-not-moved]') !== null);
    expect(text(el)).toContain('Votre compte est créé, mais ce numéro n’a pas pu être repris.');
    expect(window.location.pathname).toBe('/signup');
    await act(async () => {
      button(el, 'Ajouter mon numéro')?.click();
    });
    expect(window.location.pathname).toBe('/me');
  });

  test('la passerelle ne dit rien d’un échec : l’arrivée se poursuit, sans phrase', async () => {
    const { el } = await conflictedSignup([CONFLICT, CREATED]);
    await completeTransfer(el);
    await settleUntil(() => window.location.pathname !== '/signup');
    expect(el.querySelector('[data-phone-not-moved]')).toBeNull();
    expect(window.location.pathname).toBe('/onboarding');
  });

  test('« Continuer » poursuit l’arrivée', async () => {
    const lost = await conflictedSignup([CONFLICT, CREATED_WITHOUT_NUMBER]);
    await completeTransfer(lost.el);
    await settleUntil(() => lost.el.querySelector('[data-phone-not-moved]') !== null);
    await act(async () => {
      button(lost.el, 'Continuer')?.click();
    });
    await settleUntil(() => window.location.pathname !== '/signup');
    expect(window.location.pathname).toBe('/onboarding');
  });
});
