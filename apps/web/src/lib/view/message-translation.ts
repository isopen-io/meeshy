import { createContext } from 'react';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { translationAction, type ConversationTranslationDisplay, type RequestedTranslation, type TranslatableContentKind, type TranslationAction, type TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';

import type { Message } from '@/lib/api/types';
import type { TranslationEntry, TranslationRequests } from '@/lib/translation/request-store';

import { kindOf, translatedLanguagesOf } from './message';

/**
 * L'ACTION « VOIR EN FRANÇAIS » D'UN MESSAGE (#26314) — ce que la rangée pose
 * sous son contenu, tiré de la loi partagée `translationAction`. Le fil dit une
 * fois ce que la personne lit, ses réglages et ce qu'il a le droit de demander ;
 * chaque rangée n'y ajoute que son message et la version qu'on y a choisie.
 */
export type TranslationSettings = {
  readonly accountDisplay?: unknown;
  readonly conversationDisplay?: unknown;
  readonly defaultRules?: readonly TranslationDefaultRule[] | null;
  readonly interfaceLanguage: string;
  readonly readerLanguages: readonly string[];
};

export type MessageTranslationHost = TranslationSettings & {
  /** Un moteur a le droit de traduire ce message, et sait le faire. */
  readonly canRequest: (message: Message) => boolean;
  /** Le réseau de l'appareil : une demande gardée hors ligne se dit en attente, pas en cours. */
  readonly isOnline: boolean;
  /** Montre la version voulue ; la demande quand elle manque. `members` : la suite dont on touche le pied. */
  readonly show: (message: Message, language: string, members?: readonly string[]) => void;
  readonly explore: (messageId: string) => void;
  /** Un compte tient les réglages ; un invité n'en a pas. */
  readonly hasAccount: boolean;
  /** Écrit « Toujours traduire cette conversation », avec retour immédiat (#26428). */
  readonly setConversationDisplay: (display: ConversationTranslationDisplay) => void;
};

export const MessageTranslationContext = createContext<MessageTranslationHost | null>(null);

export const messageCarriesVoice = (message: Message): boolean => (message.attachments ?? []).some((piece) => kindOf(piece) === 'audio');

/** Un vocal sans texte se lit par sa transcription ; tout autre message par son texte. */
export const translatedKindOf = (message: Message): TranslatableContentKind => (message.content.trim() === '' && messageCarriesVoice(message) ? 'voice' : 'message');

const isRunning = (request: Pick<TranslationRequest, 'state'>): boolean => request.state === 'pending' || request.state === 'running';

/**
 * Les demandes de CE message, dans sa version courante : celles de son texte et de ses vocaux, retrouvées
 * par le lieu où il se lit. Le registre ne range pas la version du texte : une demande d'avant la dernière
 * modification ne dit plus rien de ce qu'on lit.
 */
export const requestsForMessage = (entries: TranslationRequests['entries'], message: Pick<Message, 'id' | 'editedAt'>): readonly TranslationEntry[] =>
  Object.values(entries).filter(
    ({ request, place }) =>
      (place?.kind === 'message' ? place.messageId === message.id : request.target.id === message.id) &&
      (message.editedAt == null || Date.parse(request.requestedAt) >= new Date(message.editedAt).getTime()),
  );

/**
 * L'action d'un contenu quelconque : ce qui est là, ce qu'on y a choisi, et ce que l'appareil sait de ses
 * demandes. La loi dit ce qui court, attend le réseau, a échoué ou n'aboutira pas (#26426) ; l'hôte lui remet
 * les entrées du registre telles quelles.
 */
export function contentTranslationAction(input: {
  readonly content: { readonly kind: TranslatableContentKind; readonly originalLanguage: string; readonly languages: readonly string[] };
  readonly settings: TranslationSettings;
  /** La langue choisie sur CE contenu, ou celle d'origine. */
  readonly chosen: string | undefined;
  /** Les demandes de ce contenu, dans sa version courante. */
  readonly requests: readonly RequestedTranslation[];
  readonly canRequest: boolean;
  readonly isOnline: boolean;
}): TranslationAction {
  const { content, settings, chosen, requests, canRequest, isOnline } = input;
  const { kind, originalLanguage, languages } = content;
  const isOriginal = chosen !== undefined && isSameLanguage(chosen, originalLanguage);
  /* Une langue choisie qui n'est ni là ni en route n'attend plus rien : le choix tombe, et la demande dit ce qu'elle est devenue. */
  const isLive =
    chosen !== undefined &&
    (languages.some((language) => isSameLanguage(language, chosen)) || requests.some(({ request }) => isRunning(request) && isSameLanguage(request.targetLanguage, chosen)));
  return translationAction({
    ...settings,
    kind,
    originalLanguage,
    translations: Object.fromEntries(languages.map((language) => [language, { text: language }])),
    choice: chosen === undefined ? null : isOriginal ? { kind: 'original' } : isLive ? { kind: 'language', language: chosen } : null,
    canRequest,
    requests,
    isOnline,
  });
}

export const messageTranslationAction = ({
  message,
  ...input
}: Omit<Parameters<typeof contentTranslationAction>[0], 'content'> & { readonly message: Message }): TranslationAction =>
  contentTranslationAction({
    ...input,
    content: { kind: message.content.trim() === '' ? 'voice' : 'message', originalLanguage: message.originalLanguage, languages: translatedLanguagesOf(message) },
  });

/** Ce message porte-t-il une action ? — décide, avant le rendu, qui la porte pour sa suite. Sans demande, le réseau n'y change rien. */
export const offersMessageTranslation = (input: { readonly message: Message; readonly settings: TranslationSettings; readonly chosen: string | undefined; readonly canRequest: boolean }): boolean =>
  messageTranslationAction({ ...input, requests: [], isOnline: true }).action !== 'none';
