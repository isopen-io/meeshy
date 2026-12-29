import { normalizeLanguageCode } from './language-normalize.js';
import { isSupportedLanguage } from './languages.js';

/**
 * LA QUESTION DE LANGUE À L'ENVOI (#26317) — « Ce message semble être en
 * anglais. » Un contenu part dans la langue DÉCLARÉE : celle que son auteur a
 * choisie, sinon la dernière qu'il a écrite dans la conversation, sinon celle de
 * son interface (`resolveComposeLanguage`, #26727). Une détection ne change
 * jamais cette langue en silence : elle pose une question, une fois par brouillon.
 *
 * Pas de question sur ce qui ne dit rien d'une langue : liens, adresses,
 * mentions, mots-dièse, emojis et chiffres sont retirés avant de compter.
 */
export const COMPOSE_QUESTION_CONFIDENCE = 0.9;
export const COMPOSE_QUESTION_MIN_LETTERS = 12;
/** Une lettre chinoise, japonaise, coréenne ou thaïe porte plus qu'une lettre latine. */
export const COMPOSE_QUESTION_MIN_DENSE_LETTERS = 6;

const EMAILS = /[^\s@]+@[^\s@]+\.[^\s@]+/gu;
const LINKS = /(?:https?:\/\/|www\.)\S+/giu;
const HANDLES = /[@#][\p{L}\p{N}_.-]+/gu;
const LETTERS = /\p{L}/gu;
const DENSE_LETTERS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;

export function speaksEnoughToDetect(text: string): boolean {
  const spoken = text.replace(EMAILS, ' ').replace(LINKS, ' ').replace(HANDLES, ' ');
  const dense = spoken.match(DENSE_LETTERS)?.length ?? 0;
  const letters = spoken.match(LETTERS)?.length ?? 0;
  return dense >= COMPOSE_QUESTION_MIN_DENSE_LETTERS || letters >= COMPOSE_QUESTION_MIN_LETTERS;
}

/** La langue à proposer (« Envoyer en … »), ou `null` : on envoie sans rien demander. */
export function composeLanguageQuestion(input: {
  readonly text: string;
  readonly declared: string;
  readonly isDeclaredByHand: boolean;
  readonly wasAnswered: boolean;
  readonly detected: { readonly language: string; readonly confidence: number } | null;
}): string | null {
  if (input.isDeclaredByHand || input.wasAnswered || input.detected === null) return null;
  if (input.detected.confidence < COMPOSE_QUESTION_CONFIDENCE) return null;
  const detected = normalizeLanguageCode(input.detected.language);
  if (!detected || !isSupportedLanguage(detected) || detected === normalizeLanguageCode(input.declared)) return null;
  return speaksEnoughToDetect(input.text) ? detected : null;
}
