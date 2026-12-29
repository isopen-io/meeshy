import { useEffect, useMemo } from 'react';
import { useStore } from 'zustand/react';

import { getLanguagesWithTranslation } from '@meeshy/shared/utils/languages';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';
import { translationEntriesForContent } from '@meeshy/shared/utils/translation-request-ledger';
import { resolveTranslationSheet, type TranslationTranscriptState } from '@meeshy/shared/utils/translation-sheet';

import { apiDeps } from '@/lib/api/deps';
import { readMessageLanguages } from '@/lib/api/message-languages';
import { appQueryClient } from '@/lib/api/query-client';
import type { Message } from '@/lib/api/types';
import { OPUS_MT_LANGUAGES } from '@/lib/device-translation/opus-mt-routes';
import { interfaceLanguageOf } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { translationChoiceStore } from '@/lib/translation/choices';
import { standingLanguage } from '@/lib/translation/standing-language';
import { writeConversationTranslationDisplay } from '@/lib/translation/conversation-setting';
import { translationRequestStore } from '@/lib/translation/request-store';
import { reportIncorrectTranslation } from '@/lib/translation/quality';
import { closeTranslationSheet } from '@/lib/translation/sheet-opener';
import { spokenLanguageName } from '@/lib/view/language-name';
import { displayPrism } from '@/lib/view/display-prism';
import { useIsAccountDisplayRead } from '@/lib/view/use-display-languages';
import { knownTranslationLanguagesOf, servedMessageLanguage, translatedLanguagesOf } from '@/lib/view/message';
import { transcribablePieceOf } from '@/lib/view/message-actions';
import { mayHaveOtherLanguages, messageCarriesVoice, readMessage, translatedKindOf, type MessageTranslationHost } from '@/lib/view/message-translation';
import { useTranslationSheetWords } from '@/lib/view/translation-sheet-words';

import { MeeshyTranslationSheet } from './kit/meeshy-translation-sheet';

const SERVER_LANGUAGES: readonly string[] = getLanguagesWithTranslation().map(({ code }) => code);

/** Rien à demander, sans refus à expliquer : la feuille ne propose que ce qui est déjà là. */
const ONLY_WHAT_IS_THERE: TranslationEngineDecision = { use: 'available' };

const transcriptOf = (message: Message): TranslationTranscriptState => (!messageCarriesVoice(message) ? 'none' : transcribablePieceOf(message) === null ? 'ready' : 'absent');

/**
 * LA FEUILLE DE TRADUCTION D'UN MESSAGE (#26314) — la feuille du kit (K58),
 * nourrie par ce que ce message a, ce qui est en route et ce que ce lecteur
 * peut demander. Un message que le serveur lit part à Meeshy et la feuille le
 * dit ; un message chiffré de bout en bout ne se traduit que sur l'appareil.
 */
export function MessageTranslationSheet({
  message,
  conversationId,
  host,
  encryptionMode,
  onTranscribe,
}: {
  readonly message: Message;
  readonly conversationId: string;
  readonly host: MessageTranslationHost;
  readonly encryptionMode: string | null;
  readonly onTranscribe: () => void;
}) {
  const language = interfaceLanguageOf(host.interfaceLanguage) ?? 'fr';
  const words = useTranslationSheetWords(language);
  const isOnline = useOnline();
  const isAccountRead = useIsAccountDisplayRead();
  const chosen = useStore(translationChoiceStore, (state) => state.byContent.get(message.id));
  const entries = useStore(translationRequestStore.store, (state) => state.entries);

  /* Le fil ne tient que les langues du lecteur : les autres se lisent à l'ouverture, ou au retour du réseau (#26651). Une
     passerelle qui les nomme avec le message n'a rien à relire : la version choisie se lit au geste (#26684). */
  const messageId = message.id;
  const readsOthers = isOnline && message.availableLanguages === undefined && mayHaveOtherLanguages(conversationId, message);
  useEffect(() => {
    if (!readsOthers) return undefined;
    const reading = new AbortController();
    void readMessageLanguages({ queryClient: appQueryClient, transport: apiDeps.transport, conversationId, messageId, signal: reading.signal });
    return () => reading.abort();
  }, [readsOthers, conversationId, messageId]);

  const { sheet, reported } = useMemo(() => {
    /* Hors ligne, seules les versions tenues par cet appareil peuvent s'afficher (#26684). */
    const available = isOnline ? knownTranslationLanguagesOf(message) : translatedLanguagesOf(message);
    const displayed = servedMessageLanguage({ message, chosen: standingLanguage(readMessage(message), chosen, entries), languages: displayPrism(host) });
    const requests = translationEntriesForContent(entries, message).map(({ request }) => request);
    const serverReads = sharedTranslationServerReadsMessage({
      conversationEncryptionMode: encryptionMode,
      messageIsEncrypted: message.isEncrypted,
      messageEncryptionMode: message.encryptionMode,
    });
    const canRequest = host.canRequest(message);
    const engine =
      serverReads && !canRequest
        ? ONLY_WHAT_IS_THERE
        : resolveTranslationEngine({
            available: false,
            automatic: false,
            encryptionMode: serverReads ? null : 'e2ee',
            isProtected: !isOpenToTranslation(message),
            isDeleted: message.deletedAt != null,
            /* En clair, une traduction de l'appareil se partage aux autres membres : la feuille ne promet donc pas « rien n'est envoyé ». */
            device: serverReads ? 'unsupported' : canRequest ? 'ready' : 'unsupported',
            isOnline,
          });
    const isTranslated = !isSameLanguage(displayed, message.originalLanguage);
    const sheet = resolveTranslationSheet({
      originalLanguage: message.originalLanguage,
      displayedLanguage: isTranslated ? displayed : null,
      availableLanguages: available,
      requests,
      interfaceLanguage: host.interfaceLanguage,
      profileLanguages: host.readerLanguages,
      supportedLanguages: serverReads ? SERVER_LANGUAGES : OPUS_MT_LANGUAGES,
      engine,
      transcript: transcriptOf(message),
      setting: isAccountRead ? { scope: 'conversation', hasAccount: host.hasAccount, conversationDisplay: host.conversationDisplay, accountDisplay: host.accountDisplay } : null,
    });
    const mayReport = isTranslated && serverReads && isOpenToTranslation(message);
    return { sheet, reported: mayReport ? { contentId: message.id, kind: translatedKindOf(message), originalLanguage: message.originalLanguage, language: displayed } : null };
  }, [message, chosen, entries, host, encryptionMode, isOnline, isAccountRead]);

  if (words === null) return null;
  const { setting } = sheet;
  const pick = (next: string): void => host.show(message, next);
  return (
    <MeeshyTranslationSheet
      open
      onDismiss={() => closeTranslationSheet()}
      sheet={sheet}
      words={words}
      languageName={spokenLanguageName}
      onDisplay={(next) => {
        pick(next ?? message.originalLanguage);
        closeTranslationSheet();
      }}
      onRequest={pick}
      onSettingChange={setting?.scope === 'conversation' ? () => void writeConversationTranslationDisplay(conversationId, setting.writes) : undefined}
      onTranscribe={onTranscribe}
      onReport={
        reported === null
          ? undefined
          : () => {
              reportIncorrectTranslation(reported);
              closeTranslationSheet();
            }
      }
    />
  );
}
