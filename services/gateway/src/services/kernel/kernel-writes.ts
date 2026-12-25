/** Les écritures conditionnelles de My Kernel sur MongoDB (#22267, #22272, #26093). */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

type KernelModels = 'kernelVault' | 'kernelCategoryKey' | 'kernelItem' | 'kernelAttemptLedger' | 'kernelDestroyToken' | 'kernelSession' | 'kernelErasureNotice' | 'kernelRefusedFile';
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

const CONFLICT_TRIES = 6;

/**
 * Deux transactions qui font naître ensemble une collection absente : MongoDB en annule une, et Prisma le dit P2028.
 * Annulée par le serveur, elle n'a rien écrit : elle se rejoue. Une transaction trop longue porte le même code, sans ces mots.
 */
function wasAborted(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2028'
    && error instanceof Error && error.message.includes('has been aborted');
}

/**
 * La même, quand 0 doit vouloir dire « la condition est fausse » et rien
 * d'autre : un conflit se rejoue au lieu de passer pour un refus ou pour un
 * travail fait. Au-delà, l'erreur remonte.
 */
export async function settledWrite(prisma: KernelPrisma, write: Write, attempt = 1): Promise<number> {
  try {
    return (await prisma.$transaction((tx) => write(tx))).count;
  } catch (error) {
    if (!(isWriteConflict(error) || wasAborted(error)) || attempt >= CONFLICT_TRIES) throw error;
    await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
    return settledWrite(prisma, write, attempt + 1);
  }
}
