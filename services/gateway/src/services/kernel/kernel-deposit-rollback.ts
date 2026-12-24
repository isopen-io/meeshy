/**
 * Avant de revenir à une passerelle qui ne connaît pas les dépôts (#25158, § 6.2).
 *
 * Elle prendrait un dépôt en cours pour un ajout avec code et le validerait sans
 * clé : ceux-là s'effacent. Elle cacherait un élément déposé sans rien dire :
 * ceux-là se COMPTENT, ce sont des données d'utilisateur, et tant qu'il en reste
 * on corrige en avançant.
 */
import { UNCONVERTED } from './kernel-deposit-store';
import { PENDING_KERNEL_ITEM_SELECT, erasePendingItem, type RemoveKernelFiles } from './kernel-sweep';
import type { KernelPrisma } from './kernel-writes';

const BATCH = 200;

export async function rollbackKernelDeposits(
  prisma: KernelPrisma,
  { enabled, removeFiles }: { readonly enabled: boolean; readonly removeFiles: RemoveKernelFiles },
): Promise<{ readonly erased: number; readonly remaining: number }> {
  if (enabled) throw new Error('KERNEL_DEPOSIT_ENABLED est ouvert : le fermer et redéployer la passerelle d’abord');
  let erased = 0;
  let after: string | null = null;
  for (;;) {
    const batch = await prisma.kernelItem.findMany({
      where: { state: 'PENDING', ...UNCONVERTED, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: PENDING_KERNEL_ITEM_SELECT,
    });
    if (batch.length === 0) break;
    for (const item of batch) erased += Number(await erasePendingItem(prisma, item, removeFiles));
    after = batch[batch.length - 1]!.id;
  }
  const remaining = await prisma.kernelItem.count({ where: { OR: [{ state: 'DEPOSITED' }, UNCONVERTED] } });
  return { erased, remaining };
}
