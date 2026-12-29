/** Les refus de My Kernel, communs au coffre et aux dépôts. Code servi : `KERNEL_<code>`. */
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { isWriteConflict } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'Kernel' });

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

/** Ce que l'appelant reçoit de ce que la base n'a pas mené à bout : un refus du Kernel tel quel ; toute autre erreur se journalise, et se redemande. */
export function refusalOrRetry(error: unknown): KernelServiceError {
  if (error instanceof KernelServiceError) return error;
  if (!isWriteConflict(error)) logger.error('kernel database call not finished', loggablePrismaError(error));
  return kernelRetryLater();
}

/** Tant qu'aucune place n'est prise pour lui, l'appareil n'a qu'à refaire sa demande (#26665). */
export const orAskAgain = <T>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => { throw refusalOrRetry(error); });
