import { createContext } from 'react';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { translationAction, type TranslatableContentKind, type TranslationAction, type TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';

import type { Message } from '@/lib/api/types';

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
  /** Montre la version voulue ; la demande quand elle manque. `members` : la suite dont on touche le pied. */
  readonly show: (message: Message, language: string, members?: readonly string[]) => void;
  readonly explore: (messageId: string) => void;
};

export const MessageTranslationContext = createContext<MessageTranslationHost | null>(null);

export const messageCarriesVoice = (message: Message): boolean => (message.attachments ?? []).some((piece) => kindOf(piece) === 'audio');

/** Un vocal sans texte se lit par sa transcription ; tout autre message par son texte. */
export const translatedKindOf = (message: Message): TranslatableContentKind => (message.content.trim() === '' && messageCarriesVoice(message) ? 'voice' : 'message');

const isRunning = (request: Pick<TranslationRequest, 'state'>): boolean => request.state === 'pending' || request.state === 'running';

/** L'action d'un contenu quelconque : ce qui est là, ce qui est en route, ce qu'on y a choisi. */
export function contentTranslationAction(input: {
  readonly content: { readonly kind: TranslatableContentKind; readonly originalLanguage: string; readonly languages: readonly string[] };
  readonly settings: TranslationSettings;
  /** La langue choisie sur CE contenu, ou celle d'origine. */
  readonly chosen: string | undefined;
  readonly requests: readonly Pick<TranslationRequest, 'targetLanguage' | 'state'>[];
  readonly canRequest: boolean;
}): TranslationAction {
  const { content, settings, chosen, requests, canRequest } = input;
  const { kind, originalLanguage, languages } = content;
  const isOriginal = chosen !== undefined && isSameLanguage(chosen, originalLanguage);
  /* Une langue choisie qui n'est ni là ni en route n'attend plus rien : la demande a échoué, elle se repropose. */
  const isLive =
    chosen !== undefined &&
    (languages.some((language) => isSameLanguage(language, chosen)) || requests.some((request) => isRunning(request) && isSameLanguage(request.targetLanguage, chosen)));
  const action = translationAction({
    ...settings,
    kind,
    originalLanguage,
    translations: Object.fromEntries(languages.map((language) => [language, { text: language }])),
    choice: chosen === undefined ? null : isOriginal ? { kind: 'original' } : isLive ? { kind: 'language', language: chosen } : null,
    canRequest,
  });
  if (action.action !== 'translate' || action.state !== 'request') return action;
  return requests.some((request) => isRunning(request) && isSameLanguage(request.targetLanguage, action.language)) ? { ...action, state: 'pending' } : action;
}

export const messageTranslationAction = ({
  message,
  ...input
}: Omit<Parameters<typeof contentTranslationAction>[0], 'content'> & { readonly message: Message }): TranslationAction =>
  contentTranslationAction({
    ...input,
    content: { kind: message.content.trim() === '' ? 'voice' : 'message', originalLanguage: message.originalLanguage, languages: translatedLanguagesOf(message) },
  });

/** Ce message porte-t-il une action ? — décide, avant le rendu, qui la porte pour sa suite. */
export const offersMessageTranslation = (input: { readonly message: Message; readonly settings: TranslationSettings; readonly chosen: string | undefined; readonly canRequest: boolean }): boolean =>
  messageTranslationAction({ ...input, requests: [] }).action !== 'none';
