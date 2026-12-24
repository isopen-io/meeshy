/**
 * Les RÉSUMÉS d'accusés (compteurs, seuils « tous servis »), extraits de
 * `MessageReadStatusService` qui dépasse le budget de taille. Ils alimentent la
 * liste des messages, `…/statuses`, `…/receipts?detail=summary`, le détail d'un
 * message, le rattrapage au `conversation:join` et `read-status:updated`.
 *
 * Mode fantôme, lot 2 (#25121) :
 * - REMISE et LECTURE se comptent à part : un sujet qui ne tait que sa lecture
 *   reste compté comme remis. Le dénominateur est l'audience de la REMISE.
 * - Fermé sur l'échec : une préférence illisible retient le sujet.
 * - Un LECTEUR nommé qui ne partage pas une trace ne reçoit aucun compteur de
 *   cette trace (réciprocité). Les compteurs restent des nombres (#9223).
 * - Une seule lecture des préférences pour toutes les traces et tous les
 *   participants, lecteur compris : aucune lecture de plus qu'avant.
 *
 * Le Sang n'est pas un fantôme (#25217) : un compteur est le nombre d'entrées
 * COMPTABLES pour ce lecteur (`readerTraceGate`). Un lecteur fantôme ne compte
 * que ses Sangs (0 s'il n'en a pas), un sujet fantôme est compté pour eux.
 *
 * Audit du lot (#25212) :
 * - Une lecture TUE n'alimente pas la remise. « On ne lit pas ce qu'on n'a pas
 *   reçu » fait de la lecture le dernier repli de la réception : ce repli ne
 *   reçoit que la lecture SERVIE à ce lecteur, sinon son instant sort sous le
 *   nom « remis à ».
 * - « À tous » veut dire toute l'audience. Pour un lecteur qui retient sa
 *   remise ET compte un Sang dans la conversation, le dénominateur est
 *   l'audience entière : « lu par mes Sangs » ne se lit jamais « lu par tous ».
 *   Sans Sang, tout vaut zéro (#25170) : aucun compteur ne lui parvient, et un
 *   dénominateur nul est la forme que les clients ignorent au lieu d'afficher
 *   « personne n'a lu ».
 */
import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readerTraceGate, type ReaderTraceDb } from '../traces/traceSharing';
import { resolveCursorDeliveredAt, resolveReadAt, resolveReceivedAt } from '../../utils/read-exactness';
import { getExactReadTrackingCutover } from '../../config/read-exactness-config';
import { applyHistoryFloor } from '../historyFloor';
import { withoutCaptureNotices } from './captureNoticeVisibility';

export type ReadStatusSummaryDb = Pick<PrismaClient, 'message' | 'participant' | 'conversationReadCursor' | 'messageStatusEntry'> &
  ReaderTraceDb;

export type ReadStatusSummaryRow = {
  totalMembers: number;
  receivedCount: number;
  readCount: number;
  deliveredToAllAt: Date | null;
  readByAllAt: Date | null;
};

export type LatestMessageSummary = {
  totalMembers: number;
  deliveredCount: number;
  readCount: number;
  messageId?: string;
};

/** `viewerUserId` absent : un résumé d'ÉVENTAIL, que la diffusion règle par lecteur. */
export type SummaryViewer = { readonly viewerUserId?: string | null };

type SummaryParty = { readonly id: string; readonly userId?: string | null };
type SummaryMessage = { readonly id: string; readonly createdAt: Date; readonly senderId: string };
type SummaryCursor = { participantId: string; lastReadAt: Date | null; lastDeliveredAt: Date | null };
type SummaryFrozen = { participantId: string; deliveredAt: Date | null; receivedAt: Date | null; readAt: Date | null };

export type SummaryTraceGate = {
  readonly deliveryWithheld: ReadonlySet<string>;
  readonly readWithheld: ReadonlySet<string>;
  readonly readerWithholdsDelivery: boolean;
};

const SUMMARY_TRACES = ['delivery', 'read'] as const;

export async function summaryTraceGate(
  prisma: ReadStatusSummaryDb,
  participants: ReadonlyArray<SummaryParty>,
  viewerUserId: string | null | undefined,
): Promise<SummaryTraceGate> {
  const gate = await readerTraceGate(prisma, viewerUserId, participants.map((p) => p.userId), SUMMARY_TRACES);
  const withheldParticipants = (kind: (typeof SUMMARY_TRACES)[number]) =>
    new Set(participants.filter((p) => !gate.countable(kind, p.userId)).map((p) => p.id));
  return {
    deliveryWithheld: withheldParticipants('delivery'),
    readWithheld: withheldParticipants('read'),
    readerWithholdsDelivery: !gate.readerShares('delivery'),
  };
}

const latest = (dates: ReadonlyArray<Date>): Date | null =>
  dates.reduce<Date | null>((max, date) => (!max || date > max ? date : max), null);

