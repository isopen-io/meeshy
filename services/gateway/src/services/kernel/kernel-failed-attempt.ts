/** Compter un code faux de My Kernel, et poser sa conséquence, dans UNE transaction (#21491). */
import { kernelAttemptPolicy, type KernelAttemptOutcome } from '@meeshy/shared/utils/kernel-attempt-policy';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { closeVault, NO_PENDING_ATTEMPT } from './kernel-erase';
import { settledWrite, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelAttempts' });

export type KernelCountedFailure = { readonly failures: number; readonly outcome: KernelAttemptOutcome; readonly lockedUntil: Date | null };

/** Une seule place d'essai par coffre : le compteur ne bouge presque jamais entre la lecture et l'écriture. */
const ROUNDS = 6;

/**
 * L'écriture qui libère la place de l'essai pose aussi la pause, qui referme les sessions, ou commence la destruction :
 * entre deux écritures, un essai de plus passait, et un arrêt de la passerelle perdait la conséquence. Le compteur lu
 * est dans la condition : changé entre-temps, on relit. `null` : cet essai est déjà réglé.
 */
export async function countFailedAttempt(
  prisma: KernelPrisma,
  { vaultId, epoch, loginId, now, destroyAt }: { readonly vaultId: string; readonly epoch: number; readonly loginId: string; readonly now: Date; readonly destroyAt: number }
): Promise<KernelCountedFailure | null> {
  for (let round = 0; round < ROUNDS; round += 1) {
    const before = await prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    if (!before || before.pendingLoginId !== loginId) return null;
    const failures = before.consecutiveFailures + 1;
    const outcome = kernelAttemptPolicy(failures, destroyAt);
    const lockedUntil = outcome.lockForMs > 0 ? new Date(now.getTime() + outcome.lockForMs) : null;
    const count = await settledWrite(prisma, async (tx) => {
      const counted = await tx.kernelAttemptLedger.updateMany({
        where: { vaultId, pendingLoginId: loginId, consecutiveFailures: before.consecutiveFailures },
        data: { consecutiveFailures: failures, lastFailureAt: now, ...(lockedUntil ? { lockedUntil } : {}), ...NO_PENDING_ATTEMPT },
      });
      if (counted.count !== 1) return counted;
      if (outcome.destroy) await closeVault(tx, { vaultId, epoch, erasedAt: now, reason: 'FAILURES' });
      return counted;
    });
    if (count !== 1) continue;
    // Hors de la transaction : une session qui sert écrit sans cesse sa ligne, et ce conflit ferait perdre l'échec
    // lui-même. La pause ferme déjà ces sessions (`requireSession`), et dure plus qu'elles : ceci ne fait que ranger,
    // et sa panne ne retient ni le courriel ni le journal.
    if (lockedUntil) await prisma.kernelSession.deleteMany({ where: { vaultId } }).catch((error: unknown) => logger.error('kernel sessions left after a pause', loggablePrismaError(error)));
    return { failures, outcome, lockedUntil };
  }
  throw new Error('kernel attempt ledger never settled');
}

type Counted = { readonly consecutiveFailures: number; readonly lastFailureAt: Date | null };
type Coded = { readonly state: string; readonly opaqueRecord: string | null; readonly codeChangedAt: Date | null };

/**
 * Un coffre que son compteur condamnait et que rien n'a détruit : un arrêt, avant que la destruction ne s'écrive avec
 * l'échec. Seuls les échecs du code EN PLACE comptent : un coffre recréé n'hérite pas du compteur de l'ancien.
 */
export const isDoomed = (vault: Coded | null, ledger: Counted | null, destroyAt: number): boolean =>
  vault?.state === 'ACTIVE' && Boolean(vault.opaqueRecord) && ledger !== null && ledger.consecutiveFailures >= destroyAt
  && ledger.lastFailureAt !== null && ledger.lastFailureAt >= (vault.codeChangedAt ?? new Date(0));
