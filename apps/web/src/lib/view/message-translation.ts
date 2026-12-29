import { createContext, useCallback } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage, normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import type { TranslatableContentKind, TranslationAction } from '@meeshy/shared/utils/translation-display';
import { contentTranslationAction, type TranslationOfferInput, type TranslationOfferSettings } from '@meeshy/shared/utils/translation-offer';
import { translationEntriesForContent, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { apiDeps } from '@/lib/api/deps';
import { currentThreadLanguages } from '@/lib/api/thread-languages';
import type { Message } from '@/lib/api/types';
import { sameItems } from '@/lib/grouping';
import { translationChoiceStore, type ReadContent } from '@/lib/translation/choices';
import { useStandingLanguageOf } from '@/lib/translation/standing-language';
import { translationRequestStore, type TranslationRequests } from '@/lib/translation/request-store';

import { endToEndSealed } from './end-to-end-sealed';
import { kindOf, translatedLanguagesOf, unheldTranslationLanguagesOf } from './message';

/**
 * L'ACTION « VOIR EN FRANÇAIS » D'UN MESSAGE (#26314) — ce que la rangée pose
 * sous son contenu, tiré de la loi partagée `translation-offer`. Le fil dit une
 * fois ce que la personne lit, ses réglages et ce qu'il a le droit de demander ;
 * chaque rangée n'y ajoute que son message et la version qu'on y a choisie.
 */
export type MessageTranslationHost = TranslationOfferSettings & {
  /** Un moteur a le droit de traduire ce message, et sait le faire. */
  readonly canRequest: (message: Message) => boolean;
  /** Le réseau de l'appareil : une demande gardée hors ligne se dit en attente, pas en cours. */
  readonly isOnline: boolean;
  /** Montre la version voulue ; la demande quand elle manque. `members` : la suite dont on touche le pied. */
  readonly show: (message: Message, language: string, members?: readonly string[]) => void;
  readonly explore: (messageId: string) => void;
  /** Un compte tient les réglages ; un invité n'en a pas. */
  readonly hasAccount: boolean;
};

export const MessageTranslationContext = createContext<MessageTranslationHost | null>(null);

export const messageCarriesVoice = (message: Message): boolean => (message.attachments ?? []).some((piece) => kindOf(piece) === 'audio');

/** Un vocal sans texte se lit par sa transcription ; tout autre message par son texte. */
export const translatedKindOf = (message: Message): TranslatableContentKind => (message.content.trim() === '' && messageCarriesVoice(message) ? 'voice' : 'message');

/** La règle d'envoi au traducteur (`ZmqRequestSender`, `translatableSource`) : une langue tue se devine ; une langue qu'il ne sert pas n'a jamais donné aucune version. */
const mayHaveBeenTranslated = ({ originalLanguage }: Message): boolean =>
  !originalLanguage || originalLanguage === 'auto' || isServerTranslatableLanguage(normalizeLanguageForDedup(originalLanguage));

/**
 * LA PASSERELLE PEUT TENIR DE CE MESSAGE DES LANGUES QUE LE FIL N'A PAS (#26651) — la page part avec les langues du lecteur
 * et elles seules. « Traduire » s'offre donc sans compter ce que le fil tient, et la feuille lit le reste à son ouverture.
 * Sans compte, la page est arrivée entière ; un message sans texte, scellé ou d'une langue que Meeshy ne traduit pas n'a
 * rien de plus à donner. Une passerelle qui dit les langues tenues (`availableLanguages`, #26684) tranche sans lecture.
 */
export const mayHaveOtherLanguages = (conversationId: string, message: Message): boolean =>
  apiDeps.source === 'gateway' &&
  message.content.trim() !== '' &&
  !endToEndSealed(message) &&
  mayHaveBeenTranslated(message) &&
  (message.availableLanguages === undefined ? currentThreadLanguages(conversationId) !== null : unheldTranslationLanguagesOf(message).length > 0);

export const messageTranslationAction = ({
  message,
  ...input
}: Omit<TranslationOfferInput, 'content'> & { readonly message: Message }): TranslationAction =>
  contentTranslationAction({
    ...input,
    content: { kind: message.content.trim() === '' ? 'voice' : 'message', originalLanguage: message.originalLanguage, languages: translatedLanguagesOf(message) },
  });

/** Les langues que ses vocaux parlent : la transcription les entend, et elles peuvent ne pas être celle du message (#26780). */
export const spokenLanguagesOf = (message: Message): readonly string[] =>
  (message.attachments ?? []).filter((piece) => kindOf(piece) === 'audio').flatMap(({ transcription }) => (transcription?.language ? [transcription.language] : []));

/** Une version de ce message est déjà là dans cette langue : écrite, traduite, ou parlée par l'un de ses vocaux. */
export const holdsVersionIn = (message: Message, language: string): boolean =>
  [message.originalLanguage, ...translatedLanguagesOf(message), ...spokenLanguagesOf(message)].some((known) => isSameLanguage(known, language));

export const readMessage = (message: Message): ReadContent => ({
  id: message.id,
  originalLanguage: message.originalLanguage,
  languages: [...translatedLanguagesOf(message), ...spokenLanguagesOf(message)],
  editedAt: message.editedAt,
});

/** La langue choisie sur un message du fil, tant qu'elle vaut encore : son texte, ses pièces, sa copie et son plein écran la lisent ici. */
export function useDisplayLanguageOf(messageOf: (id: string) => Message | undefined): (id: string) => string | undefined {
  const standing = useStandingLanguageOf();
  return useCallback(
    (id) => {
      const message = translationChoiceStore.getState().byContent.has(id) ? messageOf(id) : undefined;
      return message === undefined ? undefined : standing(readMessage(message));
    },
    [messageOf, standing],
  );
}

/** Ce qui déplace une marque : l'état des demandes, jamais leur mesure ni leur ordre, qui bougent à chaque instant. */
const requestedStates = ({ entries }: TranslationRequests): string =>
  Object.entries(entries)
    .map(([key, { request, isUnsent }]) => key + request.state + request.failure + isUnsent)
    .sort()
    .join();

export const useRequestedStates = (): string => useStore(translationRequestStore.store, requestedStates);

type MessageState = { readonly chosen: string | undefined; readonly requests: readonly TranslationEntry[] };

/** Ce que chaque message propose, demandes comprises : la même action tant que ni son choix ni ses demandes ne changent, pour que sa suite garde sa marque (#26433). */
export function rememberedActions(actionOf: (message: Message, state: MessageState) => TranslationAction): (message: Message) => TranslationAction {
  const known = new WeakMap<Message, MessageState & { readonly action: TranslationAction }>();
  return (message) => {
    const chosen = translationChoiceStore.getState().byContent.get(message.id);
    const requests = translationEntriesForContent(translationRequestStore.store.getState().entries, message);
    const last = known.get(message);
    if (last !== undefined && last.chosen === chosen && sameItems(last.requests, requests)) return last.action;
    const action = actionOf(message, { chosen, requests });
    known.set(message, { chosen, requests, action });
    return action;
  };
}
