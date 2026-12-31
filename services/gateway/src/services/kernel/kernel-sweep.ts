/**
 * Le balayage du Kernel (#21490) : ce qui n'a jamais été validé, et les sessions
 * d'ouverture mortes. Les coffres restés en DESTROYING ne sont pas les siens :
 * `KernelEraseResumeJob` les finit et prévient leur propriétaire.
 *
 * La ligne part d'abord, SOUS CONDITION, les fichiers ensuite : l'ordre inverse
 * détruirait le contenu d'un élément validé, ou d'un dépôt repris, entre la
 * lecture et l'effacement. Un arrêt entre les deux laisse du chiffré sans clé,
 * que `sweepOrphanKernelFiles` retrouve (#26615).
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import { kernelPartKeys } from './kernel-erase';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelSweep' });

/** Un ajout avec code jamais validé vit 24 h. */
export const KERNEL_PENDING_ITEM_TTL_MS = 24 * 60 * 60 * 1000;
/** Un ajout sans code (#25158) vit une heure après l'échéance de son jeton. */
export const KERNEL_DEPOSIT_SWEEP_GRACE_MS = 60 * 60 * 1000;
const BATCH = 500;

export type RemoveKernelFiles = (keys: readonly string[]) => Promise<void>;
export type PendingKernelItem = { readonly id: string; readonly storageKey: string; readonly partCount: number; readonly depositTokenHash: string | null };
export const PENDING_KERNEL_ITEM_SELECT = { id: true, storageKey: true, partCount: true, depositTokenHash: true } as const;

/** Efface un élément encore en cours, tel qu'il a été LU. Faux : il a été validé, repris ou retiré depuis, et garde ses parts. */
export async function erasePendingItem(prisma: KernelPrisma, item: PendingKernelItem, removeFiles: RemoveKernelFiles): Promise<boolean> {
  const erased = await settledWrite(prisma, (tx) => tx.kernelItem.deleteMany({
    where: { id: item.id, state: 'PENDING', ...(item.depositTokenHash ? { depositTokenHash: item.depositTokenHash } : {}) },
  }));
  if (erased !== 1) return false;
  await removeFiles(kernelPartKeys(item));
  return true;
}

export async function sweepKernel(
  prisma: KernelPrisma,
  { now, removeFiles }: { readonly now: Date; readonly removeFiles: RemoveKernelFiles },
): Promise<{ pendingItems: number; sessions: number }> {
  const before = (ageMs: number) => new Date(now.getTime() - ageMs);
  // D'abord : un stockage lent ne retarde pas la fermeture des sessions échues.
  const { count: sessions } = await prisma.kernelSession.deleteMany({ where: { expiresAt: { lt: now } } });
  const stale = await prisma.kernelItem.findMany({
    where: {
      state: 'PENDING',
      OR: [
        { AND: [unset('depositKeyId')], createdAt: { lt: before(KERNEL_PENDING_ITEM_TTL_MS) } },
        { NOT: unset('depositKeyId'), depositExpiresAt: { lt: before(KERNEL_DEPOSIT_SWEEP_GRACE_MS) } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
    select: PENDING_KERNEL_ITEM_SELECT,
  });
  const erased = await stale.reduce<Promise<number>>(async (total, item) => {
    const count = await total;
    try {
      return count + Number(await erasePendingItem(prisma, item, removeFiles));
    } catch (error) {
      logger.error('Kernel item not swept', error, { itemId: item.id });
      return count;
    }
  }, Promise.resolve(0));
  return { pendingItems: erased, sessions };
}
