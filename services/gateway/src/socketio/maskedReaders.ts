/**
 * QUI A MASQUÉ CE MESSAGE (#26042) — la règle unique : l'audience d'un message exclut quiconque l'a en
 * `UserMessageDeletion`, pour toute sortie (contenu, identifiants, file hors ligne).
 *
 * Deux façons d'y figurer : « supprimer pour moi », et la ligne qui NAÎT masquée (`BORN_MASKED_AT`), la phrase d'un
 * Bring dont l'expéditeur est tenu dans le silence. Pour la seconde, la moindre sortie dirait à la personne qui a
 * bloqué ce que son blocage devait taire.
 *
 * Lue ICI seulement, par les trois étages dont dépendent tous les émetteurs : `messageReadership` (ce qui porte du
 * contenu), `loadLiveAudience` (ce qui porte des ids) et `enqueueForOfflineParticipants` (la file).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'MaskedReaders' });

/**
 * Les masques des messages d'un lot, une seule lecture : `messageId → User.id`. Une lecture tombée n'écarte personne et
 * se journalise : elle ne sert qu'à des charges d'identifiants (accusés).
 */
export async function maskedReadersByMessage(
  prisma: Pick<PrismaClient, 'userMessageDeletion'>,
  messageIds: readonly string[],
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  if (messageIds.length === 0) return new Map();
  try {
    const rows = await prisma.userMessageDeletion.findMany({ where: { messageId: { in: [...messageIds] } }, select: { userId: true, messageId: true } });
    return new Map(messageIds.map((id) => [id, new Set(rows.filter((row) => row.messageId === id).map((row) => row.userId))]));
  } catch (error) {
    logger.warn('masked readers unreadable — receipts go to the whole audience', { error });
    return new Map();
  }
}

/** À répandre dans le `select` d'une lecture de `Message` qui existe déjà. */
export const MASKED_READERS_SELECT = { userDeletions: { select: { userId: true } } } as const;

/**
 * L'instant d'un masque posé à la naissance de la ligne : l'époque, donc jamais « masquée depuis » pour un delta
 * (`/sync` n'en sert pas l'identifiant), et ce qui la distingue d'un « supprimer pour moi ».
 */
export const BORN_MASKED_AT = new Date(0);

export const isBornMaskedAt = (at: Date): boolean => at.getTime() === BORN_MASKED_AT.getTime();

/**
 * À répandre dans le `select` ou l'`include` d'un message : la ligne est-elle NÉE masquée à quelqu'un ? Une telle ligne
 * n'avance aucune donnée PARTAGÉE (rang, compteurs), et ne se filtre jamais par la relation (un `$lookup` par document).
 */
export const BORN_MASKED_SELECT = { userDeletions: { where: { deletedAt: BORN_MASKED_AT }, select: { userId: true } } } as const;

/** Lue sous `BORN_MASKED_SELECT`. */
export const isBornMasked = (row: unknown): boolean => maskedReadersOf(row).size > 0;

const NOBODY: ReadonlySet<string> = new Set();

const WRITTEN_HIDDEN_FROM = Symbol('writtenHiddenFrom');

/**
 * La ligne qu'on vient d'écrire, masquée à `userId` (#26050) : ses diffuseurs le lisent par {@link maskedReadersOf}. Sous
 * un symbole, qui suit les copies en mémoire et n'entre dans aucun JSON : la réponse faite à l'auteur n'en dit rien.
 */
export const writtenHiddenFrom = <T extends object>(row: T, userId: string | undefined): T =>
  userId === undefined ? row : { ...row, [WRITTEN_HIDDEN_FROM]: userId };

/** Les `User.id` qu'une ligne DÉJÀ lue déclare ; une ligne lue sans la relation n'en déclare aucun. */
export function maskedReadersOf(row: unknown): ReadonlySet<string> {
  const written = (row as { readonly [WRITTEN_HIDDEN_FROM]?: string } | null | undefined)?.[WRITTEN_HIDDEN_FROM];
  if (written !== undefined) return new Set([written]);
  const deletions = (row as { readonly userDeletions?: unknown } | null | undefined)?.userDeletions;
  if (!Array.isArray(deletions) || deletions.length === 0) return NOBODY;
  return new Set(deletions.flatMap(({ userId }: { readonly userId?: unknown }) => (typeof userId === 'string' ? [userId] : [])));
}

/** LÈVE quand la lecture tombe : chaque étage décide ce que vaut un masque inconnu. Une lecture, par l'index du message. */
export async function loadMaskedReaders(prisma: Pick<PrismaClient, 'userMessageDeletion'>, messageId: string): Promise<ReadonlySet<string>> {
  return maskedReadersOf({ userDeletions: await prisma.userMessageDeletion.findMany({ where: { messageId }, select: { userId: true } }) });
}

export type BornMask = 'masked' | 'clear' | 'unreadable';

/** La même question quand aucune lecture du message n'est à étendre. Une panne est une TROISIÈME réponse, jamais un « oui ». */
export async function bornMaskOf(prisma: Pick<PrismaClient, 'userMessageDeletion'>, messageId: string): Promise<BornMask> {
  try {
    const masks = await prisma.userMessageDeletion.findMany({ where: { messageId, deletedAt: BORN_MASKED_AT }, select: { userId: true }, take: 1 });
    return masks.length > 0 ? 'masked' : 'clear';
  } catch (error) {
    logger.warn('born mask unreadable', { messageId, error });
    return 'unreadable';
  }
}

/** Pour qui DIFFUSE : illisible ⇒ oui, on tait plutôt que de dire. Pour qui RECALCULE, {@link bornMaskOf}. */
export const wasBornMasked = async (prisma: Pick<PrismaClient, 'userMessageDeletion'>, messageId: string): Promise<boolean> =>
  (await bornMaskOf(prisma, messageId)) !== 'clear';
