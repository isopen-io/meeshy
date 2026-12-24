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

/** Les paliers de taille servis (aucune taille exacte ne sort du coffre). */
export function kernelSizeBucket(bytes: number): number {
  const KIB = 1024;
  if (bytes <= 0) return 0;
  let bucket = 64 * KIB;
  while (bucket < bytes) bucket *= 2;
  return bucket;
}

/** `replacedBytes` : le palier de la ligne que celle-ci remplace ; un coffre plein la laisse passer à taille égale. */
export async function kernelQuotaAllows(
  prisma: KernelPrisma,
  vault: { readonly vaultId: string; readonly epoch: number },
  addedBytes: number,
  replacedBytes?: number,
): Promise<boolean> {
  const buckets = await prisma.kernelItem.groupBy({
    by: ['cipherSize'],
    where: { vaultId: vault.vaultId, epoch: vault.epoch },
    _count: { _all: true },
  });
  const items = buckets.reduce((total, bucket) => total + bucket._count._all, 0);
  const bytes = buckets.reduce((total, bucket) => total + bucket.cipherSize * bucket._count._all, 0);
  const added = replacedBytes === undefined ? { items: 1, bytes: addedBytes } : { items: 0, bytes: addedBytes - replacedBytes };
  return items + added.items <= KERNEL_VAULT_QUOTA.items && bytes + added.bytes <= KERNEL_VAULT_QUOTA.bytes;
}
