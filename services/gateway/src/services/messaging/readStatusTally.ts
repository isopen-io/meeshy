/**
 * Compter les accusés d'un grand salon DANS la base (#26457).
 *
 * Lus ligne à ligne, ils coûtent messages × lecteurs : une page de 50 messages
 * lue par 1 000 membres rapportait 50 000 lignes pour en tirer quatre nombres.
 *
 * La loi reste celle de `summarizeMessage` : ce module ne sait compter que ce
 * qui tient dans la ligne figée. Un message d'avant la bascule d'exactitude,
 * qui se lit aussi au curseur, n'est pas de son ressort.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

export type EntryTally = {
  readonly received: number;
  readonly read: number;
  readonly lastReceivedAt: Date | null;
  readonly lastReadAt: Date | null;
};

export type TallyRequest = {
  readonly conversationId: string;
  readonly messageIds: readonly string[];
  /** Ceux dont la remise se compte, et la lecture aussi. */
  readonly readers: readonly string[];
  /** Ceux dont seule la remise se compte : leur lecture n'y alimente même pas la réception. */
  readonly silentReaders: readonly string[];
};

type RawDate = { readonly $date: string } | null;
type RawTally = { readonly _id: { readonly $oid: string }; readonly received: number; readonly read: number; readonly lastReceivedAt: RawDate; readonly lastReadAt: RawDate };

const oid = (id: string): Prisma.InputJsonObject => ({ $oid: id });
const dateOf = (raw: RawDate): Date | null => (raw ? new Date(raw.$date) : null);
const later = (a: Date | null, b: Date | null): Date | null => (!a || (b && b > a) ? b : a);
const present = (expression: Prisma.InputJsonValue): Prisma.InputJsonObject => ({ $cond: [{ $ne: [expression, null] }, 1, 0] });

function pipelineOf(request: TallyRequest, participantIds: readonly string[], readIsServed: boolean): Prisma.InputJsonObject[] {
  const readAt: Prisma.InputJsonValue | null = readIsServed ? { $ifNull: ['$readAt', null] } : null;
  const receivedAt = { $ifNull: ['$receivedAt', '$deliveredAt', readAt] };
  return [
    { $match: {
      messageId: { $in: request.messageIds.map(oid) },
      conversationId: oid(request.conversationId),
      participantId: { $in: participantIds.map(oid) },
    } },
    { $group: {
      _id: '$messageId',
      received: { $sum: present(receivedAt) },
      read: { $sum: present(readAt) },
      lastReceivedAt: { $max: receivedAt },
      lastReadAt: { $max: readAt },
    } },
  ];
}

/** Un message sans aucun accusé n'a pas d'entrée dans la carte. */
export async function tallyEntries(
  prisma: Pick<PrismaClient, 'messageStatusEntry'>,
  request: TallyRequest,
): Promise<ReadonlyMap<string, EntryTally>> {
  const groups = [
    { participantIds: request.readers, readIsServed: true },
    { participantIds: request.silentReaders, readIsServed: false },
  ].filter(({ participantIds }) => participantIds.length > 0);
  const tallies = await Promise.all(groups.map(({ participantIds, readIsServed }) =>
    prisma.messageStatusEntry.aggregateRaw({ pipeline: pipelineOf(request, participantIds, readIsServed) })));
  return (tallies.flat() as unknown as readonly RawTally[]).reduce((byMessage, row) => {
    const known = byMessage.get(row._id.$oid);
    return byMessage.set(row._id.$oid, {
      received: (known?.received ?? 0) + row.received,
      read: (known?.read ?? 0) + row.read,
      lastReceivedAt: later(known?.lastReceivedAt ?? null, dateOf(row.lastReceivedAt)),
      lastReadAt: later(known?.lastReadAt ?? null, dateOf(row.lastReadAt)),
    });
  }, new Map<string, EntryTally>());
}
