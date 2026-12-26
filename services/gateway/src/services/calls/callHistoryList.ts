/**
 * LE JOURNAL DES APPELS (#8066) — sa lecture, extraite de `CallService`
 * (budget de taille) pour y ajouter l'effacement : `hideCallFromHistory` /
 * `clearCallHistory` masquent POUR SOI (`CallSession.hiddenForUserIds`),
 * jamais pour les autres membres de la conversation.
 */
import { CallStatus, type Prisma, type PrismaClient } from '@meeshy/shared/prisma/client';
import { applyPresenceVisibilityAsOffline } from '@meeshy/shared/utils/presence-visibility';
import { getPresenceVisibilityService, type PresenceViewer } from '../PresenceVisibilityService';
import {
  buildCallHistoryItem,
  type CallHistoryItem,
  type CallHistoryPeer,
  type CallHistoryRow
} from '../callHistory';
import { resolveGroupCallParticipants } from './callHistoryParticipants';
import { CALL_BYTE_COUNTER_SELECT } from './callByteCounters';
import { answeredCallRoster, callsTrackingAnswers, isDuoCall, type RosterCall } from './answeredCallRoster';
import { accountParticipantIds } from './liveCallParticipations';
import { journalConversationsMatching, normalizedJournalQuery } from './callHistorySearch';

export type CallHistoryType = 'all' | 'audio' | 'video';

/** Call journal sliding window: 3 months. */
export const CALL_HISTORY_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

/** Une ligne naît avec son appel ou après lui ; la marge absorbe l'écart d'horloge entre deux passerelles. */
const LINE_CLOCK_MARGIN_MS = 24 * 60 * 60 * 1000;

// Mirror of `CALL_TERMINAL_STATUSES` (@meeshy/shared/types/video-call),
// typed on the Prisma enum — keep both lists in sync.
const HISTORY_STATUSES: CallStatus[] = [
  CallStatus.ended,
  CallStatus.missed,
  CallStatus.rejected,
  CallStatus.failed
];

type ReaderLine = { readonly callSessionId: string; readonly role: string | null; readonly answeredAt: Date | null };

/** Ce que le lecteur atteint, résolu en IDENTIFIANTS : aucun `where` du journal ne traverse une relation. */
type ReaderCalls = {
  readonly conversationIds: string[];
  readonly lines: ReadonlyArray<ReaderLine>;
  readonly invitedIds: string[];
};

const unique = (ids: ReadonlyArray<string>): string[] => [...new Set(ids)];

/**
 * Les appels de la fenêtre où cette personne a été invitée. En brut exprès : Prisma traduit `has` en `$expr`, qu'aucun
 * index de liste ne sert, et relisait tous les appels de la fenêtre.
 */
const invitedCallIds = async (prisma: PrismaClient, userId: string, windowStart: Date): Promise<string[]> => {
  const rows = (await prisma.callSession.findRaw({
    filter: { invitedUserIds: { $oid: userId }, startedAt: { $gte: { $date: windowStart.toISOString() } } },
    options: { projection: { _id: 1 } }
  })) as unknown as ReadonlyArray<{ readonly _id: { readonly $oid: string } }>;
  return rows.map((row) => row._id.$oid);
};

/**
 * QUI LIT UN APPEL DANS SON JOURNAL (#8468) : un membre ACTIF de sa
 * conversation, ou une personne qui l'a rejoint ou y a été invitée sans en
 * être membre (#8433 — sa participation est inactive, `role: 'call-guest'`).
 *
 * Résolu en identifiants, jamais en filtres de relation : Prisma rend chaque
 * filtre de relation par un `$lookup` sur TOUTE la collection (#10831), et deux
 * filtres sur la MÊME relation partagent un alias — le second écrase le premier
 * et MongoDB refuse la lecture (P2010, « $size … was of type: null »).
 */
const readerCalls = async (prisma: PrismaClient, userId: string, windowStart: Date): Promise<ReaderCalls> => {
  const [seatIds, memberships, invitedIds] = await Promise.all([
    accountParticipantIds(prisma, userId),
    prisma.participant.findMany({ where: { userId, isActive: true }, select: { conversationId: true } }),
    invitedCallIds(prisma, userId, windowStart)
  ]);
  const lines = seatIds.length === 0
    ? []
    : await prisma.callParticipant.findMany({
        where: { participantId: { in: seatIds }, joinedAt: { gte: new Date(windowStart.getTime() - LINE_CLOCK_MARGIN_MS) } },
        select: { callSessionId: true, role: true, answeredAt: true }
      });
  return {
    conversationIds: unique(memberships.map((m) => m.conversationId)),
    lines,
    invitedIds
  };
};

const readsNoCall = (reader: ReaderCalls): boolean =>
  reader.conversationIds.length === 0 && reader.lines.length === 0 && reader.invitedIds.length === 0;

