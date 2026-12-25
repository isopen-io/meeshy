import { countOf, dateOf } from './kernel-wire';

export type KernelWrongCode = {
  readonly consecutiveFailures: number;
  readonly lockedUntil: number | null;
  readonly destroyed: boolean;
  readonly attemptsBeforeNextConsequence: number;
  readonly nextFailureDestroys: boolean;
};

/** Les refus du Kernel, lus dans le corps de l'erreur, dans le même ordre que les apps. */
export type KernelRefusal =
  | { readonly kind: 'unavailable' }
  /** Aucune réponse : hors ligne, délai passé. La passerelle a pu recevoir la demande. */
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'account-expired' }
  | { readonly kind: 'no-vault' }
  | { readonly kind: 'exists' }
  | { readonly kind: 'destroyed' }
  | { readonly kind: 'locked'; readonly until: number | null }
  | { readonly kind: 'attempt-in-progress'; readonly interrupted: boolean }
  | { readonly kind: 'wrong-code'; readonly failure: KernelWrongCode }
  | { readonly kind: 'session-required' }
  | { readonly kind: 'full' }
  | { readonly kind: 'password' }
  | { readonly kind: 'password-not-set' }
  | { readonly kind: 'too-many-attempts' }
  | { readonly kind: 'too-many-code-changes' }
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
  KERNEL_VAULT_EXISTS: { kind: 'exists' },
  KERNEL_VAULT_DESTROYED: { kind: 'destroyed' },
  KERNEL_SESSION_REQUIRED: { kind: 'session-required' },
  KERNEL_QUOTA_EXCEEDED: { kind: 'full' },
  INVALID_PASSWORD: { kind: 'password' },
  PASSWORD_REQUIRED: { kind: 'password' },
  PASSWORD_NOT_SET: { kind: 'password-not-set' },
  KERNEL_TOO_MANY_CODE_CHANGES: { kind: 'too-many-code-changes' },
};

export function refusalOf(status: number, body: unknown, options: { readonly erasing: boolean }): KernelRefusal {
  const e = isObject(body) ? body : {};
  const code = typeof e.code === 'string' ? e.code : '';
  if (status === 401) return { kind: 'account-expired' };
  if (code === 'KERNEL_DESTROY_UNAVAILABLE') return { kind: 'server', status };
  if (status === 503) return { kind: 'unavailable' };
  if (code === 'KERNEL_LOCKED' || status === 423) return { kind: 'locked', until: dateOf(e.lockedUntil) };
  if (code === 'KERNEL_ATTEMPT_IN_PROGRESS') return { kind: 'attempt-in-progress', interrupted: e.reason === 'interrupted' };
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
