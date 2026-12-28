/**
 * La suppression d'un compte emporte son coffre My Kernel (audit adversarial
 * de #21482). `KernelItem` ne porte pas de `userId` : sans ce site, la purge
 * laissait le coffre, ses clés enveloppées et ses parts chiffrées sur le
 * stockage. Ici rien ne survit, pas même la ligne DESTROYED qui sert de
 * mémoire à un compte vivant : le compte n'existe plus.
 *
 * Une part que le stockage refuse d'effacer n'arrête rien : elle est illisible,
 * et se retente jusqu'à disparaître (#26095). Sa trace ne nomme pas le compte.
 */

import type { MediaObjectStore } from '../storage/objects/MediaObjectStore';
import { processMediaObjectStores } from '../storage/objects/mediaObjectStoreFactory';
import { kernelPartKeys, type KernelPrisma } from './KernelVaultService';
import { removeKernelFiles } from './kernel-refused-files';

export type KernelBlobRemover = Pick<MediaObjectStore, 'remove'>;

type ItemKeys = { readonly id: string; readonly storageKey: string; readonly partCount: number };

/** Rend le nombre de coffres effacés (0 ou 1). */
export async function eraseKernelOf(
  prisma: KernelPrisma,
  userId: string,
  store: KernelBlobRemover = processMediaObjectStores().store,
): Promise<number> {
  const vault: { id: string } | null = await prisma.kernelVault.findUnique({ where: { userId }, select: { id: true } });
  await prisma.kernelSession.deleteMany({ where: { userId } });
  await prisma.kernelDestroyToken.deleteMany({ where: { userId } });
  const forgetNotices = () => prisma.kernelErasureNotice.deleteMany({ where: { userId } });
  if (!vault) {
    await forgetNotices();
    return 0;
  }

  for (;;) {
    const batch: ItemKeys[] = await prisma.kernelItem.findMany({ where: { vaultId: vault.id }, take: 200, select: { id: true, storageKey: true, partCount: true } });
    if (batch.length === 0) break;
    await Promise.all(batch.map((item) => removeKernelFiles(store, kernelPartKeys(item), prisma)));
    await prisma.kernelItem.deleteMany({ where: { id: { in: batch.map((item) => item.id) } } });
  }
  await prisma.kernelCategoryKey.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelAttemptLedger.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelSession.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelDestroyToken.deleteMany({ where: { vaultId: vault.id } });
  const { count } = await prisma.kernelVault.deleteMany({ where: { id: vault.id, userId } });
  // En dernier : un effacement en cours peut annoncer sa fin tant que le coffre existe, plus après.
  await forgetNotices();
  return count;
}
