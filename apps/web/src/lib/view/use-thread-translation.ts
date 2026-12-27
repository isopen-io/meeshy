import { useCallback, useEffect, useMemo } from 'react';
import { useStore } from 'zustand/react';

import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';

import type { Conversation, Message } from '@/lib/api/types';
import { useDeviceTranslationCapability } from '@/lib/device-translation/use-device-translation-capability';
import { useOnline } from '@/lib/net/online';
import { endToEndSealed } from './end-to-end-sealed';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { chooseContentLanguage, translationChoiceStore } from '@/lib/translation/choices';
import type { ConversationOffer } from '@/lib/translation/conversation-offer-port';
import { noteReading } from '@/lib/translation/quality';
import { openTranslationSheet } from '@/lib/translation/sheet-opener';

import { displayPrism } from './display-prism';
import { browserIdle } from './screen-preload';
import { deviceTranslationWanted, loadDeviceTranslationSupport } from './device-translation-request';
import { messageCarriesVoice, offersMessageTranslation, translatedKindOf, type MessageTranslationHost } from './message-translation';
import { servedMessageLanguage, translatedLanguagesOf } from './message';
import { useConversationTranslationOffer } from './use-conversation-translation-offer';
import { useConversationTranslationDisplay } from './use-conversation-display-languages';
import { useTranslationSettings } from './use-display-languages';

/** Demander une traduction ne sert qu'au geste : chargé hors du fil, au repos, pour que le premier geste réponde aussitôt. */
const loadRequest = () => import('./message-translation-request');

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
}): { readonly host: MessageTranslationHost; readonly offers: (message: Message) => boolean; readonly conversationOffer: ConversationOffer | undefined } {
  const { conversationId, conversation, messages, viewerId, hasAccount, probe } = params;
  const settings = useTranslationSettings(useConversationTranslationDisplay(conversation));
  const capability = useDeviceTranslationCapability(probe);
  const isOnline = useOnline();
  const chosen = useStore(translationChoiceStore, (state) => state.byContent);
  const encryptionMode = conversation?.encryptionMode ?? null;

  const serverReads = useCallback(
    (message: Message): boolean =>
      sharedTranslationServerReadsMessage({ conversationEncryptionMode: encryptionMode, messageIsEncrypted: message.isEncrypted, messageEncryptionMode: message.encryptionMode }),
    [encryptionMode],
  );
  /* ÉTAT TRANSITOIRE (#24667) : tant que le préchargement au repos (effet
     plus bas) n'a pas chargé le prédicat Opus-MT, `deviceTranslationWanted`
     vaut `false` — donc `canRequest` ne propose pas encore la voie appareil
     pour un message que seul l'appareil lirait. Ce n'est pas une erreur : la
     voie serveur ne dépend pas du prédicat, et une fois chargé, le verdict
     redevient la loi d'avant. Le geste, lui, attend le prédicat
     (`requestMessageTranslation` charge avant de trancher). */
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
  useEffect(
    () =>
      browserIdle(() => {
        void loadRequest();
        void loadDeviceTranslationSupport();
      }),
    [],
  );
  const show = useCallback(
    (message: Message, language: string, members?: readonly string[]): void => {
      const run = members === undefined ? [message] : messages.filter((candidate) => candidate.id === message.id || members.includes(candidate.id));
      const isTranslated = (member: Message): boolean => translatedLanguagesOf(member).some((known) => isSameLanguage(known, language));
      if (!isSameLanguage(message.originalLanguage, language) && run.some((member) => isTranslated(member) || canRequest(member))) noteTranslated(message.id);
      run.forEach((member) => {
        const isThere = isSameLanguage(member.originalLanguage, language) || isTranslated(member);
        if (serverReads(member) && isOpenToTranslation(member)) {
          const from = servedMessageLanguage({ message: member, chosen: translationChoiceStore.getState().byContent.get(member.id), languages: displayPrism(settings) });
          noteReading({ contentId: member.id, kind: translatedKindOf(member), originalLanguage: member.originalLanguage, from, to: language, isThere });
        }
        chooseContentLanguage(member.id, language);
        if (isThere || !canRequest(member)) return;
        void loadRequest().then(({ requestMessageTranslation }) =>
          requestMessageTranslation({
            message: member,
            language,
            conversationId,
            viewerId,
            encryptionMode,
            mayLeaveDevice: serverReads(member),
            hasDevice: capability === 'available',
          }),
        );
      });
    },
    [messages, settings, canRequest, conversationId, viewerId, encryptionMode, serverReads, capability, noteTranslated],
  );
  const host = useMemo<MessageTranslationHost>(
    () => ({ ...settings, canRequest, isOnline, show, explore: openTranslationSheet, hasAccount }),
    [settings, canRequest, isOnline, show, hasAccount],
  );
  const offers = useCallback(
    (message: Message): boolean => offersMessageTranslation({ message, settings, chosen: chosen.get(message.id), canRequest: canRequest(message) }),
    [settings, chosen, canRequest],
  );
  return { host, offers, conversationOffer };
}
