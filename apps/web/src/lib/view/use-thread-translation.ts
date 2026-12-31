import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import { followsTranslationSuiteTap } from '@meeshy/shared/utils/translation-suite';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';

import { askThreadLanguage } from '@/lib/api/thread-languages';
import type { Conversation, Message } from '@/lib/api/types';
import { useDeviceTranslationCapability } from '@/lib/device-translation/use-device-translation-capability';
import { useOnline } from '@/lib/net/online';
import { endToEndSealed } from './end-to-end-sealed';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { chooseContentLanguage, translationChoiceStore } from '@/lib/translation/choices';
import { standingLanguageOf } from '@/lib/translation/standing-language';
import type { ConversationOffer } from '@/lib/translation/conversation-offer-port';
import { protectionOf } from '@/lib/reading-mode/protection';
import { noteReading } from '@/lib/translation/quality';
import { openTranslationSheet } from '@/lib/translation/sheet-opener';

import { displayPrism } from './display-prism';
import { browserIdle } from './screen-preload';
import { deviceTranslationWanted, hasDeviceTranslationSupport, loadDeviceTranslationSupport } from './device-translation-request';
import { holdsVersionIn, messageCarriesVoice, messageTranslationAction, readMessage, rememberedActions, translatedKindOf, useRequestedStates, type MessageTranslationHost } from './message-translation';
import { knownTranslationLanguagesOf, servedMessageLanguage } from './message';
import { useConversationTranslationOffer } from './use-conversation-translation-offer';
import { useConversationTranslationDisplay } from './use-conversation-display-languages';
import { useTranslationSettings } from './use-display-languages';
import { isOfferedByVoiceFlags } from './voice-version';
import { useMounted } from '@/lib/view/use-mounted-state';

/** Demander une traduction ne sert qu'au geste : chargé hors du fil, au repos, pour que le premier geste réponde aussitôt. */
const loadRequest = () => import('./message-translation-request');

/** Le même objet à chaque fois : une suite garde sa marque tant que ses actions sont les mêmes (`withSuiteMarks`). */
const NOTHING_TO_MARK: TranslationAction = { action: 'none' };

const chosenOf = (messageId: string): string | undefined => translationChoiceStore.getState().byContent.get(messageId);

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
  const mounted = useMounted();
  const [isSupportLoaded, setSupportLoaded] = useState(hasDeviceTranslationSupport);
  const canUseDevice = capability === 'available' && isSupportLoaded;
  const isOnline = useOnline();
  const chosen = useStore(translationChoiceStore, (state) => state.byContent);
  const requested = useRequestedStates();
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
     voie serveur ne dépend pas du prédicat, et une fois chargé, chaque marque
     se relit (`canUseDevice`). Le geste, lui, attend le prédicat
     (`requestMessageTranslation` charge avant de trancher). */
  const canRequest = useCallback(
    (message: Message): boolean => {
      if (conversation === undefined || !isOpenToTranslation(message) || endToEndSealed(message)) return false;
      const hasText = message.content.trim() !== '';
      if (serverReads(message)) return hasAccount && isServerTranslatableLanguage(message.originalLanguage) && (hasText || messageCarriesVoice(message));
      return (
        hasText &&
        canUseDevice &&
        deviceTranslationWanted(message, { viewerId, languages: [settings.interfaceLanguage], conversationEncryptionMode: encryptionMode })
      );
    },
    [conversation, serverReads, hasAccount, canUseDevice, settings.interfaceLanguage, viewerId, encryptionMode],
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
  const actionOf = useMemo(
    () => rememberedActions((message, state) => messageTranslationAction({ message, settings, ...state, canRequest: canRequest(message), isOnline })),
    [settings, canRequest, isOnline],
  );
  useEffect(
    () =>
      browserIdle(() => {
        void loadRequest();
        void loadDeviceTranslationSupport().then(() => (mounted() ? setSupportLoaded(hasDeviceTranslationSupport()) : undefined));
      }),
    [mounted],
  );
  const show = useCallback(
    (message: Message, language: string, members?: readonly string[]): void => {
      const asked = isSameLanguage(message.originalLanguage, language) ? null : language;
      const follows = (member: Message): boolean =>
        member.id === message.id ||
        (protectionOf(member, Date.now()) === 'standard' && followsTranslationSuiteTap({ action: actionOf(member), isChosen: chosenOf(member.id) !== undefined }, asked));
      const run = members === undefined ? [message] : messages.filter((member) => members.includes(member.id) && follows(member));
      const isKnown = (member: Message): boolean => knownTranslationLanguagesOf(member).some((known) => isSameLanguage(known, language));
      if (asked !== null && run.some((member) => isKnown(member) || canRequest(member))) noteTranslated(message.id);
      /* Les fenêtres du fil demanderont désormais cette langue : une relecture ne retire pas la version choisie (#26651). */
      if (asked !== null && run.some(serverReads)) askThreadLanguage(conversationId, asked);
      run.forEach((member) => {
        const to = asked ?? member.originalLanguage;
        const isHeld = holdsVersionIn(member, to);
        const isThere = isHeld || isKnown(member);
        if (serverReads(member) && isOpenToTranslation(member)) {
          const from = servedMessageLanguage({ message: member, chosen: standingLanguageOf(readMessage(member)), languages: displayPrism(settings) });
          noteReading({ contentId: member.id, kind: translatedKindOf(member), originalLanguage: member.originalLanguage, from, to, isThere });
        }
        chooseContentLanguage(member.id, to);
        if (isHeld || (!isThere && !canRequest(member))) return;
        void loadRequest().then(async ({ readKnownTranslations, requestMessageTranslation }) => {
          if (isThere && (await readKnownTranslations({ messageId: member.id, languages: [to], conversationId }))) return;
          if (!canRequest(member)) return;
          await requestMessageTranslation({
            message: member,
            language: to,
            conversationId,
            viewerId,
            encryptionMode,
            mayLeaveDevice: serverReads(member),
            hasDevice: capability === 'available',
          });
        });
      });
    },
    [messages, settings, canRequest, conversationId, viewerId, encryptionMode, serverReads, capability, noteTranslated, actionOf],
  );
  const host = useMemo<MessageTranslationHost>(
    () => ({ ...settings, canRequest, isOnline, show, explore: openTranslationSheet, hasAccount }),
    [settings, canRequest, isOnline, show, hasAccount],
  );
  const displayed = useMemo(() => displayPrism(settings), [settings]);
  /* Une nouvelle identité à chaque choix et à chaque demande qui change d'état : le fil élit alors ses porteurs à nouveau.
     Un vocal dont le lecteur offre déjà la langue ne porte pas la marque de sa suite : elle passe au texte qui en a besoin. */
  const translationOf = useCallback(
    (message: Message): TranslationAction => {
      const action = actionOf(message);
      const isOffered = isOfferedByVoiceFlags({ message, action, chosen: chosenOf(message.id), languages: displayed });
      return isOffered ? NOTHING_TO_MARK : action;
    },
    [actionOf, displayed, chosen, requested],
  );
  return { host, translationOf, conversationOffer };
}