/** Une branche vide ne s'écrit pas : à côté d'un `in: []`, MongoDB n'emploie plus aucun index et relit tous les appels. */
const journalAccess = (reader: ReaderCalls): Prisma.CallSessionWhereInput => {
  const callIds = unique([...reader.lines.map((line) => line.callSessionId), ...reader.invitedIds]);
  const byCall = { id: { in: callIds } };
  if (reader.conversationIds.length === 0) return byCall;
  const byConversation = { conversationId: { in: reader.conversationIds } };
  return callIds.length === 0 ? byConversation : { OR: [byConversation, byCall] };
};

/**
 * L'ONGLET « MANQUÉS » D'UN LECTEUR (#18242) : un appel qu'il n'a pas lancé, et
 * (a) le statut `missed`, ou (b) un appel décroché où il n'a aucune ligne, ou
 * (c) un appel de GROUPE SUIVI où aucune de ses lignes n'est décrochée. Un duo
 * et un appel non suivi gardent la règle d'avant : sa ligne l'exclut. La forme
 * du duo est la loi en code (`isDuoCall`), jamais une taille demandée à MongoDB.
 */
const missedByReader = async (
  prisma: PrismaClient,
  userId: string,
  reader: ReaderCalls
): Promise<Prisma.CallSessionWhereInput> => {
  const joined = unique(reader.lines.map((line) => line.callSessionId));
  const answered = new Set(reader.lines.filter((line) => line.answeredAt !== null).map((line) => line.callSessionId));
  const unanswered = joined.filter((id) => !answered.has(id));
  const shapes = unanswered.length === 0
    ? []
    : await prisma.callSession.findMany({
        where: { id: { in: unanswered }, answeredAt: { not: null }, initiatorId: { not: userId } },
        select: { id: true, invitedUserIds: true, conversation: { select: { type: true } } }
      });
  const tracked = await callsTrackingAnswers(prisma, shapes.filter((shape) => !isDuoCall(shape)).map((shape) => shape.id));
  return {
    initiatorId: { not: userId },
    OR: [
      { status: CallStatus.missed },
      { answeredAt: { not: null }, id: { notIn: joined } },
      { answeredAt: { not: null }, id: { in: [...tracked] } }
    ]
  };
};

const AUDIO_ONLY: Prisma.CallSessionWhereInput = {
  OR: [{ isVideo: { isSet: false } }, { isVideo: null }, { isVideo: false }]
};

type JournalScope = Prisma.CallSessionWhereInput & { AND: Prisma.CallSessionWhereInput[] };

/**
 * CE QUE LE JOURNAL D'UN LECTEUR CONTIENT : les appels terminés qu'il peut lire
 * (`journalAccess`) sur la fenêtre glissante, moins ceux qu'il a effacés
 * (#8066). La lecture et le « tout effacer » partagent cette portée : vider
 * efface exactement ce que le journal montrait.
 *
 * L'effacement se retire PAR IDENTIFIANT, jamais par `NOT: { hiddenForUserIds:
 * { has } }` (#8294) : sur MongoDB, Prisma écarte de toute négation le document
 * où la clé est absente (#8309), et une session créée avant `@default([])`
 * n'en porte pas la clé — le journal rendait 0 appel.
 */
const journalScope = async (
  prisma: PrismaClient,
  userId: string,
  windowStart: Date,
  reader: ReaderCalls
): Promise<JournalScope> => {
  const base: JournalScope = {
    startedAt: { gte: windowStart },
    status: { in: HISTORY_STATUSES },
    AND: [journalAccess(reader)]
  };
  const hidden = await prisma.callSession.findMany({
    where: { ...base, hiddenForUserIds: { has: userId } },
    select: { id: true }
  });
  return hidden.length === 0 ? base : { ...base, id: { notIn: hidden.map((h) => h.id) } };
};

/**
 * Ce qu'un appel montre à qui n'est PAS membre de sa conversation (#8468) :
 * l'appel, ses horaires et les personnes qui l'ont rejoint — jamais le titre,
 * l'avatar ni les membres de la conversation. Un duo où l'on a été invité se
 * lit comme l'appel à plusieurs qu'il est devenu.
 */
const asSeenByGuest = <Row extends { conversation: { type: string; title: string | null; avatar: string | null } }>(
  row: Row
): Row => ({ ...row, conversation: { ...row.conversation, type: 'group', title: null, avatar: null } });

