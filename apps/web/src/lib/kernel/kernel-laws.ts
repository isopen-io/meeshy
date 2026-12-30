import { kernelAttemptsBeforeNextConsequence } from '@meeshy/shared/utils/kernel-attempt-policy';

import { encodeBase64Url } from './bytes';
import type { KernelKeptRefusal } from './kernel-kept-gate';
import { KernelRefused, type KernelRefusal } from './kernel-refusal';
import type { KernelCategory, KernelStatus } from './kernel-wire';

export type KernelLockInfo = {
  readonly failures: number;
  readonly attemptsBeforeNextConsequence: number;
  readonly nextConsequenceIsDestroy: boolean;
  readonly nextPauseMs: number;
  readonly nextFailureDestroys: boolean;
};

/** Le portillon a refusé ce message (#26055). Le même geste, tout de suite, serait refusé pareil. */
export type KernelKeptProblem = `kept:${KernelKeptRefusal}` | 'message-too-large';

/** Le même geste échouerait pareil. `file-changed` : le fichier n'est plus celui que sa ligne tient, il se choisit de nouveau. */
export type KernelFinalProblem = KernelKeptProblem | 'file-changed';

/** Ce qu'un échec dit à la personne ; l'écran le traduit. */
export type KernelProblem =
  | 'unavailable'
  /** La passerelle est là, mais n'a pas pu répondre. */
  | 'no-answer'
  | 'offline'
  | 'locked'
  | 'password'
  | 'password-not-set'
  | 'too-many-attempts'
  | 'too-many-code-changes'
  | 'category-closed'
  | 'code-not-proven'
  | 'destroyed'
  | 'interrupted'
  | 'opening-in-progress'
  | 'full'
  | 'too-large'
  | 'position-refused'
  | 'generic'
  | KernelFinalProblem;

/** Réessayer ne changerait rien : l'élément s'abandonne. */
export const isFinalProblem = (problem: string): problem is KernelFinalProblem => problem.startsWith('kept:') || problem === 'message-too-large' || problem === 'file-changed';

export type KernelPhase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'intro' }
  | { readonly kind: 'locked'; readonly info: KernelLockInfo }
  | { readonly kind: 'paused'; readonly until: number; readonly failures: number; readonly interrupted: boolean }
  | { readonly kind: 'destroyed'; readonly at: number | null; readonly byFailures: boolean }
  | { readonly kind: 'open' }
  | { readonly kind: 'failed'; readonly problem: KernelProblem };

/** `unconfirmed` : la requête finale est partie et sa réponse s'est perdue. Un refus de la passerelle est `failed`. */
export type KernelCreateOutcome = 'created' | 'created-but-locked' | 'unconfirmed' | 'failed';

export type KernelUnlockOutcome =
  | { readonly kind: 'opened' }
  | { readonly kind: 'wrong'; readonly info: KernelLockInfo }
  | { readonly kind: 'paused'; readonly until: number }
  /** Une autre ouverture tient la place, ou trop ont été interrompues : rien n'est compté, et le code se retape à cette heure. */
  | { readonly kind: 'waiting'; readonly until: number; readonly interrupted: boolean }
  | { readonly kind: 'destroyed' }
  /** Rien n'est parti : un échec de plus détruit le coffre, et la personne ne l'a pas encore accepté. */
  | { readonly kind: 'last-try' }
  | { readonly kind: 'failed'; readonly problem: KernelProblem };

/** Un dossier à code propre pas encore ouvert : on demande son code, on ne verrouille pas tout. */
export class KernelCategoryClosed extends Error {
  constructor() {
    super('kernel category closed');
  }
}

/** Le code proposé n'a pas ouvert (#26067) : rien n'est posé, l'ancien code reste. */
export class KernelCodeNotProven extends Error {
  constructor() {
    super('kernel code not proven');
  }
}

/** Le Kernel a été quitté pendant l'opération : ce qu'elle rapporte est jeté. */
export class KernelLeftDuringOperation extends Error {
  constructor() {
    super('kernel left during operation');
  }
}

export class KernelTooLarge extends Error {
  constructor() {
    super('kernel item too large');
  }
}

/** Validé par un essai dont la réponse s'est perdue, puis changé, ou illisible : sa ligne ne tient plus lieu de ce fichier. */
export class KernelFileChanged extends Error {
  constructor() {
    super('kernel: the file changed since it was kept');
  }
}

/** Pourquoi un message ne se gardera pas : quitter le Kernel oublie son brouillon, là où un média se reprend. `unconfirmed` : sa validation était partie. */
export type KernelKeepLoss = 'not-kept' | 'unconfirmed' | KernelFinalProblem;

/** Le message n'a plus le droit d'être gardé : son dépôt est retiré, rien n'en reste. */
export class KernelMessageRefused extends Error {
  constructor(readonly reason: KernelKeptRefusal) {
    super('kernel message refused');
  }
}

export const lockInfoOf = (status: KernelStatus): KernelLockInfo => ({
  failures: status.consecutiveFailures,
  attemptsBeforeNextConsequence: status.attemptsBeforeNextConsequence,
  nextConsequenceIsDestroy: status.nextConsequence === 'destroy',
  nextPauseMs: status.nextPauseMs,
  nextFailureDestroys: status.nextFailureDestroys,
});

