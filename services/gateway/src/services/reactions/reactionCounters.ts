import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';

const log = enhancedLogger.child({ module: 'reactionCounters' });

/**
 * Les compteurs de réactions d'un contenu : `reactionSummary`, `reactionCount`,
 * et `likeCount` pour un post ou un commentaire.
 *
 * Ils se DÉPLACENT par une seule écriture atomique, ils ne se recomptent pas :
 * le coût d'une réaction ne dépend pas de leur nombre, et aucune écriture
 * concurrente du contenu (une vue, une autre réaction) ne la fait échouer.
 *
 * L'ordre fait l'exactitude : une pose compte AVANT d'écrire sa ligne, un
 * retrait décompte APRÈS avoir effacé la sienne. Le compteur n'est donc jamais
 * sous le nombre de lignes, et la borne à zéro ne mange rien, même quand un
 * retrait rattrape la pose du même emoji.
 *
 * Un compteur en échec ne défait jamais une réaction écrite : il se journalise,
 * et `2026-12-25-reaction-counters-repair.mongodb.js` le répare.
 */
export type ReactedContent = {
  readonly collection: 'Post' | 'PostComment' | 'Message';
  readonly id: string;
  readonly emoji: string;
};

type CounterClient = Pick<PrismaClient, '$runCommandRaw'>;
type Shift = { readonly by: number; readonly stampedAt: Date | null };

/** Prisma ne relit pas un document dont une clé commence par `$`. */
const isCountableName = (emoji: string): boolean => !emoji.startsWith('$') && !emoji.includes('\0');

/** La ligne existe déjà : le même geste, écrit ailleurs au même instant, l'a comptée. */
export const isAlreadyWritten = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';

const summaryShiftedBy = (emoji: string, by: number): Prisma.InputJsonObject => {
  const field = { $literal: emoji };
  const input = { $ifNull: ['$reactionSummary', {}] };
  return {
    $let: {
      vars: { count: { $add: [{ $ifNull: [{ $getField: { field, input } }, 0] }, by] } },
      in: { $setField: { field, input, value: { $cond: [{ $gt: ['$$count', 0] }, '$$count', '$$REMOVE'] } } },
    },
  };
};

/**
 * `reactionCount` et `likeCount` disent le même total. Une ligne ancienne où ils
 * diffèrent repart du plus grand : `$max` ignore un champ nul ou absent.
 */
const totalShiftedBy = (by: number): Prisma.InputJsonObject => ({
  $max: [0, { $add: [{ $max: ['$reactionCount', '$likeCount', 0] }, by] }],
});

/** `findAndModify` et non `update`, qui rendrait son refus dans `writeErrors` sans lever. */
const shiftCommand = ({ collection, id, emoji }: ReactedContent, { by, stampedAt }: Shift): Prisma.InputJsonObject => ({
  findAndModify: collection,
  query: { _id: { $oid: id } },
  fields: { _id: 1 },
  update: [{
    $set: {
      reactionSummary: summaryShiftedBy(emoji, by),
      reactionCount: totalShiftedBy(by),
      ...(collection === 'Message' ? {} : { likeCount: totalShiftedBy(by) }),
      ...(stampedAt ? { updatedAt: { $max: ['$updatedAt', { $date: stampedAt.toISOString() }] } } : {}),
    },
  }],
});

async function shiftCounters(prisma: CounterClient, content: ReactedContent, shift: Shift): Promise<boolean> {
  try {
    await prisma.$runCommandRaw(shiftCommand(content, shift));
    return true;
  } catch (error) {
    log.error('reaction counters not moved', error, { collection: content.collection, contentId: content.id, by: shift.by });
    return false;
  }
}

/**
 * Écrit une réaction et la compte. Si `write` échoue (ligne déjà là, base
 * indisponible), le compte est rendu et l'erreur remonte telle quelle.
 *
 * `updatedAt` n'avance qu'une fois la ligne écrite : une lecture par date qui
 * voit le contenu bouger y trouve la réaction (`routes/sync`).
 */
export async function writeCountedReaction<T>(prisma: CounterClient, content: ReactedContent, write: () => Promise<T>): Promise<T> {
  if (!isCountableName(content.emoji)) throw new Error('Invalid emoji format');
  const counted = await shiftCounters(prisma, content, { by: 1, stampedAt: null });
  const written = await write().catch(async (error: unknown) => {
    if (counted) await shiftCounters(prisma, content, { by: -1, stampedAt: null });
    throw error;
  });
  await shiftCounters(prisma, content, { by: counted ? 0 : 1, stampedAt: new Date() });
  return written;
}

/** Efface des réactions d'UN emoji et retire du compte celles qui sont réellement parties. */
export async function eraseCountedReactions(
  prisma: CounterClient,
  content: ReactedContent,
  erase: () => Promise<{ readonly count: number }>,
): Promise<number> {
  const { count } = await erase();
  if (count > 0) await shiftCounters(prisma, content, { by: -count, stampedAt: new Date() });
  return count;
}
