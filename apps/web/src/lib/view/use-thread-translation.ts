import { useCallback, useEffect, useMemo } from 'react';
import { useStore } from 'zustand/react';

import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import { translationEntriesForContent, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';
import { followsTranslationSuiteTap } from '@meeshy/shared/utils/translation-suite';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';

import type { Conversation, Message } from '@/lib/api/types';
import { useDeviceTranslationCapability } from '@/lib/device-translation/use-device-translation-capability';
import { useOnline } from '@/lib/net/online';
import { endToEndSealed } from './end-to-end-sealed';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { sameItems } from '@/lib/grouping';
import { chooseContentLanguage, translationChoiceStore } from '@/lib/translation/choices';
import type { ConversationOffer } from '@/lib/translation/conversation-offer-port';
import { protectionOf } from '@/lib/reading-mode/protection';
import { noteReading } from '@/lib/translation/quality';
import { translationRequestStore, type TranslationRequests } from '@/lib/translation/request-store';
import { standingLanguageOf } from '@/lib/translation/standing-choice';
import { openTranslationSheet } from '@/lib/translation/sheet-opener';

import { displayPrism } from './display-prism';
import { browserIdle } from './screen-preload';
import { deviceTranslationWanted } from './device-translation-request';
import { messageCarriesVoice, messageTranslationAction, translatedKindOf, type MessageTranslationHost } from './message-translation';
import { servedMessageLanguage, translatedLanguagesOf } from './message';
import { useConversationTranslationOffer } from './use-conversation-translation-offer';
import { useConversationTranslationDisplay } from './use-conversation-display-languages';
import { readMessage } from './use-display-language-of';
import { useTranslationSettings } from './use-display-languages';

/** Demander une traduction ne sert qu'au geste : chargé hors du fil, au repos, pour que le premier geste réponde aussitôt. */
const loadRequest = () => import('./message-translation-request');

const chosenOf = (messageId: string): string | undefined => translationChoiceStore.getState().byContent.get(messageId);

/** Ce qui déplace une marque : l'état des demandes, jamais leur mesure ni leur ordre, qui bougent à chaque instant. */
const requestedStates = ({ entries }: TranslationRequests): string =>
  Object.entries(entries)
    .map(([key, { request, isUnsent }]) => key + request.state + request.failure + isUnsent)
    .sort()
    .join();

type KnownAction = { readonly chosen: string | undefined; readonly requests: readonly TranslationEntry[]; readonly action: TranslationAction };

/**
 * LA TRADUCTION, POUR TOUT UN FIL (#26314) — ce que chaque rangée peut offrir,
 * et ce que fait le geste : montrer une version déjà là, ou la demander et la
 * montrer dès qu'elle arrive. Un message chiffré de bout en bout ne se demande
 * qu'à l'appareil ; un message protégé ne se demande à personne.
 */
export function useThreadTranslation(params: {
  readonly conversationId: string;
  readonly conversation: Conversation | undefined;
  readonly messages: readonly Message[];
  readonly viewerId: string;
  /** Les demandes appartiennent à un compte ; un invité voit ce qui est déjà traduit. */
  readonly hasAccount: boolean;
  /** Pour les témoins : ce que l'appareil répond quand on lui demande s'il sait traduire. */
  readonly probe?: (() => Promise<DeviceTranslationCapability>) | undefined;
}): { readonly host: MessageTranslationHost; readonly translationOf: (message: Message) => TranslationAction; readonly conversationOffer: ConversationOffer | undefined } {
  const { conversationId, conversation, messages, viewerId, hasAccount, probe } = params;
  const settings = useTranslationSettings(useConversationTranslationDisplay(conversation));
  const capability = useDeviceTranslationCapability(probe);
  const isOnline = useOnline();
  const chosen = useStore(translationChoiceStore, (state) => state.byContent);
  const requested = useStore(translationRequestStore.store, requestedStates);
  const encryptionMode = conversation?.encryptionMode ?? null;

  const serverReads = useCallback(
    (message: Message): boolean =>
      sharedTranslationServerReadsMessage({ conversationEncryptionMode: encryptionMode, messageIsEncrypted: message.isEncrypted, messageEncryptionMode: message.encryptionMode }),
    [encryptionMode],
  );
  const canRequest = useCallback(
    (message: Message): boolean => {
      if (conversation === undefined || !isOpenToTranslation(message) || endToEndSealed(message)) return false;
      const hasText = message.content.trim() !== '';
      if (serverReads(message)) return hasAccount && isServerTranslatableLanguage(message.originalLanguage) && (hasText || messageCarriesVoice(message));
      return (
        hasText &&
        capability === 'available' &&
        deviceTranslationWanted(message, { viewerId, languages: [settings.interfaceLanguage], conversationEncryptionMode: encryptionMode })
      );
    },
    [conversation, serverReads, hasAccount, capability, settings.interfaceLanguage, viewerId, encryptionMode],
  );
  const { offer: conversationOffer, noteTranslated } = useConversationTranslationOffer({
    conversationId,
    viewerId,
    hasAccount,
    messages,
    conversationDisplay: settings.conversationDisplay,
    accountDisplay: settings.accountDisplay,
    encryptionMode,
    deviceTranslates: capability === 'available',
    isOnline,
  });
  const actionOf = useCallback(
    (message: Message): TranslationAction =>
      messageTranslationAction({ message, settings, chosen: chosenOf(message.id), requests: translationEntriesForContent(translationRequestStore.store.getState().entries, message), canRequest: canRequest(message), isOnline }),
    [settings, canRequest, isOnline],
  );
  useEffect(() => browserIdle(() => void loadRequest()), []);
  const show = useCallback(
    (message: Message, language: string, members?: readonly string[]): void => {
      const asked = isSameLanguage(message.originalLanguage, language) ? null : language;
      const follows = (member: Message): boolean =>
        member.id === message.id ||
        (protectionOf(member, Date.now()) === 'standard' && followsTranslationSuiteTap({ action: actionOf(member), isChosen: chosenOf(member.id) !== undefined }, asked));
      const run = members === undefined ? [message] : messages.filter((member) => members.includes(member.id) && follows(member));
      const isTranslated = (member: Message): boolean => translatedLanguagesOf(member).some((known) => isSameLanguage(known, language));
      if (asked !== null && run.some((member) => isTranslated(member) || canRequest(member))) noteTranslated(message.id);
      run.forEach((member) => {
        const to = asked ?? member.originalLanguage;
        const isThere = isSameLanguage(member.originalLanguage, to) || isTranslated(member);
        if (serverReads(member) && isOpenToTranslation(member)) {
          const from = servedMessageLanguage({ message: member, chosen: standingLanguageOf(readMessage(member)), languages: displayPrism(settings) });
          noteReading({ contentId: member.id, kind: translatedKindOf(member), originalLanguage: member.originalLanguage, from, to, isThere });
        }
        chooseContentLanguage(member.id, to);
        if (isThere || !canRequest(member)) return;
        void loadRequest().then(({ requestMessageTranslation }) =>
          requestMessageTranslation({
            message: member,
            language: to,
            conversationId,
            viewerId,
            encryptionMode,
            mayLeaveDevice: serverReads(member),
            hasDevice: capability === 'available',
          }),
        );
      });
    },
    [messages, settings, canRequest, conversationId, viewerId, encryptionMode, serverReads, capability, noteTranslated, actionOf],
  );
  const host = useMemo<MessageTranslationHost>(
    () => ({ ...settings, canRequest, isOnline, show, explore: openTranslationSheet, hasAccount }),
    [settings, canRequest, isOnline, show, hasAccount],
  );
  /* Une nouvelle identité à chaque choix et à chaque demande qui change d'état : le fil élit alors ses porteurs à nouveau.
     Un message que ce changement ne touche pas garde son action, et sa suite sa marque. */
  const known = useMemo(() => new WeakMap<Message, KnownAction>(), [actionOf]);
  const translationOf = useCallback(
    (message: Message): TranslationAction => {
      const now = chosenOf(message.id);
      const requests = translationEntriesForContent(translationRequestStore.store.getState().entries, message);
      const last = known.get(message);
      if (last !== undefined && last.chosen === now && sameItems(last.requests, requests)) return last.action;
      const action = actionOf(message);
      known.set(message, { chosen: now, requests, action });
      return action;
    },
    [actionOf, known, chosen, requested],
  );
  return { host, translationOf, conversationOffer };
}