export function phaseOf(status: KernelStatus, isOpen: boolean, now: number): KernelPhase {
  if (status.state === 'NONE') return { kind: 'intro' };
  if (status.state === 'DESTROYED') return { kind: 'destroyed', at: status.destroyedAt, byFailures: status.destroyedByFailures };
  if (!status.ready) return { kind: 'intro' };
  const failures = status.consecutiveFailures;
  if (status.lockedUntil !== null && status.lockedUntil > now) return { kind: 'paused', until: status.lockedUntil, failures, interrupted: false };
  if (isOpen) return { kind: 'open' };
  if (status.unlockRetryAt !== null && status.unlockRetryAt > now) return { kind: 'paused', until: status.unlockRetryAt, failures, interrupted: true };
  return { kind: 'locked', info: lockInfoOf(status) };
}

export const HOUR_MS = 3_600_000;

/** L'état du coffre tel que la réponse d'un essai le dit ; `null` : elle n'en dit rien. */
export function statusAfter(status: KernelStatus, refusal: KernelRefusal, now: number): KernelStatus | null {
  if (refusal.kind === 'locked') return { ...status, lockedUntil: refusal.until ?? now + HOUR_MS };
  if (refusal.kind === 'destroyed') return { ...status, state: 'DESTROYED', destroyedAt: null, destroyedByFailures: false };
  if (refusal.kind !== 'wrong-code') return null;
  const { consecutiveFailures, lockedUntil, destroyed, attemptsBeforeNextConsequence, nextFailureDestroys } = refusal.failure;
  if (destroyed) return { ...status, state: 'DESTROYED', consecutiveFailures, destroyedAt: now, destroyedByFailures: true };
  const { consequence, lockForMs } = kernelAttemptsBeforeNextConsequence(consecutiveFailures);
  return { ...status, consecutiveFailures, lockedUntil, attemptsBeforeNextConsequence, nextFailureDestroys, nextConsequence: consequence, nextPauseMs: lockForMs };
}

export function problemOf(error: unknown): KernelProblem {
  if (error instanceof KernelCategoryClosed) return 'category-closed';
  if (error instanceof KernelCodeNotProven) return 'code-not-proven';
  if (error instanceof KernelTooLarge) return 'too-large';
  if (error instanceof KernelFileChanged) return 'file-changed';
  if (error instanceof KernelMessageRefused) return `kept:${error.reason}`;
  if (!(error instanceof KernelRefused)) return 'generic';
  const { refusal } = error;
  switch (refusal.kind) {
    case 'unreachable':
      return 'offline';
    case 'session-required':
      return 'locked';
    case 'attempt-in-progress':
      return refusal.interrupted ? 'interrupted' : 'opening-in-progress';
    case 'attempt-lost':
      return 'no-answer';
    case 'unavailable':
      return refusal.retryAfterMs === undefined ? 'unavailable' : 'no-answer';
    case 'password':
    case 'password-not-set':
    case 'too-many-attempts':
    case 'too-many-code-changes':
    case 'destroyed':
    case 'full':
      return refusal.kind;
    default:
      return 'generic';
  }
}

export const OWN_ECHO_WINDOW_MS = 30_000;
const ABSORBED_KEPT = 8;

/** 128 bits au hasard : jamais un secret, seulement un nom pour reconnaître son écho. */
export const newOrigin = (): string => encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));

/**
 * L'écho de ses propres actions : la passerelle diffuse `kernel:state` à TOUS les appareils du compte, celui qui agit
 * compris. Seul un événement qui porte une origine tirée ICI, pour la même raison et dans la fenêtre, est absorbé ; tout
 * autre verrouille.
 */
export function createOwnEchoes() {
  let expected: readonly { readonly reason: string; readonly origin: string; readonly at: number }[] = [];
  let absorbed: readonly string[] = [];
  return {
    expect(reason: string, origin: string, at: number): void {
      expected = [...expected, { reason, origin, at }];
    },
    cancel(origin: string): void {
      expected = expected.filter((echo) => echo.origin !== origin);
    },
    absorb(reason: string, origin: string | undefined, now: number): boolean {
      expected = expected.filter((echo) => now - echo.at <= OWN_ECHO_WINDOW_MS);
      if (origin === undefined || !expected.some((echo) => echo.reason === reason && echo.origin === origin)) return false;
      expected = expected.filter((echo) => echo.origin !== origin);
      absorbed = [...absorbed, origin].slice(-ABSORBED_KEPT);
      return true;
    },
    wasAbsorbed: (origin: string): boolean => absorbed.includes(origin),
  };
}

export const CATEGORY_GRACE_MS = 60_000;

/** La minute des dossiers à code propre dont on vient de sortir. */
export function createCategoryGrace() {
  let leftAt: ReadonlyMap<KernelCategory, number> = new Map();
  const without = (categories: readonly KernelCategory[]) => new Map([...leftAt].filter(([category]) => !categories.includes(category)));
  return {
    left(category: KernelCategory, at: number): void {
      leftAt = new Map([...leftAt, [category, at]]);
    },
    entered(category: KernelCategory): void {
      leftAt = without([category]);
    },
    /** Rend les dossiers dont la minute est passée, et les oublie. */
    takeExpired(now: number): readonly KernelCategory[] {
      const expired = [...leftAt].filter(([, at]) => now - at >= CATEGORY_GRACE_MS).map(([category]) => category);
      leftAt = without(expired);
      return expired;
    },
    nextDeadline: (): number | null => (leftAt.size === 0 ? null : Math.min(...leftAt.values()) + CATEGORY_GRACE_MS),
    reset(): void {
      leftAt = new Map();
    },
  };
}
