/**
 * L'essai d'une ouverture, quand la base manque (#26564).
 *
 * Rien n'a pu être deviné : la place se rend sans compter. La base ne la rend pas
 * toujours du premier coup ; on insiste un moment, puis on répond, et la place se
 * libère toute seule à l'échéance de l'essai.
 *
 * La réponse est partie, mais rien ne dit encore si le code est juste : l'essai
 * reste en place, et la même demande se refait.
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

async function insist<T>(ask: () => Promise<T>, [pause, ...later]: readonly number[] = PAUSES_MS): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (pause === undefined || error instanceof KernelServiceError) throw error;
    await new Promise((resolve) => setTimeout(resolve, pause));
    return insist(ask, later);
  }
}

/** Au-delà, une demande encore en route peut aboutir après : ce n'est donc jamais un échec que l'on compte. */
async function withinReach<T>(ask: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, WITHIN_MS); }).then(() => { throw new Error('no answer in time'); });
  try {
    return await Promise.race([late, insist(ask)]);
  } finally {
    clearTimeout(timer);
  }
}

/** Faux : la base ne l'a pas rendue à temps. L'écriture ne vise que CET essai. */
export async function releaseAttempt(prisma: KernelPrisma, { vaultId, loginId }: Attempt): Promise<boolean> {
  try {
    await withinReach(() => prisma.kernelAttemptLedger.updateMany({ where: { vaultId, pendingLoginId: loginId }, data: NO_PENDING_ATTEMPT }));
    return true;
  } catch (error) {
    logger.error('kernel attempt not released', loggablePrismaError(error), { vaultId });
    return false;
  }
}

/** Ce qu'il faut lire quand une preuve arrive. Panne qui dure : la même demande, au même `loginId`, se refait. */
export function attemptRead<T>(read: () => Promise<T>): Promise<T> {
  return withinReach(read).catch((error: unknown) => { throw refusalOrRetry(error); });
}

/** Quand la place se libère toute seule. `counting` : la réponse est partie pour la porte du Kernel, cette ouverture perdue s'ajoutera à ces interruptions, avec sa pause. */
type Held = { readonly expiresAt: Date; readonly counting?: KernelInterruptions };

function heldUntil({ expiresAt, counting }: Held): KernelServiceError {
  const pausedUntil = counting ? interruptionRetryAt(afterInterruption(counting, expiresAt), expiresAt) : null;
  return new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt: (pausedUntil ?? expiresAt).toISOString(), ...(pausedUntil ? { reason: 'interrupted' } : {}) });
}

/**
 * La base a manqué pendant un essai où rien ne s'est deviné : la place se rend,
 * et l'appelant reçoit ce refus. Un refus du Kernel reste le sien ; une
 * panne se redemande aussitôt, ou à l'heure où la place sera vraiment libre.
 */
export async function attemptLost(prisma: KernelPrisma, attempt: Attempt, error: unknown, held: Held): Promise<never> {
  const released = await releaseAttempt(prisma, attempt);
  const refusal = refusalOrRetry(error);
  throw released || error instanceof KernelServiceError ? refusal : heldUntil(held);
}
