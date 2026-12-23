/**
 * Effacer UNE époque d'un coffre (#26091, audit R1).
 *
 * Un coffre détruit se recrée sur la même ligne, à l'époque suivante. Deux
 * effacements peuvent se croiser (double appui, app et courriel, reprise après
 * un redémarrage) et le second finir après une recréation : tout ce qui
 * s'efface ici se borne donc à l'époque lue au départ, jamais au seul coffre.
 *
 * Éléments, clés et sessions portent leur époque. Le compteur d'essais n'en a
 * pas : il se borne à l'instant de l'effacement, avant lequel rien du coffre
 * suivant n'existe. Un lien de courriel porte la sienne DANS le jeton.
 */
import { randomBytes } from 'node:crypto';
import type { KernelPrisma } from './KernelVaultService';

/**
 * « Ce champ optionnel n'a pas de valeur », tel que MongoDB le stocke (#22267).
 * Prisma n'écrit PAS un champ optionnel que `create` ne nomme pas, et
 * `{ champ: null }` ne trouve que les `null` explicites : un coffre neuf
 * (`opaqueRecord` absent) n'était donc jamais trouvé par l'écriture
 * conditionnelle de `finishSetup`, ni un jeton de destruction neuf (`usedAt`).
 */
export function unset<F extends string>(field: F): { OR: Array<Record<F, null | { isSet: false }>> } {
  return { OR: [{ [field]: null } as Record<F, null>, { [field]: { isSet: false } } as Record<F, { isSet: false }>] };
}

export type KernelErasure = { readonly vaultId: string; readonly epoch: number; readonly erasedAt: Date };

/** Le lien « Tout supprimer maintenant » vit 7 jours. */
export const KERNEL_DESTROY_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** `époque.aléa` : couverte par l'empreinte stockée, l'époque ne se falsifie pas. */
export function newDestroyToken(epoch: number): string {
  return `${epoch}.${randomBytes(32).toString('base64url')}`;
}

/** Un jeton émis avant ce format ne dit pas son époque : `null`, il reste accepté jusqu'à son expiration. */
export function destroyTokenEpoch(token: string): number | null {
  const [, epoch] = /^(\d{1,9})\./.exec(token) ?? [];
  return epoch === undefined ? null : Number(epoch);
}

/** Les clés, les sessions et les liens de l'époque effacée. */
export async function eraseKernelAccess(prisma: KernelPrisma, { vaultId, epoch, erasedAt }: KernelErasure): Promise<void> {
  const upToEpoch = { vaultId, epoch: { lte: epoch } };
  await prisma.kernelCategoryKey.deleteMany({ where: upToEpoch });
  await prisma.kernelSession.deleteMany({ where: upToEpoch });
  await prisma.kernelDestroyToken.deleteMany({ where: { vaultId, expiresAt: { lte: new Date(erasedAt.getTime() + KERNEL_DESTROY_TOKEN_TTL_MS) } } });
}

/** Les éléments de l'époque effacée, fichiers d'abord. */
export async function eraseKernelItems(
  prisma: KernelPrisma,
  { vaultId, epoch }: KernelErasure,
  removeFiles: (item: { storageKey: string; partCount: number }) => Promise<void>
): Promise<void> {
  for (;;) {
    const batch = await prisma.kernelItem.findMany({ where: { vaultId, epoch: { lte: epoch } }, take: 200, select: { id: true, storageKey: true, partCount: true } });
    if (batch.length === 0) return;
    for (const item of batch) await removeFiles(item);
    await prisma.kernelItem.deleteMany({ where: { id: { in: batch.map(({ id }) => id) } } });
  }
}
