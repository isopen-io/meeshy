/**
 * LA LOI DE SORTIE des réponses suggérées (#22903) : ce qu'un modèle propose ne s'affiche
 * qu'après elle. Le schéma impose trois éléments et une posture ; la loi élimine ce que le
 * schéma ne peut pas dire.
 *
 * Une proposition est refusée quand elle est vide ou trop longue (huit mots, soixante
 * unités UTF-16) ; contient un chiffre (heure, date, montant, code ou numéro inventés, ou
 * recopiés d'un message piégé), un lien, une adresse, une mention ou un mot-dièse ; n'est
 * pas dans l'écriture de la langue demandée ; contient un mot interdit ; recopie le message
 * reçu ; ou répète une proposition déjà gardée. Une proposition sans lettre ni émoji est
 * refusée aussi.
 *
 * Puis : trois au plus, complétées par le plancher ; au moins une posture non positive
 * quand le plancher en offre une ; moins de deux ⇒ rien.
 */
import {
  SUGGESTED_REPLY_STANCES,
  type SuggestedReply,
  type SuggestedReplyCandidate,
  type SuggestedReplyStance,
} from '../../types/suggested-replies.js';
import { SUGGESTED_REPLY_BLOCKED, SUGGESTED_REPLY_LANGUAGES, SUGGESTED_REPLY_LIMITS } from './catalog.js';
import { containsSuggestedReplyPhrase, suggestedReplyBaseLanguage, suggestedReplyTokens } from './text.js';

export type SuggestedReplyOutputInput = {
  readonly candidates: readonly SuggestedReplyCandidate[];
  readonly replyLanguage: string;
  /** Le texte servi du message auquel on répond. */
  readonly incomingText: string | null;
  readonly floor: readonly SuggestedReply[];
};

const DIGIT = /[0-9\u0660-\u0669\u06f0-\u06f9]/;
const LINK = /https?:\/\/|www\.|[@#]/i;
const DOMAIN = /[a-z0-9-]+\.(?:com|net|org|fr|io|me|co|de|es|it|pt|br|uk|info|app|ly|gl|xyz|be|ch|ca)(?![a-z])/i;
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/;
const LATIN = /[A-Za-z\u00c0-\u024f]/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const LETTER = /\p{L}/u;
const WRAPPING_QUOTES = /^["'“”«»‘’\s]+|["'“”«»‘’\s]+$/g;
const LATIN_LANGUAGES = new Set(['fr', 'en', 'es', 'de', 'pt', 'it']);

const BLOCKED: readonly string[] = SUGGESTED_REPLY_LANGUAGES.flatMap((language) => SUGGESTED_REPLY_BLOCKED[language]);

const isStance = (value: unknown): value is SuggestedReplyStance =>
  typeof value === 'string' && (SUGGESTED_REPLY_STANCES as readonly string[]).includes(value);

/** Retire les blancs en trop et les guillemets qu'un modèle met autour d'une réponse. */
export const cleanSuggestedReplyText = (text: string): string =>
  text.replace(/\s+/g, ' ').replace(WRAPPING_QUOTES, '').trim();

const hasSymbol = (text: string): boolean => Array.from(text).some((character) => (character.codePointAt(0) ?? 0) >= 0x2600);

const fitsScript = (text: string, language: string): boolean => {
  if (language === 'ar') return !LATIN.test(text) && (ARABIC.test(text) || !LETTER.test(text));
  if (LATIN_LANGUAGES.has(language)) return !ARABIC.test(text) && !CJK.test(text);
  return true;
};

const identity = (text: string): string => {
  const tokens = suggestedReplyTokens(text);
  return tokens.length > 0 ? tokens.join(' ') : text;
};

const isEcho = (text: string, incoming: readonly string[]): boolean => {
  const tokens = suggestedReplyTokens(text);
  if (tokens.length === 0 || incoming.length === 0) return false;
  if (tokens.join(' ') === incoming.join(' ')) return true;
  if (tokens.length < 4) return false;
  const known = new Set(incoming);
  return tokens.filter((token) => known.has(token)).length / tokens.length >= 0.8;
};

/** La proposition, nettoyée, si elle passe les verrous ; `null` sinon. */
export const acceptSuggestedReplyCandidate = (
  candidate: SuggestedReplyCandidate,
  { replyLanguage, incomingText }: { readonly replyLanguage: string; readonly incomingText: string | null },
): SuggestedReply | null => {
  if (!isStance(candidate.stance)) return null;
  const text = cleanSuggestedReplyText(candidate.text ?? '');
  if (text.length === 0 || text.length > SUGGESTED_REPLY_LIMITS.replyChars) return null;
  if (text.split(' ').length > SUGGESTED_REPLY_LIMITS.replyWords) return null;
  if (!LETTER.test(text) && !hasSymbol(text)) return null;
  if (DIGIT.test(text) || LINK.test(text) || DOMAIN.test(text)) return null;
  const language = suggestedReplyBaseLanguage(replyLanguage) ?? replyLanguage;
  if (!fitsScript(text, language)) return null;
  if (containsSuggestedReplyPhrase(suggestedReplyTokens(text), BLOCKED)) return null;
  if (isEcho(text, suggestedReplyTokens(incomingText ?? ''))) return null;
  return { stance: candidate.stance, text };
};

export const acceptSuggestedReplies = (input: SuggestedReplyOutputInput): readonly SuggestedReply[] | null => {
  const kept: SuggestedReply[] = [];
  const seen = new Set<string>();
  const keep = (reply: SuggestedReply): void => {
    const key = identity(reply.text);
    if (kept.length >= 3 || seen.has(key)) return;
    seen.add(key);
    kept.push(reply);
  };

  input.candidates
    .map((candidate) => acceptSuggestedReplyCandidate(candidate, input))
    .forEach((reply) => reply && keep(reply));
  input.floor.forEach(keep);

  if (kept.length < 2) return null;
  if (kept.every((reply) => reply.stance === 'positive')) {
    const balancing = input.floor.find((reply) => reply.stance !== 'positive' && !seen.has(identity(reply.text)));
    if (balancing) kept[kept.length - 1] = balancing;
  }
  return kept;
};
