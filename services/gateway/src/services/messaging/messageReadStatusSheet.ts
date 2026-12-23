/**
 * La fiche « qui a vu » d'UN message (`GET /messages/:messageId/read-status`),
 * extraite de `MessageReadStatusService` qui dépasse le budget de taille.
 *
 * Mode fantôme (#25120, #25170) : chaque liste passe par la porte nominative de
 * SA trace (`delivery` pour « Distribué » et « Pas vu », `read` pour « Lu »,
 * `mediaConsumption` pour les médias), réciproque et fermée sur l'échec. Un
 * lecteur qui ne partage pas une trace relit sa propre ligne, mais aucun
 * compteur ni aucune répartition de cette trace ne lui parvient :
 * `withheldForViewer` le dit, pour que le client rende la cause au lieu d'un
 * « 0 » ou d'un « lu par tous » fabriqué. Les compteurs restent des nombres
 * (rétrocompatibilité, #9223).
 *
 * Le Sang n'est pas un fantôme (#25217) : un lecteur qui retient reçoit quand
 * même ses Sangs, et ses compteurs ne comptent qu'eux ; un sujet qui retient
 * est servi à ses Sangs. Un compteur est le nombre d'entrées COMPTABLES
 * (`readerTraceGate`), jamais un total recomposé à côté.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { TraceKind } from '@meeshy/shared/utils/trace-visibility';
import { resolveParticipantAvatar } from '@meeshy/shared/utils/participant-helpers';
import { readerTraceGate, type ReaderTraceDb } from '../traces/traceSharing';
import { resolveCursorDeliveredAt, resolveReadAt, resolveReceivedAt } from '../../utils/read-exactness';
import { getExactReadTrackingCutover } from '../../config/read-exactness-config';
import { parsePlaybackTrace, traceCoverage } from '../../utils/playback-trace';
import { ACCOUNTABLE_REGIME_SELECT, languageBreakdown, languagesAdmittedIn } from '../../utils/viewed-languages';

export const READ_STATUS_TRACES = ['delivery', 'read', 'mediaConsumption'] as const satisfies ReadonlyArray<TraceKind>;

export type ReadStatusTrace = (typeof READ_STATUS_TRACES)[number];

export type MessageReadStatusDb = Pick<
  PrismaClient,
  'message' | 'participant' | 'conversationReadCursor' | 'messageStatusEntry' | 'attachmentStatusEntry'
> &
  ReaderTraceDb;

type LanguageCount = { language: string; count: number };
type Person = { participantId: string; displayName: string; avatarURL: string | null };

export type AttachmentConsumer = Person & {
  lastPlayPositionMs: number | null;
  listenedComplete: boolean;
  lastWatchPositionMs: number | null;
  watchedComplete: boolean;
  listenCoverage: Array<{ startMs: number; endMs: number }>;
  watchCoverage: Array<{ startMs: number; endMs: number }>;
  listenStretchCount: number;
  watchStretchCount: number;
  viewCount: number;
  viewedLanguages: string[];
};

export type MessageReadStatusSheet = {
  messageId: string;
  totalMembers: number;
  receivedCount: number;
  readCount: number;
  notSeenCount: number;
  receivedBy: Array<Person & { receivedAt: Date }>;
  readBy: Array<Person & { readAt: Date; viewedLanguages: string[] }>;
  notSeenBy: Person[];
  attachmentConsumption: Array<{
    attachmentId: string;
    participants: AttachmentConsumer[];
    languageBreakdown: LanguageCount[];
  }>;
  languageBreakdown: LanguageCount[];
  withheldForViewer: ReadStatusTrace[];
};

type SheetParticipant = {
  id: string;
  userId: string | null;
  displayName: string;
  avatar: string | null;
  user: { avatar: string | null } | null;
};

type ConsumptionEntry = {
  attachmentId: string;
  participantId: string;
  lastPlayPositionMs: number | null;
  listenedComplete: boolean;
  lastWatchPositionMs: number | null;
  watchedComplete: boolean;
  listenSegments: unknown;
  watchSegments: unknown;
  viewCount: number;
  viewedLanguages: string[] | null;
};

const personOf = (participant: SheetParticipant): Person => ({
  participantId: participant.id,
  displayName: participant.displayName,
  avatarURL: resolveParticipantAvatar(participant),
});

function consumerOf(entry: ConsumptionEntry, participant: SheetParticipant): AttachmentConsumer | null {
  const listenTrace = parsePlaybackTrace(entry.listenSegments);
  const watchTrace = parsePlaybackTrace(entry.watchSegments);
  const hasMediaSignal =
    entry.lastPlayPositionMs != null ||
    entry.listenedComplete ||
    entry.lastWatchPositionMs != null ||
    entry.watchedComplete ||
    entry.viewCount > 0 ||
    listenTrace.length > 0 ||
    watchTrace.length > 0 ||
    (entry.viewedLanguages?.length ?? 0) > 0;
  if (!hasMediaSignal) return null;
  return {
    ...personOf(participant),
    lastPlayPositionMs: entry.lastPlayPositionMs ?? null,
    listenedComplete: entry.listenedComplete,
    lastWatchPositionMs: entry.lastWatchPositionMs ?? null,
    watchedComplete: entry.watchedComplete,
    listenCoverage: traceCoverage(listenTrace),
    watchCoverage: traceCoverage(watchTrace),
    listenStretchCount: listenTrace.length,
    watchStretchCount: watchTrace.length,
    viewCount: entry.viewCount ?? 0,
    viewedLanguages: entry.viewedLanguages ?? [],
  };
}

function attachmentConsumptionOf(
  entries: ReadonlyArray<ConsumptionEntry>,
  servable: ReadonlyMap<string, SheetParticipant>,
  countable: (participant: SheetParticipant) => boolean,
): MessageReadStatusSheet['attachmentConsumption'] {
  const byAttachment = entries.reduce((groups, entry) => {
    const participant = servable.get(entry.participantId);
    const consumer = participant ? consumerOf(entry, participant) : null;
    if (!participant || !consumer) return groups;
    return groups.set(entry.attachmentId, [...(groups.get(entry.attachmentId) ?? []), { participant, consumer }]);
  }, new Map<string, Array<{ participant: SheetParticipant; consumer: AttachmentConsumer }>>());
  return Array.from(byAttachment.entries()).map(([attachmentId, rows]) => ({
    attachmentId,
    participants: rows.map((row) => row.consumer),
    languageBreakdown: languageBreakdown(rows.filter((row) => countable(row.participant)).map((row) => row.consumer)),
  }));
}

export async function readMessageReadStatus(
  prisma: MessageReadStatusDb,
  messageId: string,
  conversationId: string,
  options: { readonly viewerUserId: string | null },
): Promise<MessageReadStatusSheet> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { createdAt: true, senderId: true, ...ACCOUNTABLE_REGIME_SELECT },
  });
  if (!message) throw new Error(`Message ${messageId} not found`);

  const allParticipants: SheetParticipant[] = await prisma.participant.findMany({
    where: { conversationId, isActive: true },
    select: { id: true, userId: true, displayName: true, avatar: true, user: { select: { avatar: true } } },
  });

  const gate = await readerTraceGate(
    prisma,
    options.viewerUserId,
    allParticipants.map((p) => p.userId),
    READ_STATUS_TRACES,
  );
  const withheldForViewer = READ_STATUS_TRACES.filter((kind) => !gate.readerShares(kind));
  const visible = (kind: ReadStatusTrace) => (p: SheetParticipant) => gate.visible(kind, p.userId);
  const countable = (kind: ReadStatusTrace) => (p: SheetParticipant) => gate.countable(kind, p.userId);
  const participantById = new Map(allParticipants.map((p) => [p.id, p]));
  const deliveryAudience = allParticipants.filter((p) => visible('delivery')(p) && p.id !== message.senderId);

  // `include: { participant }` est évité : un curseur peut survivre à son
  // participant (MongoDB n'impose aucune intégrité), et la jointure stricte
  // ferait tomber toute la route.
  const [cursors, storedFrozen, storedConsumption] = await Promise.all([
    prisma.conversationReadCursor.findMany({
      where: { conversationId, participantId: { not: message.senderId } },
      select: { participantId: true, lastDeliveredAt: true, lastReadAt: true },
    }),
    prisma.messageStatusEntry.findMany({
      where: { messageId },
      select: { participantId: true, deliveredAt: true, receivedAt: true, readAt: true, viewedLanguages: true },
    }),
    prisma.attachmentStatusEntry.findMany({
      where: { messageId },
      select: {
        attachmentId: true,
        participantId: true,
        lastPlayPositionMs: true,
        listenedComplete: true,
        lastWatchPositionMs: true,
        watchedComplete: true,
        listenSegments: true,
        watchSegments: true,
        viewCount: true,
        viewedLanguages: true,
      },
    }),
  ]);

  // #26121 — en bout en bout, une langue rangée avant la règle ne sort pas.
  const servesLanguage = languagesAdmittedIn(message);
  const withServedLanguages = <E extends { viewedLanguages: string[] | null }>(entry: E): E =>
    servesLanguage ? entry : { ...entry, viewedLanguages: [] };
  const frozenEntries = storedFrozen.map(withServedLanguages);
  const consumptionEntries = storedConsumption.map(withServedLanguages);

  const cursorByParticipant = new Map(cursors.map((c) => [c.participantId, c]));
  const frozenByParticipant = new Map(frozenEntries.map((e) => [e.participantId, e]));
  const evaluatedParticipantIds = new Set([
    ...cursors.map((c) => c.participantId),
    ...frozenEntries.filter((e) => e.participantId !== message.senderId).map((e) => e.participantId),
  ]);
  const cutover = getExactReadTrackingCutover();

  const traces = [...evaluatedParticipantIds].flatMap((participantId) => {
    const participant = participantById.get(participantId);
    if (!participant) return [];
    const cursor = cursorByParticipant.get(participantId);
    const frozen = frozenByParticipant.get(participantId);
    const trueReadAt = resolveReadAt({
      frozenReadAt: frozen?.readAt ?? null,
      cursorLastReadAt: cursor?.lastReadAt ?? null,
      messageCreatedAt: message.createdAt,
      cutover,
    });
    // Une lecture TUE à ce lecteur n'alimente pas la remise : le repli « lu ⇒
    // reçu » servirait son instant sous le nom « remis à » (audit #25212).
    const readAt = visible('read')(participant) ? trueReadAt : null;
    const receivedAt = resolveReceivedAt({
      frozenReceivedAt: frozen?.receivedAt ?? null,
      frozenDeliveredAt: frozen?.deliveredAt ?? null,
      cursorDeliveredAt: resolveCursorDeliveredAt({
        cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
        messageCreatedAt: message.createdAt,
        cutover,
      }),
      readAt,
    });
    return [{ participant, readAt, receivedAt, viewedLanguages: frozen?.viewedLanguages ?? [] }];
  });

  const received = traces.flatMap(({ participant, receivedAt }) =>
    receivedAt && visible('delivery')(participant) ? [{ participant, receivedAt }] : [],
  );
  const read = traces.flatMap(({ participant, readAt, viewedLanguages }) =>
    readAt && visible('read')(participant) ? [{ participant, readAt, viewedLanguages }] : [],
  );
  const receivedBy = received.map(({ participant, receivedAt }) => ({ ...personOf(participant), receivedAt }));
  const readBy = read.map(({ participant, readAt, viewedLanguages }) => ({ ...personOf(participant), readAt, viewedLanguages }));
  const seenIds = new Set([...receivedBy, ...readBy].map((row) => row.participantId));
  const notSeen = deliveryAudience.filter((p) => !seenIds.has(p.id));
  const countedRead = read.filter(({ participant }) => countable('read')(participant));
  const countedAudience = deliveryAudience.filter(countable('delivery')).length;

  const mediaServable = new Map(allParticipants.filter(visible('mediaConsumption')).map((p) => [p.id, p]));

  return {
    messageId,
    totalMembers:
      gate.readerShares('delivery') || countedAudience === 0
        ? countedAudience
        : allParticipants.filter((p) => p.id !== message.senderId).length,
    receivedCount: received.filter(({ participant }) => countable('delivery')(participant)).length,
    readCount: countedRead.length,
    notSeenCount: notSeen.filter(countable('delivery')).length,
    receivedBy,
    readBy,
    notSeenBy: notSeen.map(personOf),
    attachmentConsumption: attachmentConsumptionOf(consumptionEntries, mediaServable, countable('mediaConsumption')),
    languageBreakdown: languageBreakdown(countedRead),
    withheldForViewer,
  };
}
