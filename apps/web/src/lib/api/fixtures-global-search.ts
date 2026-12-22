import type { MessageSearchHit } from '@meeshy/shared/types/global-search';

import { CONVERSATIONS, MESSAGES } from './fixtures';
import { FEED_POSTS } from './fixtures-feed';
import type { MessageSearchResults, PostSearchResults } from './global-search';
import type { Message } from './types';

/**
 * LA RECHERCHE GÉNÉRALE EN FIXTURES (#25825) — les messages du fil de démonstration
 * et les posts du fil, trouvés par le texte servi au lecteur (français, comme le
 * reste des fixtures). Sans elle, les onglets « Messages » et « Posts » de la
 * recherche ne montraient jamais de résultat hors passerelle, et la garde de
 * verbosité ne pouvait pas les mesurer.
 */

const READER_LANGUAGE = 'fr';

const folded = (text: string): string => text.toLocaleLowerCase(READER_LANGUAGE);

const servedOf = (message: Message): { readonly content: string; readonly servedLanguage: string | null } => {
  const translated = message.translations?.find((candidate) => candidate.targetLanguage === READER_LANGUAGE);
  return translated === undefined || message.originalLanguage === READER_LANGUAGE
    ? { content: message.content, servedLanguage: null }
    : { content: translated.translatedContent, servedLanguage: READER_LANGUAGE };
};

const hitOf = (message: Message): MessageSearchHit | null => {
  const conversation = CONVERSATIONS.find((candidate) => candidate.id === message.conversationId);
  if (conversation === undefined) return null;
  const sender = message.sender;
  return {
    id: message.id,
    conversationId: conversation.id,
    createdAt: new Date(message.createdAt).toISOString(),
    messageType: message.messageType ?? 'text',
    ...servedOf(message),
    originalContent: message.content,
    originalLanguage: message.originalLanguage ?? null,
    sender:
      sender === undefined
        ? null
        : { id: sender.id, userId: sender.userId ?? null, displayName: sender.displayName, username: sender.user?.username ?? null, avatar: sender.avatar ?? null },
    conversation: { id: conversation.id, identifier: conversation.identifier ?? null, type: conversation.type, title: conversation.title ?? '', avatar: conversation.avatar ?? null },
    isBlurred: false,
    match: 'content',
    transcript: null,
  };
};

export function fixtureSearchMessages(query: string): MessageSearchResults {
  const needle = folded(query.trim());
  const hits = MESSAGES.flatMap((message) => {
    const hit = hitOf(message);
    return hit !== null && hit.content !== '' && folded(hit.content).includes(needle) ? [hit] : [];
  });
  return { hits, nextCursor: null };
}

export function fixtureSearchPosts(query: string): PostSearchResults {
  const needle = folded(query.trim());
  return { posts: FEED_POSTS.filter((post) => folded(post.content ?? '').includes(needle)), nextCursor: null };
}
