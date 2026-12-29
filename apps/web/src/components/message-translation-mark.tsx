import '@/styles/message-translation.css';

import { useContext, useMemo, useRef } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { translationEntriesForContent, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';
import type { ShownTranslationAction } from '@meeshy/shared/utils/translation-suite';

import type { Message } from '@/lib/api/types';
import { sameItems } from '@/lib/grouping';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translationChoiceStore } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { servedMessageLanguage } from '@/lib/view/message';
import { MessageTranslationContext, messageTranslationAction, type MessageTranslationHost } from '@/lib/view/message-translation';
import { translationMarkFlag, translationMarkOf, translationMarkTap } from '@/lib/view/translation-mark-words';
import { isOfferedByVoiceFlags, listensToVersion } from '@/lib/view/voice-version';

import { MeeshyTranslationMark } from './kit/meeshy-translation-mark';

export type MessageTranslation = {
  /** `null` : l'hôte ne fait que lire. Il dit qu'un texte est traduit, sans offrir de geste. */
  readonly host: MessageTranslationHost | null;
  readonly action: ShownTranslationAction;
  /** L'action est celle d'un AUTRE membre de la suite, dont la demande court, attend ou a échoué (#26433). */
  readonly about?: Message | undefined;
  /** La version choisie sur le message dont parle la marque. */
  readonly chosen?: string | undefined;
  /** Ce que le geste donne s'écoute (#26429). */
  readonly listens?: boolean | undefined;
};

/**
 * Les demandes de CETTE rangée, à l'identique tant qu'aucune ne change : le registre en garde deux cents,
 * et une rangée ne se rend à nouveau que pour les siennes.
 */
function useMessageRequests(message: Message): readonly TranslationEntry[] {
  const kept = useRef<readonly TranslationEntry[]>([]);
  return useStore(translationRequestStore.store, (state) => {
    const next = translationEntriesForContent(state.entries, message);
    if (!sameItems(kept.current, next)) kept.current = next;
    return kept.current;
  });
}

/**
 * L'action de traduction d'une rangée, ou `null` : rien à offrir, contenu protégé, ou un vocal dont le lecteur offre déjà
 * la langue par ses drapeaux. `about` : le membre de la suite dont sa marque parle à sa place. `isFullscreen` : le plein
 * écran d'un vocal n'a pas ces drapeaux.
 */
export function useMessageTranslation(params: {
  readonly message: Message;
  readonly chosen: string | undefined;
  readonly languages: readonly string[];
  readonly isProtected: boolean;
  readonly about?: Message | undefined;
  readonly isFullscreen?: boolean;
}): MessageTranslation | null {
  const { about, languages, isProtected, isFullscreen = false } = params;
  const message = about ?? params.message;
  const chosen = about === undefined ? params.chosen : translationChoiceStore.getState().byContent.get(about.id);
  const host = useContext(MessageTranslationContext);
  const requests = useMessageRequests(message);
  return useMemo(() => {
    if (isProtected) return null;
    if (host === null) {
      const isOriginal = isSameLanguage(servedMessageLanguage({ message, chosen, languages }), message.originalLanguage);
      if (isOriginal) return null;
      const action = { action: 'show-original' } as const;
      return { host, about, chosen, action, listens: listensToVersion({ message, action, chosen, languages }) };
    }
    const action = messageTranslationAction({ message, settings: host, chosen, requests, canRequest: host.canRequest(message), isOnline: host.isOnline });
    if (action.action === 'none' || (!isFullscreen && isOfferedByVoiceFlags({ message, action, chosen, languages }))) return null;
    return { host, about, chosen, action, listens: listensToVersion({ message, action, chosen, languages }) };
  }, [host, about, message, chosen, languages, isProtected, isFullscreen, requests]);
}

/**
 * LE DRAPEAU SOUS UN MESSAGE (#26314, #26779) — la marque du kit (K51), qui
 * montre la langue que le toucher donne et ce qu'il advient d'une demande
 * (#26426) ; son nom reste la phrase, « Voir en français ». Un
 * toucher montre l'autre version, relance un échec ou ouvre la feuille d'une
 * langue indisponible ; un appui long ouvre la feuille. `members` : la suite
 * de messages dont cette rangée porte l'action. Une marque qui parle d'un autre
 * membre n'agit que sur lui (#26433). `onMedia` : au plein écran d'un vocal,
 * hors du fil, elle garde sa phrase.
 */
export function MessageTranslationMark({
  translation,
  message,
  members,
  onMedia = false,
}: {
  readonly translation: MessageTranslation;
  readonly message: Message;
  readonly members?: readonly string[] | undefined;
  readonly onMedia?: boolean;
}) {
  const { host, action, about, chosen, listens } = translation;
  const subject = about ?? message;
  const tap = translationMarkTap(action);
  return (
    <MeeshyTranslationMark
      className={`message-translation${onMedia ? ' translation-on-brand' : ''}`}
      {...translationMarkOf(currentInterfaceLanguage(), action, chosen, listens)}
      {...(host === null
        ? {}
        : {
            onToggle: () => {
              if (tap.does === 'explore') return host.explore(subject.id);
              if (tap.does === 'show') host.show(subject, tap.language ?? subject.originalLanguage, about === undefined ? members : undefined);
            },
            onExplore: () => host.explore(subject.id),
            ...(onMedia ? {} : { flag: translationMarkFlag(action, subject.originalLanguage) }),
          })}
    />
  );
}
