import '@/styles/message-translation.css';

import { useContext, useMemo } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import type { Message } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translationRequestStore, type TranslationRequests } from '@/lib/translation/request-store';
import { spokenLanguageName } from '@/lib/view/language-name';
import { servedMessageLanguage } from '@/lib/view/message';
import { MessageTranslationContext, messageTranslationAction, type MessageTranslationHost } from '@/lib/view/message-translation';

import { MeeshyTranslationMark } from './kit/meeshy-translation-mark';

export type MessageTranslation = {
  /** `null` : l'hôte ne fait que lire. Il dit qu'un texte est traduit, sans offrir de geste. */
  readonly host: MessageTranslationHost | null;
  readonly action: Exclude<ReturnType<typeof messageTranslationAction>, { readonly action: 'none' }>;
};

const runningOf = (entries: TranslationRequests['entries'], message: Message): string =>
  Object.values(entries)
    .filter(({ request, place }) => (place?.kind === 'message' ? place.messageId === message.id : request.target.id === message.id) && (request.state === 'pending' || request.state === 'running'))
    .map(({ request }) => request.targetLanguage)
    .join(' ');

/** L'action de traduction d'une rangée, ou `null` : rien à offrir, ou contenu protégé. */
export function useMessageTranslation(params: { readonly message: Message; readonly chosen: string | undefined; readonly languages: readonly string[]; readonly isProtected: boolean }): MessageTranslation | null {
  const { message, chosen, languages, isProtected } = params;
  const host = useContext(MessageTranslationContext);
  const running = useStore(translationRequestStore.store, (state) => runningOf(state.entries, message));
  return useMemo(() => {
    if (isProtected) return null;
    if (host === null) {
      const isOriginal = isSameLanguage(servedMessageLanguage({ message, chosen, languages }), message.originalLanguage);
      return isOriginal ? null : { host, action: { action: 'show-original' } };
    }
    const requests = running === '' ? [] : running.split(' ').map((targetLanguage) => ({ targetLanguage, state: 'running' as const }));
    const action = messageTranslationAction({ message, settings: host, chosen, requests, canRequest: host.canRequest(message) });
    return action.action === 'none' ? null : { host, action };
  }, [host, message, chosen, languages, isProtected, running]);
}

/**
 * « VOIR EN FRANÇAIS » / « VOIR L'ORIGINAL » (#26314) — la marque du kit (K51)
 * sous un message. Un toucher montre l'autre version ; un appui long ouvre la
 * feuille. `members` : la suite de messages dont cette rangée porte l'action.
 */
export function MessageTranslationMark({ translation, message, members }: { readonly translation: MessageTranslation; readonly message: Message; readonly members?: readonly string[] | undefined }) {
  const { host, action } = translation;
  const language = currentInterfaceLanguage();
  const isShowingOriginal = action.action === 'translate';
  const isPending = action.action === 'translate' && action.state === 'pending';
  const words = {
    translated: translate(language, 'translation.action.translated'),
    original: translate(language, 'translation.action.source'),
    showOriginal: translate(language, 'translation.action.original'),
    showTranslation:
      action.action !== 'translate' ? '' : isPending ? translate(language, 'translation.action.pending') : translate(language, 'translation.action.see', { language: spokenLanguageName(action.language) }),
  };
  return (
    <MeeshyTranslationMark
      className="message-translation"
      isShowingOriginal={isShowingOriginal}
      words={words}
      isPending={isPending}
      {...(host === null
        ? {}
        : {
            onToggle: () => host.show(message, action.action === 'translate' ? action.language : message.originalLanguage, members),
            onExplore: () => host.explore(message.id),
          })}
    />
  );
}
