import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import type { ReadStatusSummary } from '@meeshy/shared/types/socketio-events/message';

import type { SocketClient } from '@/lib/net/socket';
import { isMineOf } from '@/lib/view/message';

import type { LiveCoverage } from './live-coverage';
import { receiptsConnected, receiptsInterrupted, receiptsMissed, receiptsReturned } from './live-receipts';
import { isUnconfirmedLocalMessage, messagesQueryKey } from './messages';
import { timeOf, type MessagesInfiniteData } from './messages-pages';
import { isReadStatusUpdated } from './realtime-apply';
import type { Message } from './types';

const latestOf = (messages: readonly Message[]): Message | undefined =>
  messages.reduce<Message | undefined>((latest, one) => (latest === undefined || timeOf(one.createdAt) >= timeOf(latest.createdAt) ? one : latest), undefined);

/**
 * CE RÉSUMÉ COMPTE-T-IL PLUS DE MONDE QUE MON MESSAGE D'AVANT ? Un lecteur qui
 * ne déclare pas ce qu'il a lu fait partir un seul résumé, celui du dernier
 * message : qui a lu celui-ci a pourtant lu ceux d'avant. L'écart dit que leurs
 * accusés ne sont pas arrivés. Un message du pair compte MA lecture, que les
 * miens ne comptent pas : d'où l'unité d'écart admise. Miroir iOS
 * `ReadStatusReceipt.leavesOlderBehind`.
 */
function leavesOlderBehind(summary: ReadStatusSummary, messages: readonly Message[], viewerId: string): boolean {
  if (summary.totalMembers <= 0) return false;
  const settled = messages.filter((message) => !isUnconfirmedLocalMessage(message));
  const described = summary.messageId === undefined ? latestOf(settled) : settled.find(({ id }) => id === summary.messageId);
  const horizon = described === undefined ? Number.POSITIVE_INFINITY : timeOf(described.createdAt);
  const mineBefore = latestOf(
    settled.filter((message) => isMineOf(message, viewerId) && message.deletedAt == null && message.id !== described?.id && timeOf(message.createdAt) <= horizon),
  );
  if (mineBefore === undefined) return false;
  const mayCountMe = described !== undefined && isMineOf(described, viewerId) ? 0 : 1;
  return mineBefore.readCount < summary.readCount - mayCountMe || mineBefore.deliveredCount < summary.deliveredCount - mayCountMe;
}

const conversationOf = (payload: unknown): string | null => {
  const conversationId = typeof payload === 'object' && payload !== null ? (payload as Readonly<Record<string, unknown>>).conversationId : undefined;
  return typeof conversationId === 'string' ? conversationId : null;
};

/** Ils changent `recipientCount` sans qu'aucun accusé ne parte. */
const MEMBERSHIP_EVENTS = [
  SERVER_EVENTS.CONVERSATION_PARTICIPANT_JOINED,
  SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT,
  SERVER_EVENTS.CONVERSATION_PARTICIPANT_BANNED,
  SERVER_EVENTS.CONVERSATION_PARTICIPANT_UNBANNED,
] as const;

/**
 * **CE QUE LA SOCKET SAIT DES ACCUSÉS, DIT À LA LECTURE DES FILS** (#26651) —
 * la couverture du temps réel, dont chaque coupure, connexion et retour rompt
 * ou rouvre la continuité de `live-receipts.ts`. Se branche AVANT le rattrapage
 * de l'authentification : la relecture qu'il lance compte pour la connexion qui
 * s'ouvre.
 */
export function withLiveReceipts(
  coverage: LiveCoverage,
  params: { readonly socket: SocketClient; readonly queryClient: QueryClient; readonly viewerId: () => string },
): LiveCoverage {
  const { socket, queryClient } = params;
  const onAuthenticated = (): void => receiptsConnected(queryClient);
  const onDisconnect = (): void => receiptsInterrupted(queryClient);
  const onReadStatus = (payload: unknown): void => {
    if (!isReadStatusUpdated(payload)) return;
    const data = queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(payload.conversationId));
    const messages = Array.isArray(data?.pages) ? data.pages.flatMap((page) => page.messages) : [];
    if (leavesOlderBehind(payload.summary, messages, params.viewerId())) receiptsMissed(queryClient, payload.conversationId);
  };
  const onMembership = (payload: unknown): void => {
    const conversationId = conversationOf(payload);
    if (conversationId !== null) receiptsMissed(queryClient, conversationId);
  };
  const listeners = [
    [SERVER_EVENTS.AUTHENTICATED, onAuthenticated],
    ['disconnect', onDisconnect],
    [SERVER_EVENTS.READ_STATUS_UPDATED, onReadStatus],
    ...MEMBERSHIP_EVENTS.map((event) => [event, onMembership] as const),
  ] as const;
  listeners.forEach(([event, listener]) => socket.on<unknown>(event, listener));

  return {
    ...coverage,
    returning: () => {
      receiptsReturned(queryClient);
      coverage.returning();
    },
    dispose: () => {
      listeners.forEach(([event, listener]) => socket.off<unknown>(event, listener));
      receiptsInterrupted(queryClient);
      coverage.dispose();
    },
  };
}
