/**
 * Le quota d'un coffre (#21490). Les octets comptés sont les PALIERS des lignes
 * de l'époque, validées ou non : rien à débiter ni à rendre, une ligne effacée
 * cesse de compter. Un compte de lignes par palier, plutôt qu'une somme : elle
 * dépasserait un entier de 32 bits.
 *
 * Il se lit dans la transaction qui tient le coffre et crée la ligne
 * (`placeItem`) : deux ajouts simultanés ne passent pas ensemble au dernier élément.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import { unset, type KernelTx } from './kernel-writes';

export const KERNEL_VAULT_QUOTA = { items: 10_000, bytes: 20 * 1024 ** 3 } as const;

/** Les paliers de taille servis (aucune taille exacte ne sort du coffre). */
export function kernelSizeBucket(bytes: number): number {
  const KIB = 1024;
  if (bytes <= 0) return 0;
  let bucket = 64 * KIB;
  while (bucket < bytes) bucket *= 2;
  return bucket;
}

/** Tout sauf les dépôts en cours : aucune liste ne les montre, l'utilisateur ne pourrait pas les retirer pour faire de la place. */
export const WITHOUT_PENDING_DEPOSITS = { OR: [{ state: { in: ['COMMITTED', 'DEPOSITED'] } }, unset('depositKeyId')] };

/** `counted` : les lignes que cet ajout voit ; par défaut, toutes. */
export async function kernelQuotaAllows(
  tx: Pick<KernelTx, 'kernelItem'>,
  vault: { readonly vaultId: string; readonly epoch: number },
  addedBytes: number,
  counted: Prisma.KernelItemWhereInput = {},
): Promise<boolean> {
  const buckets = await tx.kernelItem.groupBy({
    by: ['cipherSize'],
    where: { vaultId: vault.vaultId, epoch: vault.epoch, ...counted },
    _count: { _all: true },
  });
  const items = buckets.reduce((total, bucket) => total + bucket._count._all, 0);
  const bytes = buckets.reduce((total, bucket) => total + bucket.cipherSize * bucket._count._all, 0);
  return items < KERNEL_VAULT_QUOTA.items && bytes + addedBytes <= KERNEL_VAULT_QUOTA.bytes;
}
