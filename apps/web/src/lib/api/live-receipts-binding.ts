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

/** Un invité n'a pas de compte : sa participation le nomme. */
const readerOf = ({ userId, participantId }: ReadStatusUpdatedEventData): string => userId ?? participantId;

const isReadByAll = ({ readCount, recipientCount }: Message): boolean => (recipientCount ?? 0) > 0 && readCount >= (recipientCount ?? 0);

type HeardReceipt = {
  readonly receipt: ReadStatusUpdatedEventData;
  readonly messages: readonly Message[];
  readonly viewerId: string;
  /** Jusqu'où la socket a déjà dit que ce lecteur a lu ce fil (instant du message nommé). */
  readonly readUpTo: number | undefined;
};

/**
 * CE RÉSUMÉ LAISSE-T-IL DERRIÈRE LUI UN ACCUSÉ DE MON MESSAGE D'AVANT ? Un
 * lecteur qui ne déclare pas ce qu'il a lu fait partir un seul résumé, celui du
 * dernier message : qui a lu celui-ci a pourtant lu ceux d'avant.
 *
 * Deux preuves. LE COMPTE : le résumé compte plus de monde que mon message
 * d'avant. Un message du pair compte MA lecture, que les miens ne comptent pas :
 * d'où l'unité d'écart admise. LE LECTEUR : à nombre égal, ce ne sont pas
 * forcément les mêmes personnes (Bob a lu l'un, Carole vient de lire l'autre).
 * Tant que mon message n'est pas lu par tous, un pair qui lit au-delà y manque,
 * sauf si la socket l'a déjà annoncé jusque-là. Chaque lecteur ne coûte donc
 * qu'une relecture, la première fois qu'on l'entend.
 *
 * Sans décompte (`totalMembers` nul), c'est le chemin d'erreur de la passerelle :
 * le pair a acquitté, et rien ne dit quoi.
 */
function leavesOlderBehind({ receipt, messages, viewerId, readUpTo }: HeardReceipt, described: Message | undefined): boolean {
  const { summary, type } = receipt;
  const byPeer = readerOf(receipt) !== viewerId;
  if (summary.totalMembers <= 0) return byPeer;
  const horizon = described === undefined ? Number.POSITIVE_INFINITY : timeOf(described.createdAt);
  const mineBefore = latestOf(
    messages.filter((message) => isMineOf(message, viewerId) && message.deletedAt == null && message.id !== described?.id && timeOf(message.createdAt) <= horizon),
  );
  if (mineBefore === undefined) return false;
  const mayCountMe = described !== undefined && isMineOf(described, viewerId) ? 0 : 1;
  if (mineBefore.readCount < summary.readCount - mayCountMe) return true;
  if (mineBefore.deliveredCount < Math.max(summary.deliveredCount - mayCountMe, byPeer ? 1 : 0)) return true;
  return byPeer && type === 'read' && !isReadByAll(mineBefore) && (readUpTo === undefined || readUpTo < timeOf(mineBefore.createdAt));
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
  /** Par fil et par lecteur. Une coupure n'y change rien : le fil se relit alors en entier, donc compté. */
  const readUpTo = new Map<string, number>();
  const onAuthenticated = (): void => receiptsConnected(queryClient);
  const onDisconnect = (): void => receiptsInterrupted(queryClient);
  const onReadStatus = (payload: unknown): void => {
    if (!isReadStatusUpdated(payload)) return;
    const { conversationId, summary, type } = payload;
    const data = queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId));
    const messages = Array.isArray(data?.pages) ? data.pages.flatMap((page) => page.messages).filter((message) => !isUnconfirmedLocalMessage(message)) : [];
    const described = summary.messageId === undefined ? latestOf(messages) : messages.find(({ id }) => id === summary.messageId);
    const reader = `${conversationId} ${readerOf(payload)}`;
    const heard = readUpTo.get(reader);
    if (leavesOlderBehind({ receipt: payload, messages, viewerId: params.viewerId(), readUpTo: heard }, described)) receiptsMissed(queryClient, conversationId);
    /* Un lecteur qui n'a lu qu'une partie du fil fait nommer le dernier message sans y être compté : seul un compte qui
       monte prouve qu'il est allé jusque-là. Cet écouteur passe avant celui qui pose le compte sur la rangée. */
    if (type === 'read' && described !== undefined && summary.readCount > described.readCount) {
      readUpTo.set(reader, Math.max(heard ?? 0, timeOf(described.createdAt)));
    }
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
