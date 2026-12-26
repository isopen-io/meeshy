/**
 * Le classifieur du PLANCHER (#22904) : il reconnaît la situation du dernier message
 * reçu, par des règles et des lexiques, sans aucun modèle.
 *
 * 1. Le genre d'abord : un appel manqué, une position partagée.
 * 2. Le texte servi (message, légende, transcription), dans la langue de ce texte : les
 *    règles de `SUGGESTED_REPLY_RULES` s'essaient dans l'ordre, la première qui convient
 *    gagne. Une règle `question` ne vaut que pour une question ; une règle `maxTokens`
 *    ne vaut plus au-delà de ce nombre de mots. Une question qu'aucune règle ne prend
 *    est une question fermée.
 * 3. Une langue hors catalogue ne lit que le rire (motifs et émojis, sans lexique).
 * 4. Une photo, une vidéo ou un sticker dont le texte ne dit rien : `media`.
 *
 * `null` ⇒ le plancher se tait.
 */
import type { SuggestedReplyItemKind, SuggestedReplySituation } from '../../types/suggested-replies.js';
import {
  SUGGESTED_REPLY_LAUGHTER_EMOJI,
  SUGGESTED_REPLY_LAUGHTER_PATTERNS,
  SUGGESTED_REPLY_LEXICON,
  SUGGESTED_REPLY_RULES,
  SUGGESTED_REPLY_SENSITIVE,
  SUGGESTED_REPLY_LANGUAGES,
  isSuggestedReplyLanguage,
  type SuggestedReplyLanguage,
} from './catalog.js';
import {
  containsSuggestedReplyPhrase,
  isSuggestedReplyQuestion,
  suggestedReplyBaseLanguage,
  suggestedReplyTokens,
} from './text.js';

export type SuggestedReplySituationInput = {
  readonly text?: string | null;
  readonly kind?: SuggestedReplyItemKind;
  readonly language?: string | null;
};

const LAUGHTER = SUGGESTED_REPLY_LAUGHTER_PATTERNS.map((pattern) => new RegExp(pattern, 'u'));

const MEDIA_KINDS: ReadonlySet<SuggestedReplyItemKind> = new Set(['image', 'video', 'sticker']);

const SENSITIVE_PHRASES: readonly string[] = SUGGESTED_REPLY_LANGUAGES.flatMap(
  (language) => SUGGESTED_REPLY_SENSITIVE[language],
);

const isLaughter = (
  text: string,
  tokens: readonly string[],
  language: SuggestedReplyLanguage | null,
): boolean =>
  SUGGESTED_REPLY_LAUGHTER_EMOJI.some((emoji) => text.includes(emoji)) ||
  tokens.some((token) => LAUGHTER.some((pattern) => pattern.test(token))) ||
  (language !== null && containsSuggestedReplyPhrase(tokens, SUGGESTED_REPLY_LEXICON.laughter[language]));

const classifyText = (text: string, language: SuggestedReplyLanguage | null): SuggestedReplySituation | null => {
  const tokens = suggestedReplyTokens(text);
  if (language === null) return isLaughter(text, tokens, null) ? 'laughter' : null;
  const question = isSuggestedReplyQuestion(text);
  const rule = SUGGESTED_REPLY_RULES.find((candidate) => {
    if (candidate.question && !question) return false;
    if (candidate.maxTokens !== null && tokens.length > candidate.maxTokens) return false;
    if (candidate.situation === 'laughter') return isLaughter(text, tokens, language);
    return containsSuggestedReplyPhrase(tokens, SUGGESTED_REPLY_LEXICON[candidate.situation][language]);
  });
  if (rule) return rule.situation;
  return question ? 'yes-no-question' : null;
};

export const classifySuggestedReplySituation = (
  input: SuggestedReplySituationInput,
): SuggestedReplySituation | null => {
  const kind = input.kind ?? 'text';
  if (kind === 'missed-call') return 'missed-call';
  if (kind === 'location') return 'location';
  const text = (input.text ?? '').trim();
  const base = suggestedReplyBaseLanguage(input.language);
  const language = isSuggestedReplyLanguage(base) ? base : null;
  const fromText = text.length > 0 ? classifyText(text, language) : null;
  if (fromText !== null) return fromText;
  return MEDIA_KINDS.has(kind) ? 'media' : null;
};

/** Le texte touche-t-il un sujet où l'on se tait (lu dans toutes les langues) ? */
export const isSuggestedReplySensitive = (text: string | null | undefined): boolean => {
  const value = (text ?? '').trim();
  return value.length > 0 && containsSuggestedReplyPhrase(suggestedReplyTokens(value), SENSITIVE_PHRASES);
};
