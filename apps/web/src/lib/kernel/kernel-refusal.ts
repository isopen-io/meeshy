import type { KernelDepositSettingReply } from '@meeshy/shared/types/kernel-deposit';

import { countOf, dateOf, decodeDepositSetting } from './kernel-wire';

export type KernelWrongCode = {
  readonly consecutiveFailures: number;
  readonly lockedUntil: number | null;
  readonly destroyed: boolean;
  readonly attemptsBeforeNextConsequence: number;
  readonly nextFailureDestroys: boolean;
};

/** Les refus du Kernel, lus dans le corps de l'erreur, dans le même ordre que les apps. */
export type KernelRefusal =
  /** `retryAfterMs` : la passerelle est là mais n'a pas pu répondre, la même demande se refait. Absent : elle n'a pas de Kernel. */
  | { readonly kind: 'unavailable'; readonly retryAfterMs?: number }
  /** Aucune réponse : hors ligne, délai passé. La passerelle a pu recevoir la demande. */
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'account-expired' }
  | { readonly kind: 'no-vault' }
  | { readonly kind: 'exists' }
  | { readonly kind: 'destroyed' }
  | { readonly kind: 'locked'; readonly until: number | null }
  /** `until` : l'heure où la place se libère ; `null` si la passerelle ne la dit pas, ou pas lisiblement. */
  | { readonly kind: 'attempt-in-progress'; readonly interrupted: boolean; readonly until: number | null }
  /** L'essai n'est plus en place. `attempt-lost` : la passerelle l'a rendu pendant une panne (#26665), rien n'a été compté. */
  | { readonly kind: 'no-attempt' }
  | { readonly kind: 'attempt-lost' }
  | { readonly kind: 'wrong-code'; readonly failure: KernelWrongCode }
  | { readonly kind: 'session-required' }
  | { readonly kind: 'full' }
  | { readonly kind: 'password' }
  | { readonly kind: 'password-not-set' }
  | { readonly kind: 'too-many-attempts' }
  | { readonly kind: 'too-many-code-changes' }
  /** Les refus de l'ajout sans code (#25160) qui ont une suite à eux ; tout autre mène au code. */
  | { readonly kind: 'deposit-code-required' }
  | { readonly kind: 'deposit-token-invalid' }
  | { readonly kind: 'deposit-setting-conflict'; readonly held: KernelDepositSettingReply }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'server'; readonly status: number };

export class KernelRefused extends Error {
  constructor(readonly refusal: KernelRefusal) {
    super(`kernel: ${refusal.kind}`);
  }
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;

/** Le 404 de Fastify pour une route que cette passerelle ne connaît pas encore : jamais celui d'un coffre absent. */
export const isRouteAbsent = (status: number, body: unknown): boolean =>
  status === 404 && isObject(body) && body.statusCode === 404 && typeof body.message === 'string' && /^Route .+ not found$/.test(body.message);

const CODES: Readonly<Record<string, KernelRefusal>> = {
  KERNEL_NO_VAULT: { kind: 'no-vault' },
  KERNEL_NO_ATTEMPT: { kind: 'no-attempt' },
  KERNEL_VAULT_EXISTS: { kind: 'exists' },
  KERNEL_VAULT_DESTROYED: { kind: 'destroyed' },
  KERNEL_SESSION_REQUIRED: { kind: 'session-required' },
  KERNEL_QUOTA_EXCEEDED: { kind: 'full' },
  INVALID_PASSWORD: { kind: 'password' },
  PASSWORD_REQUIRED: { kind: 'password' },
  PASSWORD_NOT_SET: { kind: 'password-not-set' },
  KERNEL_TOO_MANY_CODE_CHANGES: { kind: 'too-many-code-changes' },
  KERNEL_DEPOSIT_CODE_REQUIRED: { kind: 'deposit-code-required' },
  KERNEL_DEPOSIT_TOKEN_INVALID: { kind: 'deposit-token-invalid' },
};

const RETRY_AFTER_MS = 2_000;

/** Le délai dit dans la réponse, sinon dans son en-tête. Sans notre code, un 503 vient de ce qui précède la passerelle : elle va revenir. */
function unavailable(code: string, served: unknown, header: string | null | undefined): KernelRefusal {
  const seconds = typeof served === 'number' ? served : /^\d+$/.test(header ?? '') ? Number(header) : null;
  if (seconds === null && code === 'KERNEL_UNAVAILABLE') return { kind: 'unavailable' };
  return { kind: 'unavailable', retryAfterMs: seconds === null ? RETRY_AFTER_MS : Math.max(0, seconds * 1000) };
}

export function refusalOf(status: number, body: unknown, options: { readonly erasing: boolean; /** L'en-tête `Retry-After`. */ readonly retryAfter?: string | null }): KernelRefusal {
  const e = isObject(body) ? body : {};
  const code = typeof e.code === 'string' ? e.code : '';
  if (status === 401) return { kind: 'account-expired' };
  if (code === 'KERNEL_DESTROY_UNAVAILABLE') return { kind: 'server', status };
  if (status === 503) return unavailable(code, e.retryAfter, options.retryAfter);
  if (code === 'KERNEL_LOCKED' || status === 423) return { kind: 'locked', until: dateOf(e.lockedUntil) };
  if (code === 'KERNEL_ATTEMPT_IN_PROGRESS') return { kind: 'attempt-in-progress', interrupted: e.reason === 'interrupted', until: dateOf(e.retryAt) };
  if (code === 'KERNEL_WRONG_CODE') {
    return {
      kind: 'wrong-code',
      failure: {
        consecutiveFailures: countOf(e.consecutiveFailures),
        lockedUntil: dateOf(e.lockedUntil),
        destroyed: e.destroyed === true,
        attemptsBeforeNextConsequence: countOf(e.attemptsBeforeNextConsequence),
        nextFailureDestroys: e.nextFailureDestroys === true,
      },
    };
  }
  if (code === 'KERNEL_DEPOSIT_SETTING_CONFLICT') return { kind: 'deposit-setting-conflict', held: decodeDepositSetting(e) };
  const known = CODES[code];
  if (known !== undefined) return known;
  if (status === 410) return { kind: 'destroyed' };
  if (status === 429 && options.erasing) return { kind: 'too-many-attempts' };
  return status === 400 ? { kind: 'invalid' } : { kind: 'server', status };
}

/**
 * Après le DERNIER envoi d'une création, seul un refus de la passerelle prouve que rien n'a été créé : une réponse
 * perdue, illisible ou un 5xx peuvent suivre une création appliquée.
 */
export const mayHaveBeenApplied = (error: unknown): boolean =>
  !(error instanceof KernelRefused) || error.refusal.kind === 'unreachable' || error.refusal.kind === 'unavailable' || (error.refusal.kind === 'server' && error.refusal.status >= 500);