/**
 * Paginated call journal for a user: the terminal (ended/missed/rejected/
 * failed) calls they can read (`journalAccess` — member, or joined/invited
 * guest, #8468), newest first, over a 3-month sliding window. Cursor-paginated
 * by call id. A guest's row is shaped by `asSeenByGuest`.
 *
 * Peer resolution: for a direct (P2P) conversation the "other party" is the
 * conversation's other member — resolved from the conversation roster, not the
 * call participants — so a missed outgoing call (callee never joined) still
 * shows who was dialed. Group calls carry no peer (the conversation
 * name/avatar identifies them) and name who joined in `participants`
 * (`resolveGroupCallParticipants`, #8066) — never with any presence field.
 *
 * Peer presence (`CallHistoryPeer.isOnline`) is gated STRICT (directive
 * produit 2026-08-25) — `options.viewer` (the caller themselves, from
 * `viewerFromRequest`) must be the peer, an ADMIN/BIGBOSS, or their accepted
 * friend, else `isOnline` reads `false`. Being the conversation's other
 * member is what makes them a *peer* in this journal, never what makes them
 * *visible* — the two used to be conflated by loading `isOnline` raw off the
 * `Participant.user` roster query.
 */
export async function listCallHistory(
  prisma: PrismaClient,
  userId: string,
  options: {
    limit: number;
    cursor?: string;
    filter: 'all' | 'missed';
    type?: CallHistoryType;
    q?: string;
    viewer: PresenceViewer;
  }
): Promise<{ items: CallHistoryItem[]; hasMore: boolean; nextCursor?: string }> {
  const { limit, cursor, filter, viewer } = options;
  const windowStart = new Date(Date.now() - CALL_HISTORY_WINDOW_MS);

  const query = normalizedJournalQuery(options.q);
  const conversationIds = query === null ? null : await journalConversationsMatching(prisma, userId, query);
  if (conversationIds !== null && conversationIds.length === 0) return { items: [], hasMore: false, nextCursor: undefined };

  const reader = await readerCalls(prisma, userId, windowStart);
  if (readsNoCall(reader)) return { items: [], hasMore: false, nextCursor: undefined };
  const scope = await journalScope(prisma, userId, windowStart, reader);
  // Type d'appel (#8203) : `isVideo` est posé à la création ; un appel plus
  // ancien que ce champ (non encore rattrapé par la migration 020) n'en porte
  // pas et se lit « audio », comme `callIsVideo` le lit sur `metadata`.
  // « Manqués », pour CE lecteur : `missedByReader`.
  const where: Prisma.CallSessionWhereInput = {
    ...scope,
    ...(conversationIds !== null ? { conversationId: { in: conversationIds } } : {}),
    ...(options.type === 'video' ? { isVideo: true } : {}),
    ...(filter === 'missed' ? await missedByReader(prisma, userId, reader) : {}),
    AND: [...scope.AND, ...(options.type === 'audio' ? [AUDIO_ONLY] : [])]
  };

  const rows = await prisma.callSession.findMany({
    where,
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      conversationId: true,
      mode: true,
      status: true,
      endReason: true,
      initiatorId: true,
      startedAt: true,
      answeredAt: true,
      endedAt: true,
      duration: true,
      ...CALL_BYTE_COUNTER_SELECT,
      metadata: true,
      reactionCounts: true,
      invitedUserIds: true,
      conversation: {
        select: {
          type: true,
          title: true,
          avatar: true,
          participants: { where: { userId, isActive: true }, select: { id: true }, take: 1 }
        }
      }
    }
  });

  const hasMore = rows.length > limit;
  // La forme du duo se lit AVANT `asSeenByGuest`, qui réécrit le type de la conversation.
  const duoCallIds = new Set(rows.filter(isDuoCall).map((row) => row.id));
  const page = (hasMore ? rows.slice(0, limit) : rows).map((row) =>
    row.conversation.participants.length > 0 ? row : asSeenByGuest(row)
  );
  const nextCursor = hasMore ? page[page.length - 1]?.id : undefined;

  // Resolve all direct-call peers in a single batched roster query.
  const directConvIds = Array.from(
    new Set(page.filter((r) => r.conversation.type === 'direct').map((r) => r.conversationId))
  );
  const peerByConv = new Map<string, CallHistoryPeer>();
  if (directConvIds.length > 0) {
    const members = await prisma.participant.findMany({
      where: { conversationId: { in: directConvIds }, userId: { not: userId } },
      select: {
        conversationId: true,
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            phoneNumber: true,
            isOnline: true
          }
        }
      }
    });
    for (const m of members) {
      if (m.user && !peerByConv.has(m.conversationId)) {
        peerByConv.set(m.conversationId, {
          userId: m.user.id,
          username: m.user.username,
          displayName: m.user.displayName ?? null,
          avatar: m.user.avatar ?? null,
          phoneNumber: m.user.phoneNumber ?? null,
          isOnline: m.user.isOnline
        });
      }
    }
  }

  // Gate peer presence STRICT — one batched resolution for the whole page,
  // keyed the same way `resolveForTargets` is everywhere else. `isOnline` is
  // NON-nullable on the wire (`CallHistoryPeer`, mirrored by the SDK's
  // `APICallRecord.peer.isOnline: Bool`), so `applyPresenceVisibilityAsOffline`
  // — not `applyPresenceVisibility` — keeps the key and folds "hidden" to
  // `false` rather than `null`.
  if (peerByConv.size > 0) {
    const peerUserIds = Array.from(new Set(Array.from(peerByConv.values(), (p) => p.userId)));
    const visibility = await getPresenceVisibilityService(prisma).resolveForTargets(viewer, peerUserIds);
    for (const [conversationId, peer] of peerByConv) {
      peerByConv.set(conversationId, applyPresenceVisibilityAsOffline(peer, visibility.get(peer.userId)));
    }
  }

  // Resolve, for each call the current user did NOT initiate, whether they
  // TOOK PART in it — `answeredCallRoster` (#18242), the same law as the
  // card and the roster: a `CallParticipant` row exists from the RING on
  // (clients early-join to receive the offer), so a member who rang and
  // declined has a row and must still read "missed", never "incoming" — in a
  // GROUP call that tracks answers. A duo and an untracked call keep the
  // former rule (B-1), and the LAW says so (`duo`): a duo is tracked like any
  // other call (#18453). The law filters line by line, so only the reader's
  // own lines are loaded (#18453, as before #18242). See `deriveCallDirection`.
  const nonOutgoingCalls = page.filter((r) => r.initiatorId !== userId);
  const groupCalls = page.filter((r) => r.conversation.type !== 'direct');
  const needsTracking = [...nonOutgoingCalls, ...groupCalls].filter((r) => r.answeredAt !== null);
  const tracked = await callsTrackingAnswers(prisma, needsTracking.map((r) => r.id));
  const rosterCall = (row: { id: string; answeredAt: Date | null }): RosterCall => ({
    id: row.id,
    answeredAt: row.answeredAt,
    duo: duoCallIds.has(row.id),
    tracksAnswers: tracked.has(row.id)
  });

  const linesOf = (callId: string) => reader.lines.filter((line) => line.callSessionId === callId);
  const participatedCallIds = new Set(
    nonOutgoingCalls.filter((call) => answeredCallRoster(linesOf(call.id), rosterCall(call)).length > 0).map((call) => call.id)
  );

  const participantsByCall = await resolveGroupCallParticipants(prisma, groupCalls.map(rosterCall), userId);

  const items = page.map((row) =>
    buildCallHistoryItem(
      row as CallHistoryRow,
      userId,
      row.conversation.type === 'direct' ? peerByConv.get(row.conversationId) ?? null : null,
      participatedCallIds.has(row.id),
      participantsByCall.get(row.id) ?? []
    )
  );

  return { items, hasMore, nextCursor };
}

