/**
 * La suppression d'un compte emporte son coffre My Kernel (audit adversarial
 * de #21482). `KernelItem` ne porte pas de `userId` : sans ce site, la purge
 * laissait le coffre, ses clés enveloppées et ses parts chiffrées sur le
 * stockage. Ici rien ne survit, pas même la ligne DESTROYED qui sert de
 * mémoire à un compte vivant : le compte n'existe plus.
 *
 * Une part que le stockage refuse d'effacer est journalisée et n'arrête rien,
 * comme `removeBlobs` du service : les clés sont déjà parties, elle est
 * illisible, et le balayage des médias la retrouvera.
 */

import { enhancedLogger } from '../../utils/logger-enhanced';
import type { MediaObjectStore } from '../storage/objects/MediaObjectStore';
import { processMediaObjectStores } from '../storage/objects/mediaObjectStoreFactory';
import { kernelPartKeys, type KernelPrisma } from './KernelVaultService';

const logger = enhancedLogger.child({ module: 'eraseKernelOf' });

export type KernelBlobRemover = Pick<MediaObjectStore, 'remove'>;

type ItemKeys = { readonly id: string; readonly storageKey: string; readonly partCount: number };

async function removeParts(store: KernelBlobRemover, item: ItemKeys): Promise<void> {
  await Promise.all(kernelPartKeys(item).map((key) =>
    store.remove(key).catch((error: unknown) =>
      logger.warn('kernel part not erased with its account', { key, error: error instanceof Error ? error.message : String(error) }),
    ),
  ));
}

/** Rend le nombre de coffres effacés (0 ou 1). */
export async function eraseKernelOf(
  prisma: KernelPrisma,
  userId: string,
  store: KernelBlobRemover = processMediaObjectStores().store,
): Promise<number> {
  const vault: { id: string } | null = await prisma.kernelVault.findUnique({ where: { userId }, select: { id: true } });
  await prisma.kernelSession.deleteMany({ where: { userId } });
  await prisma.kernelDestroyToken.deleteMany({ where: { userId } });
  if (!vault) return 0;

  for (;;) {
    const batch: ItemKeys[] = await prisma.kernelItem.findMany({ where: { vaultId: vault.id }, take: 200, select: { id: true, storageKey: true, partCount: true } });
    if (batch.length === 0) break;
    await Promise.all(batch.map((item) => removeParts(store, item)));
    await prisma.kernelItem.deleteMany({ where: { id: { in: batch.map((item) => item.id) } } });
  }
  await prisma.kernelCategoryKey.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelAttemptLedger.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelSession.deleteMany({ where: { vaultId: vault.id } });
  await prisma.kernelDestroyToken.deleteMany({ where: { vaultId: vault.id } });
  const { count } = await prisma.kernelVault.deleteMany({ where: { id: vault.id, userId } });
  return count;
}
