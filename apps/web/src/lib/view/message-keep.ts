import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import type { PollViewerResults } from '@meeshy/shared/types/poll';
import type { QueryClient } from '@tanstack/react-query';

import { conversationQueryKey, findCachedConversation } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { findCachedThreadMessage } from '@/lib/api/messages';
import { decodePollResults, pollQueryKey } from '@/lib/api/polls';
import { prismFor } from '@/lib/api/prism';
import type { Conversation, Message } from '@/lib/api/types';
import { isEndToEndMode } from '@/lib/end-to-end-regime-ledger';
import { keptFactsOf, keptRefusalOf, offersWholeMessage, type KernelKeptRefusal } from '@/lib/kernel/kernel-kept-gate';
import type { KernelKeptSource } from '@/lib/kernel/kernel-kept-source';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { translationChoiceStore } from '@/lib/translation/choices';
import { isMessagePiecesCatalogLoaded } from '@/lib/i18n-message-pieces-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { titleOf } from './conversation';
import { menuRegimeKnown, menuViewerOf, type ActionScope } from './message-action-scope';

/** Ce que le fil remet pour garder l'un de ses messages entier (#26055). */
export type KeepThread = {
  readonly client: QueryClient;
  readonly transport: { readonly request: <T>(request: HttpRequest) => Promise<ApiResult<T>> };
  readonly conversationId: string;
  readonly scope: ActionScope;
  /** Le message tel que le fil le montre maintenant. */
  readonly messageOf: (messageId: string) => Message | undefined;
  readonly failedOf: (messageId: string) => boolean;
  /** Les langues que ce fil montre ; celle que le lecteur a choisie sur une bulle passe devant. */
  readonly readerLanguages: readonly string[];
};

const cachedConversationOf = ({ client, conversationId }: KeepThread): Conversation | undefined =>
  client.getQueryData<Conversation>(conversationQueryKey(conversationId)) ?? findCachedConversation(client, conversationId);

/** La personne lit-elle encore ce fil ? Quitté ou retiré, sa conversation n'est plus en cache, ou le dit. */
function stillReads(thread: KeepThread): boolean {
  const conversation = cachedConversationOf(thread);
  const { id, isAnonymous, platformRole } = thread.scope.viewer;
  return menuViewerOf({ viewer: { id, isAnonymous }, participants: conversation?.participants, conversation, platformRole }).isActiveMember;
}

const refusalOf = (thread: KeepThread, message: Message | undefined, hasAccess: boolean): KernelKeptRefusal | null =>
  keptRefusalOf(keptFactsOf(message, { hasAccess, failed: message !== undefined && thread.failedOf(message.id), now: Date.now() }));

/** L'entrée du menu. Un régime de chiffrement pas encore lu ne dit pas ce qu'on garderait : rien ne s'offre. */
export const keepsWhole = (thread: KeepThread, messageId: string): boolean =>
  menuRegimeKnown(thread.scope.conversation) && offersWholeMessage(refusalOf(thread, thread.messageOf(messageId), thread.scope.viewer.isActiveMember));

/** « Ajouter au Kernel » sur ce message ; `null` : il ne se garde pas. */
export function messageKeepOf(thread: KeepThread, announce: (message: string) => void, messageId: string): (() => void) | null {
  const message = thread.messageOf(messageId);
  if (message === undefined || !isMessagePiecesCatalogLoaded(currentInterfaceLanguage()) || !keepsWhole(thread, messageId)) return null;
  return () => kernelOffer.keep({ message: keptSourceOf(thread, message, Date.now()) }, announce);
}

/** Les réponses d'un sondage, par la route que lit sa carte. */
async function readPollOf({ transport, conversationId }: KeepThread, messageId: string, signal: AbortSignal): Promise<PollViewerResults | KernelProblem> {
  const answer = await transport.request<unknown>({ method: 'GET', path: conversationsEndpoints.byIdMessagesByMessageIdPoll(conversationId, messageId), signal });
  if (!answer.ok) return answer.status === 0 ? 'offline' : 'generic';
  return decodePollResults(answer.data) ?? 'generic';
}

/** Tout ce que l'écran sait du message, figé au geste ; le portillon, lui, relira le cache, même le fil quitté. */
export function keptSourceOf(thread: KeepThread, message: Message, keptAtMs: number): KernelKeptSource {
  const { client, conversationId, scope } = thread;
  const conversation = cachedConversationOf(thread);
  const { sender } = message;
  return {
    message,
    quoted: message.replyToId === undefined ? undefined : thread.messageOf(message.replyToId),
    poll: client.getQueryData<PollViewerResults | null>(pollQueryKey(conversationId, message.id)) ?? undefined,
    readPoll: (signal) => readPollOf(thread, message.id, signal),
    authorName: sender?.displayName ?? sender?.user?.username ?? '',
    conversationTitle: conversation === undefined ? '' : titleOf(conversation, scope.viewer.id),
    conversationType: conversation?.type,
    wasE2EE: isEndToEndMode(scope.conversation.encryptionMode),
    languages: prismFor({ readerLanguages: thread.readerLanguages, displayLanguage: translationChoiceStore.getState().byContent.get(message.id) }),
    keptAtMs,
    recheck: () => refusalOf(thread, findCachedThreadMessage(client, conversationId, message.id), stillReads(thread)),
  };
}
