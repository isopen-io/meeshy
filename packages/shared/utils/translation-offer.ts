import { isSameLanguage } from './language-normalize.js';
import {
  translationAction,
  type RequestedTranslation,
  type TranslatableContentKind,
  type TranslationAction,
  type TranslationDefaultRule,
  type TranslationDisplayChoice,
} from './translation-display.js';
import { isTranslationRequestSettled } from './translation-request.js';

/**
 * L'OFFRE SOUS UN CONTENU (#26314, #26433) — « Voir en français », « Voir
 * l'original », ou rien.
 *
 * L'écran dit une fois ce que la personne lit et ses réglages ; chaque contenu
 * n'y ajoute que ses langues, la version qu'on y a choisie et ce que l'appareil
 * sait de ses demandes. `translationAction` décide ensuite.
 *
 * Miroirs : Swift et Kotlin `TranslationOffer` ; vecteurs communs
 * `fixtures/reading-modes/translation-offer.vectors.json`.
 */
export type TranslationOfferSettings = {
  readonly accountDisplay?: unknown;
  readonly conversationDisplay?: unknown;
  readonly defaultRules?: readonly TranslationDefaultRule[] | null;
  readonly interfaceLanguage: string;
  readonly readerLanguages: readonly string[];
};

export type OfferedContent = {
  readonly originalLanguage?: string | null;
  /** Les langues dans lesquelles ce contenu existe déjà. */
  readonly languages: readonly string[];
};

export type StandingChoiceInput = {
  readonly content: OfferedContent;
  /** La langue choisie sur CE contenu ; celle d'origine y vaut « l'original ». */
  readonly chosen: string | null | undefined;
  /** Les demandes de ce contenu, dans sa version courante. */
  readonly requests: readonly RequestedTranslation[];
};

export type TranslationOfferInput = StandingChoiceInput & {
  readonly content: OfferedContent & { readonly kind: TranslatableContentKind };
  readonly settings: TranslationOfferSettings;
  /** Un moteur a le droit de traduire ce contenu, et sait le faire. */
  readonly canRequest: boolean;
  readonly isOnline: boolean;
};

/**
 * Le choix fait sur un contenu, tant qu'il vaut encore quelque chose :
 * l'original, une version servie, ou une qui arrive. Une langue choisie qui
 * n'est ni là ni en route n'attend plus rien : le choix tombe, et la demande dit
 * ce qu'elle est devenue.
 */
export function standingTranslationChoice({ content, chosen, requests }: StandingChoiceInput): TranslationDisplayChoice | null {
  if (!chosen) return null;
  if (isSameLanguage(chosen, content.originalLanguage)) return { kind: 'original' };
  const stands =
    content.languages.some((language) => isSameLanguage(language, chosen)) ||
    requests.some(({ request }) => !isTranslationRequestSettled(request.state) && isSameLanguage(request.targetLanguage, chosen));
  return stands ? { kind: 'language', language: chosen } : null;
}

export function contentTranslationAction(input: TranslationOfferInput): TranslationAction {
  const { content, settings, requests, canRequest, isOnline } = input;
  return translationAction({
    ...settings,
    kind: content.kind,
    originalLanguage: content.originalLanguage ?? null,
    translations: Object.fromEntries(content.languages.map((language) => [language, { text: language }])),
    choice: standingTranslationChoice(input),
    canRequest,
    requests,
    isOnline,
  });
}
