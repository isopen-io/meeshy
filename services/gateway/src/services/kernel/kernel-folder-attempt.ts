/**
 * Un code de DOSSIER faux ne compte pour rien (#26902, décision du porteur : « le code faux compté, c'est uniquement
 * pour accéder au Kernel »). OPAQUE le vérifie toujours, et la place d'essai reste unique par coffre ; mais il n'avance
 * ni l'échelle, ni les interruptions, ne pose ni pause ni courriel, et n'efface rien. Un code juste ne remet rien à zéro.
 */
import { kernelAttemptsBeforeNextConsequence } from '@meeshy/shared/utils/kernel-attempt-policy';
import { NO_PENDING_ATTEMPT } from './kernel-erase';
import { refusalOrRetry } from './kernel-errors';
import type { KernelAttemptContext, KernelNotices } from './kernel-notices';
import type { KernelTarget, KernelUnlockFailure } from './KernelVaultService';
import { settledWrite, type KernelPrisma } from './kernel-writes';

export type KernelFolderTarget = Exclude<KernelTarget, 'VAULT'>;

/** La porte d'un essai en place ; une ligne d'avant les dossiers n'en nomme aucune : c'est le coffre. */
export const doorOf = (pendingTarget: string | null | undefined): KernelTarget => (pendingTarget ?? 'VAULT') as KernelTarget;

/**
 * Aucun échec : c'est ce que les clients livrés savent lire sans annoncer d'essai restant ni d'effacement. Le vrai
 * compte du coffre n'a rien à faire ici.
 */
const uncounted = (destroyAt: number): KernelUnlockFailure => ({
  consecutiveFailures: 0,
  lockedUntil: null,
  destroyed: false,
  attemptsBeforeNextConsequence: kernelAttemptsBeforeNextConsequence(0, destroyAt).attempts,
  nextFailureDestroys: false,
});

type Refused = {
  readonly vaultId: string;
  readonly userId: string;
  readonly loginId: string;
  readonly target: KernelFolderTarget;
  readonly destroyAt: number;
  readonly context: KernelAttemptContext | null;
};

/** Rend la place et laisse une ligne au journal du propriétaire, une seule par essai. */
export async function refuseFolderCode(prisma: KernelPrisma, effects: Pick<KernelNotices, 'recordSecurityEvent'>, attempt: Refused): Promise<KernelUnlockFailure> {
  const { vaultId, userId, loginId, target, destroyAt, context } = attempt;
  const count = await settledWrite(prisma, (tx) => tx.kernelAttemptLedger.updateMany({ where: { vaultId, pendingLoginId: loginId }, data: NO_PENDING_ATTEMPT }))
    .catch((error: unknown) => { throw refusalOrRetry(error); });
  if (count === 1) {
    await effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_UNLOCK_FAILED', severity: 'LOW', status: 'FAILED',
      description: `My Kernel: wrong folder code (${target})`, metadata: { target }, context,
    });
  }
  return uncounted(destroyAt);
}