export function summarizeMessage(params: {
  readonly message: SummaryMessage;
  readonly activeParticipantIds: ReadonlySet<string>;
  readonly gate: SummaryTraceGate;
  readonly cursors: ReadonlyMap<string, SummaryCursor>;
  readonly frozen: ReadonlyMap<string, SummaryFrozen> | undefined;
}): ReadStatusSummaryRow {
  const { message, activeParticipantIds, gate, cursors, frozen } = params;

  const recipients = [...activeParticipantIds].filter((id) => id !== message.senderId);
  const audience = new Set(recipients.filter((id) => !gate.deliveryWithheld.has(id)));
  const evaluated = [...new Set([...cursors.keys(), ...(frozen?.keys() ?? [])])].filter((id) => audience.has(id));
  const cutover = getExactReadTrackingCutover();

  const traces = evaluated.map((participantId) => {
    const cursor = cursors.get(participantId);
    const entry = frozen?.get(participantId);
    const trueReadAt = resolveReadAt({
      frozenReadAt: entry?.readAt ?? null,
      cursorLastReadAt: cursor?.lastReadAt ?? null,
      messageCreatedAt: message.createdAt,
      cutover,
    });
    const readAt = gate.readWithheld.has(participantId) ? null : trueReadAt;
    const receivedAt = resolveReceivedAt({
      frozenReceivedAt: entry?.receivedAt ?? null,
      frozenDeliveredAt: entry?.deliveredAt ?? null,
      cursorDeliveredAt: resolveCursorDeliveredAt({
        cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
        messageCreatedAt: message.createdAt,
        cutover,
      }),
      readAt,
    });
    return { participantId, readAt, receivedAt };
  });

  const received = traces.flatMap((t) => (t.receivedAt ? [t.receivedAt] : []));
  const read = traces.flatMap((t) => (t.readAt ? [t.readAt] : []));
  const totalMembers = gate.readerWithholdsDelivery && audience.size > 0 ? recipients.length : audience.size;
  return {
    totalMembers,
    receivedCount: received.length,
    readCount: read.length,
    deliveredToAllAt: received.length >= totalMembers ? latest(received) : null,
    readByAllAt: read.length >= totalMembers ? latest(read) : null,
  };
}

async function summarizeMessages(
  prisma: ReadStatusSummaryDb,
  conversationId: string,
  request: { readonly messageIds: ReadonlyArray<string>; readonly messages: Promise<ReadonlyArray<SummaryMessage>> },
  viewer: SummaryViewer,
): Promise<Map<string, ReadStatusSummaryRow>> {
  const messageIds = [...request.messageIds];
  const [messages, participants, cursors, frozenEntries] = await Promise.all([
    request.messages,
    prisma.participant.findMany({ where: { conversationId, isActive: true }, select: { id: true, userId: true } }),
    prisma.conversationReadCursor.findMany({
      where: { conversationId },
      select: { participantId: true, lastReadAt: true, lastDeliveredAt: true },
    }),
    prisma.messageStatusEntry.findMany({
      where: { messageId: { in: messageIds }, conversationId },
      select: { messageId: true, participantId: true, deliveredAt: true, receivedAt: true, readAt: true },
    }),
  ]);
  const gate = await summaryTraceGate(prisma, participants, viewer.viewerUserId);
  const activeParticipantIds = new Set(participants.map((p) => p.id));
  const cursorByParticipant = new Map(cursors.map((c) => [c.participantId, c]));
  const frozenByMessage = frozenEntries.reduce((byMessage, entry) => {
    const forMessage = byMessage.get(entry.messageId) ?? new Map<string, SummaryFrozen>();
    return byMessage.set(entry.messageId, forMessage.set(entry.participantId, entry));
  }, new Map<string, Map<string, SummaryFrozen>>());
  return new Map(
    messages.map((message) => [
      message.id,
      summarizeMessage({
        message,
        activeParticipantIds,
        gate,
        cursors: cursorByParticipant,
        frozen: frozenByMessage.get(message.id),
      }),
    ]),
  );
}

export async function readConversationReadStatuses(
  prisma: ReadStatusSummaryDb,
  conversationId: string,
  messageIds: ReadonlyArray<string>,
  historyFloor: Date | null,
  viewer: SummaryViewer = {},
): Promise<Map<string, ReadStatusSummaryRow>> {
  const messages = prisma.message.findMany({
    where: applyHistoryFloor({ id: { in: [...messageIds] }, conversationId }, historyFloor),
    select: { id: true, createdAt: true, senderId: true },
  });
  return summarizeMessages(prisma, conversationId, { messageIds, messages }, viewer);
}

export async function readLatestMessageSummary(
  prisma: ReadStatusSummaryDb,
  conversationId: string,
  viewer: SummaryViewer = {},
): Promise<LatestMessageSummary> {
  const latestMessage = await prisma.message.findFirst({
    where: withoutCaptureNotices({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }),
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, senderId: true },
  });
  if (!latestMessage) return { totalMembers: 0, deliveredCount: 0, readCount: 0 };
  const request = { messageIds: [latestMessage.id], messages: Promise.resolve([latestMessage]) };
  const row = (await summarizeMessages(prisma, conversationId, request, viewer)).get(latestMessage.id);
  return {
    totalMembers: row?.totalMembers ?? 0,
    deliveredCount: row?.receivedCount ?? 0,
    readCount: row?.readCount ?? 0,
    messageId: latestMessage.id,
  };
}
