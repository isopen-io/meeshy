import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import type { ReadStatusUpdatedEventData } from '@meeshy/shared/types/socketio-events/message';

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
 * miens ne comptent pas : d'où l'unité d'écart admise.
 *
 * Le PAIR qui acquitte, lui, a lu ou reçu au moins une fois tout ce qui précède :
 * le dernier message peut être le sien, que personne n'a lu, et son accusé vaut
 * quand même pour les miens. Sans décompte (`totalMembers` nul), c'est le chemin
 * d'erreur de la passerelle : il a acquitté, et rien ne dit quoi. Miroir iOS :
 * `ReadStatusReceipt.leavesOlderBehind` et `LiveReceiptsContinuity.heard`.
 */
function leavesOlderBehind({ summary, type, userId, participantId }: ReadStatusUpdatedEventData, messages: readonly Message[], viewerId: string): boolean {
  const byPeer = (userId ?? participantId) !== viewerId;
  if (summary.totalMembers <= 0) return byPeer;
  const settled = messages.filter((message) => !isUnconfirmedLocalMessage(message));
  const described = summary.messageId === undefined ? latestOf(settled) : settled.find(({ id }) => id === summary.messageId);
  const horizon = described === undefined ? Number.POSITIVE_INFINITY : timeOf(described.createdAt);
  const mineBefore = latestOf(
    settled.filter((message) => isMineOf(message, viewerId) && message.deletedAt == null && message.id !== described?.id && timeOf(message.createdAt) <= horizon),
  );
  if (mineBefore === undefined) return false;
  const mayCountMe = described !== undefined && isMineOf(described, viewerId) ? 0 : 1;
  return (
    mineBefore.readCount < Math.max(summary.readCount - mayCountMe, byPeer && type === 'read' ? 1 : 0) ||
    mineBefore.deliveredCount < Math.max(summary.deliveredCount - mayCountMe, byPeer ? 1 : 0)
  );
}

const textOf = (payload: unknown, field: 'conversationId' | 'category'): string | null => {
  const text = typeof payload === 'object' && payload !== null ? (payload as Readonly<Record<string, unknown>>)[field] : undefined;
  return typeof text === 'string' ? text : null;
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
    if (leavesOlderBehind(payload, messages, params.viewerId())) receiptsMissed(queryClient, payload.conversationId);
  };
  const onMembership = (payload: unknown): void => {
    const conversationId = textOf(payload, 'conversationId');
    if (conversationId !== null) receiptsMissed(queryClient, conversationId);
  };
  /* Taire ses accusés, c'est ne plus voir ceux des autres (#25120) : la passerelle recompte tous mes fils sans qu'aucun
     accusé ne parte. L'annonce vient de ce réglage-ci comme de mes autres appareils. */
  const onPreferences = (payload: unknown): void => {
    if (textOf(payload, 'category') === 'privacy') receiptsReturned(queryClient);
  };
  const listeners = [
    [SERVER_EVENTS.AUTHENTICATED, onAuthenticated],
    ['disconnect', onDisconnect],
    [SERVER_EVENTS.READ_STATUS_UPDATED, onReadStatus],
    ...MEMBERSHIP_EVENTS.map((event) => [event, onMembership] as const),
    [SERVER_EVENTS.USER_PREFERENCES_UPDATED, onPreferences],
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
