/**
 * Rendre la place d'un essai sans le compter : rien n'a pu être deviné.
 *
 * Une base en panne ne la rend pas du premier coup (#26564). On insiste un
 * moment, puis on répond : la place se libère alors toute seule à l'échéance de
 * l'essai, et cette ouverture perdue compte pour une interruption.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { NO_PENDING_ATTEMPT } from './kernel-erase';
import { KernelServiceError, refusalOrRetry } from './kernel-errors';
import { afterInterruption, interruptionRetryAt, type KernelInterruptions } from './kernel-interruptions';
import type { KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'Kernel' });

const PAUSES_MS: readonly number[] = [100, 300, 800];
/** Le pilote attend une base injoignable bien plus longtemps que la personne. */
const WITHIN_MS = 3_000;

type Attempt = { readonly vaultId: string; readonly loginId: string };

async function insist(write: () => Promise<unknown>, [pause, ...later]: readonly number[] = PAUSES_MS): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (pause === undefined) throw error;
    await new Promise((resolve) => setTimeout(resolve, pause));
    await insist(write, later);
  }
}

/** Faux : la base ne l'a pas rendue à temps. Une écriture encore en route peut aboutir après ; elle ne vise que CET essai. */
export async function releaseAttempt(prisma: KernelPrisma, { vaultId, loginId }: Attempt): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, WITHIN_MS); }).then(() => { throw new Error('no answer in time'); });
  try {
    await Promise.race([late, insist(() => prisma.kernelAttemptLedger.updateMany({ where: { vaultId, pendingLoginId: loginId }, data: NO_PENDING_ATTEMPT }))]);
    return true;
  } catch (error) {
    logger.error('kernel attempt not released', loggablePrismaError(error), { vaultId });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Quand la place se libère toute seule. `counting` : la réponse est partie, cette ouverture perdue s'ajoutera à ces interruptions, avec sa pause. */
type Held = { readonly expiresAt: Date; readonly counting?: KernelInterruptions };

function heldUntil({ expiresAt, counting }: Held): KernelServiceError {
  const pausedUntil = counting ? interruptionRetryAt(afterInterruption(counting, expiresAt), expiresAt) : null;
  return new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt: (pausedUntil ?? expiresAt).toISOString(), ...(pausedUntil ? { reason: 'interrupted' } : {}) });
}

/**
 * Une écriture a manqué pendant un essai où rien ne s'est deviné : la place se
 * rend, et l'appelant reçoit ce refus. Un refus du Kernel reste le sien ; une
 * panne se redemande aussitôt, ou à l'heure où la place sera vraiment libre.
 */
export async function attemptLost(prisma: KernelPrisma, attempt: Attempt, error: unknown, held: Held): Promise<never> {
  const released = await releaseAttempt(prisma, attempt);
  const refusal = refusalOrRetry(error);
  throw released || error instanceof KernelServiceError ? refusal : heldUntil(held);
}
