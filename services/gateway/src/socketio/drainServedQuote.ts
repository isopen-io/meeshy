import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { quotedIdOf } from '../services/messaging/bornMaskedLines';
import { quotedMessageIsProtected, type QuotedMessageRow } from '../services/messaging/servedQuotedMessage';
import { enhancedLogger } from '../utils/logger-enhanced';
import { messageIn } from './drainQuotedDeaths';
import { withoutQuote } from './quotedEphemeralAudience';

const logger = enhancedLogger.child({ module: 'DrainServedQuote' });

const QUOTED_NOW_SELECT = { id: true, createdAt: true, deletedAt: true, lifetimeEndsAt: true, isViewOnce: true, isBlurred: true, effectFlags: true } as const;

type QuotedNow = {
  readonly id: string;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
  readonly lifetimeEndsAt: Date | null;
  readonly isViewOnce: boolean | null;
  readonly isBlurred: boolean | null;
  readonly effectFlags: number | null;
};

type Charge = Readonly<Record<string, unknown>>;

const withMessage = (entry: QueuedMessagePayload, message: Charge): QueuedMessagePayload =>
  ({ ...entry, payload: entry.eventType === 'link-message' ? { ...(entry.payload as object), message } : message }) as QueuedMessagePayload;

const quotedNow = async (prisma: Pick<PrismaClient, 'message'>, ids: readonly string[]): Promise<ReadonlyMap<string, QuotedNow>> => {
  const readable = [...new Set(ids)].filter(isValidObjectId);
  if (readable.length === 0) return new Map();
  try {
    const rows = await prisma.message.findMany({ where: { id: { in: readable } }, select: QUOTED_NOW_SELECT });
    return new Map(rows.map((row) => [row.id, row]));
  } catch (error) {
    logger.warn('quoted messages unreadable — replayed replies leave without their quote', { error });
    return new Map();
  }
};

/**
 * Le cité a-t-il été supprimé ou protégé DEPUIS l'enfilement ? Une citation déjà servie comme telle n'a rien à perdre.
 * Au bout de sa durée de vie, elle ne se montre plus sous aucune forme (#26334), « supprimé » compris.
 * `isEncrypted` n'est pas lu : il est posé à l'envoi, et une ligne chiffrée au repos le porte sans être protégée.
 */
const closedSince = (now: QuotedNow, quote: QuotedMessageRow): boolean =>
  (now.deletedAt != null && !quote.deletedAt)
  || !isWithinMessageLifetime(now, new Date())
  || (quotedMessageIsProtected({ lifetimeEndsAt: null, isViewOnce: now.isViewOnce, isBlurred: now.isBlurred, effectFlags: now.effectFlags }) && !quotedMessageIsProtected(quote));

/**
 * CE QU'UNE ENTRÉE REJOUÉE CITE ENCORE. Une charge attend jusqu'à 48 h ; l'entrée part toujours, sa citation est rejugée :
 *
 * - avant le plancher d'historique du lecteur (#26215) : ni citation, ni identifiant. `floors` à `null` : la participation
 *   n'a pas pu être lue, aucune citation ne part ;
 * - cité supprimé ou protégé depuis (#26210) : sans `replyTo` ; `replyToId` reste, le client relit la ligne. Cité
 *   introuvable ou illisible : pareil.
 *
 * Une lecture pour tout le rejeu, aucune quand rien n'est cité.
 */
export async function withServableQueuedQuotes(
  prisma: Pick<PrismaClient, 'message'>,
  entries: readonly QueuedMessagePayload[],
  floors: ReadonlyMap<string, Date> | null,
): Promise<QueuedMessagePayload[]> {
  const cited = entries.map((entry) => {
    const message = messageIn(entry);
    const quote = message['replyTo'] !== null && typeof message['replyTo'] === 'object' ? (message['replyTo'] as QuotedMessageRow) : null;
    return { entry, message, quote, id: quotedIdOf(message)[0] ?? null, floor: floors?.get(entry.conversationId) ?? null };
  });
  const rows = floors === null ? new Map<string, QuotedNow>() : await quotedNow(prisma, cited.flatMap(({ id, quote, floor }) => (id && (quote || floor) ? [id] : [])));

  return cited.map(({ entry, message, quote, id, floor }) => {
    if (id === null && quote === null) return entry;
    const now = id === null ? undefined : rows.get(id);
    if (floors === null || (floor && (!now || now.createdAt < floor))) return withMessage(entry, withoutQuote(message));
    return quote && (!now || closedSince(now, quote)) ? withMessage(entry, { ...message, replyTo: undefined }) : entry;
  });
}
