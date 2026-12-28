/**
 * Le quota d'un coffre (#21490). Les octets comptés sont les PALIERS des lignes
 * de l'époque, validées ou non : rien à débiter ni à rendre, une ligne effacée
 * cesse de compter. `kernel-room.ts` le tient sous des ajouts simultanés.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import { KernelServiceError } from './kernel-errors';
import type { KernelRoom } from './kernel-room';
import { unset } from './kernel-writes';

export const KERNEL_VAULT_QUOTA = { items: 10_000, bytes: 20 * 1024 ** 3 } as const;

/** Les paliers de taille servis (aucune taille exacte ne sort du coffre). */
export function kernelSizeBucket(bytes: number): number {
  const KIB = 1024;
  if (bytes <= 0) return 0;
  let bucket = 64 * KIB;
  while (bucket < bytes) bucket *= 2;
  return bucket;
}

const quotaRoom = (where: Prisma.KernelItemWhereInput): KernelRoom => ({
  where,
  limit: KERNEL_VAULT_QUOTA,
  full: async () => new KernelServiceError('QUOTA_EXCEEDED', KERNEL_VAULT_QUOTA),
});

type VaultEpoch = { readonly vaultId: string; readonly epoch: number };

/** Pour un dépôt : toutes les lignes du coffre. */
export const depositQuota = ({ vaultId, epoch }: VaultEpoch): KernelRoom => quotaRoom({ vaultId, epoch });

/**
 * Pour un ajout avec code : tout sauf les dépôts en cours, que le propriétaire ne
 * voit nulle part et ne peut donc pas retirer. Gardés ensuite, ils peuvent porter
 * le coffre au-delà du quota, au plus de ce qu'admet leur boîte.
 */
export const sessionQuota = ({ vaultId, epoch }: VaultEpoch): KernelRoom => quotaRoom({
  vaultId, epoch, OR: [{ state: { in: ['COMMITTED', 'DEPOSITED'] } }, unset('depositKeyId')],
});
