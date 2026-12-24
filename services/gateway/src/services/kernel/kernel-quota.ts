/**
 * Le quota d'un coffre (#21490). Les octets comptés sont les PALIERS des lignes
 * de l'époque, validées ou non : rien à débiter ni à rendre, une ligne effacée
 * cesse de compter. Un compte de lignes par palier, plutôt qu'une somme : elle
 * dépasserait un entier de 32 bits.
 *
 * Deux ajouts simultanés peuvent passer ensemble au dernier élément : c'est une
 * borne de place, pas une garde d'accès.
 */
import type { KernelPrisma } from './kernel-writes';

export const KERNEL_VAULT_QUOTA = { items: 10_000, bytes: 20 * 1024 ** 3 } as const;

export async function kernelQuotaAllows(prisma: KernelPrisma, vault: { readonly vaultId: string; readonly epoch: number }, addedBytes: number): Promise<boolean> {
  const buckets = await prisma.kernelItem.groupBy({
    by: ['cipherSize'],
    where: { vaultId: vault.vaultId, epoch: vault.epoch },
    _count: { _all: true },
  });
  const items = buckets.reduce((total, bucket) => total + bucket._count._all, 0);
  const bytes = buckets.reduce((total, bucket) => total + bucket.cipherSize * bucket._count._all, 0);
  return items < KERNEL_VAULT_QUOTA.items && bytes + addedBytes <= KERNEL_VAULT_QUOTA.bytes;
}
