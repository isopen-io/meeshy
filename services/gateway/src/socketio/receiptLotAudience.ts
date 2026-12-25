/**
 * À QUI SERT L'ACCUSÉ DE CHAQUE MESSAGE D'UN LOT (#26475).
 *
 * L'accusé d'un message ne change qu'un écran : les coches de son AUTEUR. La fiche « Infos du message », elle, se relit
 * à n'importe quel accusé de la conversation. Un lot de 200 l'envoyait pourtant 200 fois à chaque connecté du groupe.
 * Le dernier du lot garde l'éventail entier : c'est l'affaire de l'appelant.
 *
 * Une lecture tombée ne prouve rien : `null`, et chaque accusé part à tout l'éventail.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { readByIds } from '../utils/read-by-ids.js';

const logger = enhancedLogger.child({ module: 'ReceiptLotAudience' });

/** En deçà, la lecture coûte plus que les copies évitées. */
const COPIES_WORTH_NARROWING = 100;
/** Dans un tête-à-tête, l'auteur EST l'éventail. */
const SMALLEST_GROUP = 3;

type Target = { readonly id: string; readonly userId?: string | null };

/** La room personnelle de l'auteur de ce message : aucune quand il n'est plus membre. */
export type AuthorRooms = (messageId: string) => readonly string[];

export async function authorsOfLot(input: {
  readonly prisma: Pick<PrismaClient, 'message'>;
  readonly conversationId: string;
  readonly participants: readonly Target[];
  readonly messageIds: readonly string[];
}): Promise<AuthorRooms | null> {
  const { prisma, conversationId, participants, messageIds } = input;
  if (participants.length < SMALLEST_GROUP || (messageIds.length - 1) * participants.length < COPIES_WORTH_NARROWING) return null;
  try {
    const messages = await readByIds(messageIds, (ids) => prisma.message.findMany({ where: { id: { in: ids } }, select: { id: true, senderId: true } }));
    const roomOf = new Map(participants.map((one) => [one.id, ROOMS.user(one.userId ?? one.id)]));
    const authorOf = new Map(messages.map((message) => [message.id, roomOf.get(message.senderId)]));
    return (messageId) => {
      const author = authorOf.get(messageId);
      return author === undefined ? [] : [author];
    };
  } catch (error) {
    logger.warn('lot receipts not narrowed — each goes to the whole audience', { conversationId, error });
    return null;
  }
}
