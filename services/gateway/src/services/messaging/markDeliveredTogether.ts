import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { deliveredCursorBehind } from './cursorFreshness';
import { DELIVERY_FLOOR_SELECT, deliveryFloorOf } from './deliveryFloor';

type DeliveryPrisma = Pick<PrismaClient, 'message' | 'conversationReadCursor' | '$runCommandRaw'>;
type DeliveredMessage = { readonly id: string; readonly conversationId: string; readonly createdAt: Date };

const RECIPIENTS_PER_WRITE = 500;

/**
 * Ceux à qui CE message suffit : leur remise s'arrête au message précédent, rien d'autre n'est à graver. Un lecteur en
 * retard, sans curseur ou déjà plus loin n'en est pas : sa fenêtre à lui se lit seule.
 */
async function upToDate(
  prisma: DeliveryPrisma,
  message: DeliveredMessage,
  previousAt: Date | null,
  participantIds: readonly string[]
): Promise<readonly string[]> {
  const cursors = await prisma.conversationReadCursor.findMany({
    where: { conversationId: message.conversationId, participantId: { in: [...participantIds] } },
    select: { participantId: true, ...DELIVERY_FLOOR_SELECT },
  });
  return cursors
    .filter((cursor) => {
      const floor = deliveryFloorOf(cursor);
      return floor !== null && floor < message.createdAt && (previousAt === null || floor >= previousAt);
    })
    .map((cursor) => cursor.participantId);
}

const oid = (id: string) => ({ $oid: id });
const DUPLICATE_KEY = 11000;

type WriteAnswer = { readonly writeErrors?: ReadonlyArray<{ readonly code: number }> };

/** MongoDB rend ses échecs d'écriture dans la réponse, sans lever. Une ligne déjà là n'en est pas un : elle se complète ensuite. */
async function write(prisma: DeliveryPrisma, command: Prisma.InputJsonObject): Promise<{ readonly duplicates: number }> {
  const { writeErrors = [] } = (await prisma.$runCommandRaw(command)) as WriteAnswer;
  const failed = writeErrors.find(({ code }) => code !== DUPLICATE_KEY);
  if (failed) throw new Error(`grouped delivery not written: ${JSON.stringify(failed).slice(0, 300)}`);
  return { duplicates: writeErrors.length };
}

/**
 * Trois commandes brutes, jugées ligne par ligne par la base : au même instant ces lecteurs accusent réception et lisent,
 * et une transaction de tout le lot tomberait au premier d'entre eux. Les lignes d'abord, les curseurs ensuite : une
 * écriture tombée entre les deux laisse des curseurs que l'accusé suivant rattrape.
 */
async function engrave(prisma: DeliveryPrisma, message: DeliveredMessage, participantIds: readonly string[], now: Date): Promise<void> {
  const messageId = oid(message.id);
  const conversationId = oid(message.conversationId);
  const at = { $date: now.toISOString() };
  const readers = participantIds.map(oid);
  const { duplicates } = await write(prisma, {
    insert: 'MessageStatusEntry',
    ordered: false,
    documents: readers.map((participantId) => ({
      messageId, conversationId, participantId, deliveredAt: at, receivedAt: at, readAt: null, viewedLanguages: [], createdAt: at, updatedAt: at })),
  });
  if (duplicates > 0) {
    await write(prisma, {
      update: 'MessageStatusEntry',
      updates: [{
        q: { messageId, participantId: { $in: readers }, deliveredAt: null },
        u: { $set: { deliveredAt: at, receivedAt: at, updatedAt: at } },
        multi: true,
      }],
    });
  }
  const createdAt = { $date: message.createdAt.toISOString() };
  await write(prisma, {
    update: 'ConversationReadCursor',
    updates: [{
      q: { conversationId, participantId: { $in: readers }, ...deliveredCursorBehind(message.id, message.createdAt) },
      u: { $set: { lastDeliveredMessageId: messageId, lastDeliveredAt: at, lastDeliveredMessageCreatedAt: createdAt, updatedAt: at }, $inc: { version: 1 } },
      multi: true,
    }],
  });
}

/**
 * La remise d'UN message à plusieurs lecteurs connectés, gravée ensemble (#26466) : six requêtes par lecteur, toutes à
 * la fois, pour écrire la même chose. Rend ceux dont la remise est gravée ; les autres restent à l'accusé unitaire
 * (`markMessagesAsReceived`), qui sait rattraper une fenêtre et lancer un décompte éphémère.
 */
export async function markDeliveredTogether(
  prisma: DeliveryPrisma,
  { conversationId, messageId, participantIds }: {
    readonly conversationId: string; readonly messageId: string; readonly participantIds: readonly string[] }
): Promise<ReadonlySet<string>> {
  if (participantIds.length < 2) return new Set();
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, conversationId: true, createdAt: true, deletedAt: true, senderId: true, ephemeralDuration: true },
  });
  if (!message || message.conversationId !== conversationId || message.deletedAt || message.ephemeralDuration) return new Set();
  const previous = await prisma.message.findFirst({
    where: { conversationId, deletedAt: null, createdAt: { lte: message.createdAt }, id: { not: messageId } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });

  const readers = participantIds.filter((participantId) => participantId !== message.senderId);
  const delivered = new Set<string>();
  for (let start = 0; start < readers.length; start += RECIPIENTS_PER_WRITE) {
    const ready = await upToDate(prisma, message, previous?.createdAt ?? null, readers.slice(start, start + RECIPIENTS_PER_WRITE));
    if (ready.length === 0) continue;
    await engrave(prisma, message, ready, new Date());
    ready.forEach((participantId) => delivered.add(participantId));
  }
  return delivered;
}
