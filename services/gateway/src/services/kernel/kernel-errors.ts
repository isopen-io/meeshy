/** Les refus de My Kernel, communs au coffre et aux dépôts. Code servi : `KERNEL_<code>`. */
export type KernelError =
  | 'NO_VAULT'
  | 'VAULT_EXISTS'
  | 'VAULT_DESTROYED'
  | 'LOCKED'
  | 'ATTEMPT_IN_PROGRESS'
  | 'NO_ATTEMPT'
  | 'WRONG_CODE'
  | 'CATEGORY_NOT_OWN_CODE'
  | 'SESSION_REQUIRED'
  | 'QUOTA_EXCEEDED'
  | 'INVALID_INPUT'
  | 'UNAVAILABLE'
  | 'DEPOSIT_CODE_REQUIRED'
  | 'DEPOSIT_TOKEN_INVALID'
  | 'DEPOSIT_KEY_MISMATCH'
  | 'DEPOSIT_NOT_READY'
  | 'DEPOSIT_IN_PROGRESS'
  | 'DEPOSIT_SETTING_CONFLICT'
  | 'DEPOSIT_INBOX_FULL'
  | 'DEPOSIT_BUDGET_EXCEEDED';

export class KernelServiceError extends Error {
  constructor(
    readonly code: KernelError,
    readonly details: Record<string, unknown> = {}
  ) {
    super(code);
  }
}

/** Rien à relire, ou trop de conflits d'écriture : l'appareil recommence. */
export const kernelRetryLater = (): KernelServiceError => new KernelServiceError('UNAVAILABLE', { retryAfter: 2 });
