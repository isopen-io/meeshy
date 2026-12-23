import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { quotedIdOf } from '../services/messaging/bornMaskedLines';
import { withoutQuotesBelowFloor } from '../services/messaging/quoteHistoryFloor';
import { messageIn } from './drainQuotedDeaths';
import { withoutQuote } from './quotedEphemeralAudience';

const withoutQuoteIn = (entry: QueuedMessagePayload): QueuedMessagePayload => {
  const message = withoutQuote(messageIn(entry));
  return { ...entry, payload: entry.eventType === 'link-message' ? { ...(entry.payload as object), message } : message } as QueuedMessagePayload;
};

/**
 * #26215 — la citation d'une entrée rejouée, contre le plancher relu à l'instant du rejeu : il a pu monter depuis
 * l'enfilement. L'entrée part, sans sa citation. `floors` à `null` : la participation n'a pas pu être lue, aucune ne part.
 */
export async function withoutQueuedQuotesBelowFloor(
  prisma: Pick<PrismaClient, 'message'>,
  entries: readonly QueuedMessagePayload[],
  floors: ReadonlyMap<string, Date> | null,
): Promise<QueuedMessagePayload[]> {
  if (floors === null) return entries.map((entry) => (quotedIdOf(messageIn(entry)).length > 0 ? withoutQuoteIn(entry) : entry));
  if (floors.size === 0) return [...entries];
  const cited = entries.map((entry) => ({ conversationId: entry.conversationId, ...pickQuote(messageIn(entry)) }));
  const served = await withoutQuotesBelowFloor(prisma, cited, ({ conversationId }) => floors.get(conversationId) ?? null);
  return entries.map((entry, index) => (served[index] === cited[index] ? entry : withoutQuoteIn(entry)));
}

const pickQuote = ({ replyToId, replyTo }: Readonly<Record<string, unknown>>) => ({ replyToId, replyTo });
