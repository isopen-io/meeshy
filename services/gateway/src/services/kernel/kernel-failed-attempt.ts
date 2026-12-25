/** Compter un code faux de My Kernel, et poser sa pause, en UNE écriture (#21491). */
import { kernelAttemptPolicy, type KernelAttemptOutcome } from '@meeshy/shared/utils/kernel-attempt-policy';
import { NO_PENDING_ATTEMPT } from './kernel-erase';
import { settledWrite, type KernelPrisma } from './kernel-writes';

export type KernelCountedFailure = { readonly failures: number; readonly outcome: KernelAttemptOutcome; readonly lockedUntil: Date | null };

/**
 * L'écriture qui libère la place de l'essai pose aussi la pause : entre deux écritures, un essai de plus passait, et
 * un arrêt de la passerelle perdait la pause. Le compteur lu est dans la condition : changé entre-temps, on relit.
 * `null` : cet essai est déjà réglé.
 */
export async function countFailedAttempt(
  prisma: KernelPrisma,
  { vaultId, loginId, now, destroyAt }: { readonly vaultId: string; readonly loginId: string; readonly now: Date; readonly destroyAt: number }
): Promise<KernelCountedFailure | null> {
  for (;;) {
    const before = await prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    if (!before || before.pendingLoginId !== loginId) return null;
    const failures = before.consecutiveFailures + 1;
    const outcome = kernelAttemptPolicy(failures, destroyAt);
    const lockedUntil = outcome.lockForMs > 0 ? new Date(now.getTime() + outcome.lockForMs) : null;
    const count = await settledWrite(prisma, (tx) => tx.kernelAttemptLedger.updateMany({
      where: { vaultId, pendingLoginId: loginId, consecutiveFailures: before.consecutiveFailures },
      data: { consecutiveFailures: failures, lastFailureAt: now, ...(lockedUntil ? { lockedUntil } : {}), ...NO_PENDING_ATTEMPT },
    }));
    if (count === 1) return { failures, outcome, lockedUntil };
  }
}
