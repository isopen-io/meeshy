/** Les écritures conditionnelles de My Kernel sur MongoDB (#22267, #22272, #26093). */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

type KernelModels = 'kernelVault' | 'kernelCategoryKey' | 'kernelItem' | 'kernelAttemptLedger' | 'kernelDestroyToken' | 'kernelSession';
export type KernelTx = Pick<PrismaClient, KernelModels>;
export type KernelPrisma = Pick<PrismaClient, KernelModels | '$transaction'>;
type Write = (tx: KernelTx) => Promise<{ count: number }>;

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

/** P2034 : MongoDB a annulé la transaction sur un conflit d'écriture — une autre requête a gagné. */
export function isWriteConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2034';
}

/**
 * L'écriture conditionnelle ATOMIQUE du coffre (#22272, revue adversariale).
 * Hors transaction, `updateMany` de Prisma 6 sur MongoDB lit les `_id` qui
 * satisfont le filtre, puis écrit sur `{ _id: { $in } }` sans le refiltrer
 * (décision #9745) : N réservations d'essai simultanées réussissaient toutes,
 * et seul le dernier essai était compté. Dans une transaction, la seconde
 * écriture d'un même document est annulée par un conflit d'écriture : elle
 * compte alors 0, comme si elle avait trouvé la place prise.
 */
export async function conditionalWrite(prisma: KernelPrisma, write: Write): Promise<number> {
  try {
    return (await prisma.$transaction((tx) => write(tx))).count;
  } catch (error) {
    if (isWriteConflict(error)) return 0;
    throw error;
  }
}

/**
 * Prend le coffre pour le reste de la transaction : ce qu'elle lit et écrit
 * ensuite ne se croise ni avec un autre ajout, ni avec le réglage, ni avec une
 * destruction. C'est une ÉCRITURE d'une valeur neuve : reposer la même n'entrerait
 * en conflit avec personne. Compte nul : le coffre n'est plus actif à cette
 * époque, ou exige le code quand `withoutCode`.
 */
export async function claimVault(tx: KernelTx, { vaultId, epoch }: { readonly vaultId: string; readonly epoch: number }, { withoutCode = false } = {}): Promise<{ count: number }> {
  const where = { id: vaultId, state: 'ACTIVE', epoch, ...(withoutCode ? { AND: [unset('depositRequiresCodeAt')] } : {}) };
  const vault = await tx.kernelVault.findFirst({ where, select: { updatedAt: true } });
  if (!vault) return { count: 0 };
  return tx.kernelVault.updateMany({ where, data: { updatedAt: new Date(Math.max(Date.now(), vault.updatedAt.getTime() + 1)) } });
}

const CONFLICT_TRIES = 6;

/**
 * La même, quand 0 doit vouloir dire « la condition est fausse » et rien
 * d'autre : un conflit se rejoue au lieu de passer pour un refus ou pour un
 * travail fait. L'attente est tirée au hasard, de plus en plus longue : les perdants
 * d'un même coffre se rejoueraient sinon ensemble, sans fin. Au-delà, l'erreur remonte.
 */
export async function settledWrite(prisma: KernelPrisma, write: Write, attempt = 1): Promise<number> {
  try {
    return (await prisma.$transaction((tx) => write(tx))).count;
  } catch (error) {
    if (!isWriteConflict(error) || attempt >= CONFLICT_TRIES) throw error;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 25 * 2 ** attempt));
    return settledWrite(prisma, write, attempt + 1);
  }
}
