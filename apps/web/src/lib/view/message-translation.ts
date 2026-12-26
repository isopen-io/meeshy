import { createContext } from 'react';

import type { TranslatableContentKind, TranslationAction } from '@meeshy/shared/utils/translation-display';
import { contentTranslationAction, type TranslationOfferInput, type TranslationOfferSettings } from '@meeshy/shared/utils/translation-offer';

import type { Message } from '@/lib/api/types';
import type { TranslationEntry, TranslationRequests } from '@/lib/translation/request-store';

import { kindOf, translatedLanguagesOf } from './message';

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

export const messageTranslationAction = ({
  message,
  ...input
}: Omit<TranslationOfferInput, 'content'> & { readonly message: Message }): TranslationAction =>
  contentTranslationAction({
    ...input,
    content: { kind: message.content.trim() === '' ? 'voice' : 'message', originalLanguage: message.originalLanguage, languages: translatedLanguagesOf(message) },
  });

/** Ce message porte-t-il une action ? — décide, avant le rendu, qui la porte pour sa suite. Sans demande, le réseau n'y change rien. */
export const offersMessageTranslation = (input: { readonly message: Message; readonly settings: TranslationOfferSettings; readonly chosen: string | undefined; readonly canRequest: boolean }): boolean =>
  messageTranslationAction({ ...input, requests: [], isOnline: true }).action !== 'none';