const mayReadCall = async (
  prisma: PrismaClient,
  userId: string,
  call: { readonly id: string; readonly conversationId: string; readonly invitedUserIds: readonly string[] | null }
): Promise<boolean> => {
  if ((call.invitedUserIds ?? []).includes(userId)) return true;
  const membership = await prisma.participant.findFirst({
    where: { conversationId: call.conversationId, userId, isActive: true },
    select: { id: true }
  });
  if (membership !== null) return true;
  const line = await prisma.callParticipant.findFirst({
    where: { callSessionId: call.id, participantId: { in: await accountParticipantIds(prisma, userId) } },
    select: { id: true }
  });
  return line !== null;
};

/**
 * Efface UN appel du journal de `userId` — pour lui seul. `not-found` quand
 * il ne peut pas le lire (`journalAccess` ; même réponse qu'un id inexistant :
 * on ne confirme pas l'existence d'un appel étranger).
 */
export async function hideCallFromHistory(
  prisma: PrismaClient,
  userId: string,
  callId: string
): Promise<'hidden' | 'not-found'> {
  const call = await prisma.callSession.findUnique({
    where: { id: callId },
    select: { conversationId: true, invitedUserIds: true, hiddenForUserIds: true }
  });
  if (call === null || !(await mayReadCall(prisma, userId, { ...call, id: callId }))) return 'not-found';
  if (call.hiddenForUserIds.includes(userId)) return 'hidden';
  await prisma.callSession.update({ where: { id: callId }, data: { hiddenForUserIds: { push: userId } } });
  return 'hidden';
}

/** Vide le journal de `userId` — pour lui seul — et rend le nombre d'appels effacés. */
export async function clearCallHistory(prisma: PrismaClient, userId: string): Promise<number> {
  const windowStart = new Date(Date.now() - CALL_HISTORY_WINDOW_MS);
  const reader = await readerCalls(prisma, userId, windowStart);
  if (readsNoCall(reader)) return 0;
  const result = await prisma.callSession.updateMany({
    where: await journalScope(prisma, userId, windowStart, reader),
    data: { hiddenForUserIds: { push: userId } }
  });
  return result.count;
}
