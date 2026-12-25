import type { ReactNode } from 'react';

import { MessageTranslationContext, type MessageTranslationHost } from '@/lib/view/message-translation';

export type TranslationGesture = readonly ['show', string, string, readonly string[] | undefined] | readonly ['explore', string] | readonly ['setting', string];

/** Un fil lu par quelqu'un dont l'interface est en français, qui a du réseau et peut demander une traduction. */
export function translationHostOf(journal: TranslationGesture[] = [], over: Partial<MessageTranslationHost> = {}): MessageTranslationHost {
  return {
    interfaceLanguage: 'fr',
    readerLanguages: ['fr'],
    canRequest: () => true,
    isOnline: true,
    show: (message, language, members) => void journal.push(['show', message.id, language, members]),
    explore: (messageId) => void journal.push(['explore', messageId]),
    hasAccount: true,
    setConversationDisplay: (display) => void journal.push(['setting', display]),
    ...over,
  };
}

export const WithTranslation = ({ host = translationHostOf(), children }: { readonly host?: MessageTranslationHost; readonly children: ReactNode }) => (
  <MessageTranslationContext.Provider value={host}>{children}</MessageTranslationContext.Provider>
);
