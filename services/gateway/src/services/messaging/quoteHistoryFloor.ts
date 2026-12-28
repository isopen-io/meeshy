/**
 * LA CITATION D'AVANT LE PLANCHER (#26215), côté lecture : un lecteur NOMMÉ, dont l'appelant tient déjà le plancher.
 * Le message cité est écrit avant lui, ou sa date ne se lit pas : la réponse sort sans sa citation, ni son identifiant.
 * La jumelle par AUDIENCE est `loadSealedQuoteAudience` ; toutes deux tiennent leur plancher de `services/historyFloor`.
 *
 * Aucune lecture sans plancher, ni quand la page porte déjà la date du cité.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { quotedIdOf, rowWithoutQuote } from './bornMaskedLines';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'QuoteHistoryFloor' });

const dateOf = (value: unknown): Date | null => {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const carriedDateOf = (row: unknown): Date | null => dateOf((row as { readonly replyTo?: { readonly createdAt?: unknown } | null }).replyTo?.createdAt);

async function quotedDates(prisma: Pick<PrismaClient, 'message'>, ids: readonly string[]): Promise<ReadonlyMap<string, Date>> {
  const readable = [...new Set(ids)].filter(isValidObjectId);
  if (readable.length === 0) return new Map();
  try {
    const rows = await prisma.message.findMany({ where: { id: { in: readable } }, select: { id: true, createdAt: true } });
    return new Map(rows.map(({ id, createdAt }) => [id, createdAt]));
  } catch (error) {
    logger.warn('quoted dates unreadable — those quotes are withheld', { error });
    return new Map();
  }
}

/** Les mêmes lignes, sans citation là où le cité est avant le plancher rendu par `floorOf` pour la ligne (`null` : aucun). */
export async function withoutQuotesBelowFloor<T>(
  prisma: Pick<PrismaClient, 'message'>,
  rows: readonly T[],
  floorOf: (row: T) => Date | null,
): Promise<T[]> {
  const bounded = rows.filter((row) => floorOf(row) !== null && quotedIdOf(row).length > 0);
  if (bounded.length === 0) return [...rows];
  const dates = await quotedDates(prisma, bounded.flatMap((row) => (carriedDateOf(row) === null ? quotedIdOf(row) : [])));
  const hidden = new Set(bounded.filter((row) => {
    const quotedAt = carriedDateOf(row) ?? quotedIdOf(row).map((id) => dates.get(id))[0];
    return !quotedAt || quotedAt < (floorOf(row) as Date);
  }));
  return rows.map((row) => (hidden.has(row) ? rowWithoutQuote(row) : row));
}

/** Un message rendu à son auteur (la réponse HTTP d'un envoi). Plancher illisible : la citation ne sort pas. */
export async function withoutQuoteBelowReaderFloor<T extends object>(
  prisma: Pick<PrismaClient, 'message'>,
  message: T,
  readFloor: () => Promise<Date | null>,
): Promise<T> {
  if (quotedIdOf(message).length === 0) return message;
  try {
    const floor = await readFloor();
    const [served] = await withoutQuotesBelowFloor(prisma, [message], () => floor);
    return served ?? rowWithoutQuote(message);
  } catch (error) {
    logger.warn('reader history floor unreadable — the reply is served without its quote', { error });
    return rowWithoutQuote(message);
  }
}
