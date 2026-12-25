/**
 * À QUI SERT L'ACCUSÉ DE CHAQUE MESSAGE D'UN LOT (#26475).
 *
 * L'accusé d'un message ne change que deux écrans : les coches de son AUTEUR, et le fil de qui le tient
 * OUVERT (la fiche « Infos du message »). Un lot de 200 l'envoyait pourtant 200 fois à chaque connecté du
 * groupe. Le dernier du lot garde l'éventail entier : c'est l'affaire de l'appelant.
 *
 * Une lecture tombée ne prouve rien : `null`, et chaque accusé part à tout l'éventail.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { readByIds } from '../utils/read-by-ids.js';
import { clusterViewersOf, type ViewingDeviceIO } from './viewingDeviceRegistry.js';

const logger = enhancedLogger.child({ module: 'ReceiptLotAudience' });

/** En deçà, les deux lectures coûtent plus que les copies évitées. */
const COPIES_WORTH_NARROWING = 100;

type Target = { readonly id: string; readonly userId?: string | null };

/** Les rooms personnelles que l'accusé de ce message concerne, parmi les membres. */
export type ConcernedRooms = (messageId: string) => readonly string[];

const canReadRooms = (io: object): io is ViewingDeviceIO => typeof (io as Partial<ViewingDeviceIO>).in === 'function';

export async function concernedByEachReceipt(input: {
  readonly io: object;
  readonly prisma: Pick<PrismaClient, 'message'>;
  readonly conversationId: string;
  readonly participants: readonly Target[];
  readonly messageIds: readonly string[];
}): Promise<ConcernedRooms | null> {
  const { io, prisma, conversationId, participants, messageIds } = input;
  if ((messageIds.length - 1) * participants.length < COPIES_WORTH_NARROWING || !canReadRooms(io)) return null;
  const unproven = (error: unknown): null => {
    logger.warn('lot receipts not narrowed — each goes to the whole audience', { conversationId, error });
    return null;
  };
  try {
    const [messages, viewers] = await Promise.all([
      readByIds(messageIds, (ids) => prisma.message.findMany({ where: { id: { in: ids } }, select: { id: true, senderId: true } })),
      clusterViewersOf({ io, conversationId, onError: unproven, onDeadline: () => unproven('viewers unread in time') }),
    ]);
    if (viewers.kind === 'unproven') return null;

    const roomOf = new Map(participants.map((one) => [one.id, ROOMS.user(one.userId ?? one.id)]));
    const members = new Set(roomOf.values());
    const watching = [...viewers.userIds].map((key) => ROOMS.user(key)).filter((room) => members.has(room));
    const authorOf = new Map(messages.map((message) => [message.id, roomOf.get(message.senderId)]));
    return (messageId) => {
      const author = authorOf.get(messageId);
      return author === undefined || watching.includes(author) ? watching : [author, ...watching];
    };
  } catch (error) {
    return unproven(error);
  }
}
