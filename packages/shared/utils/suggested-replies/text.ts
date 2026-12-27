/**
 * La lecture d'un texte par le plancher des réponses suggérées : normalisation, mots,
 * question. Trois règles que les miroirs Swift et Kotlin reproduisent À L'IDENTIQUE —
 * un écart d'un caractère ferait reconnaître une situation sur une plateforme et pas sur
 * une autre. Les vecteurs `fixtures/suggested-replies/situation.vectors.json` le prouvent.
 *
 * NORMALISATION : NFD, puis retrait des marques combinantes latines (U+0300–U+036F), des
 * voyelles brèves et signes arabes (U+064B–U+065F, U+0670) et du tatweel (U+0640), puis
 * minuscules, puis `œ`→`oe`, `æ`→`ae`, `ٱ`→`ا`, `ى`→`ي`, `ة`→`ه`. Les hamzas portées
 * (`أ`, `إ`, `آ`, `ؤ`, `ئ`) tombent d'elles-mêmes : NFD les décompose en lettre + marque.
 *
 * MOTS : les suites maximales de lettres (catégorie Unicode L) et de chiffres décimaux
 * (Nd) du texte normalisé. Apostrophes, traits d'union, ponctuation et émojis séparent.
 *
 * QUESTION : la dernière suite de ponctuation finale (`.`, `!`, `?`, `؟`, `？`, `…`, `。`,
 * `！`) contient un point d'interrogation ; à défaut de ponctuation finale, le texte
 * commence par `¿`.
 */

const STRIPPED_MARKS = /[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g;

const FOLDED: Readonly<Record<string, string>> = {
  'œ': 'oe',
  'æ': 'ae',
  'ٱ': 'ا',
  'ى': 'ي',
  'ة': 'ه',
};

const FOLDED_CHARACTERS = /[œæٱىة]/g;

const WORD = /[\p{L}\p{Nd}]+/gu;

const TERMINALS = new Set(['.', '!', '?', '؟', '？', '…', '。', '！']);
const QUESTION_MARKS = new Set(['?', '؟', '？']);

export const normalizeSuggestedReplyText = (text: string): string =>
  text
    .normalize('NFD')
    .replace(STRIPPED_MARKS, '')
    .toLowerCase()
    .replace(FOLDED_CHARACTERS, (character) => FOLDED[character] ?? character);

export const suggestedReplyTokens = (text: string): readonly string[] =>
  normalizeSuggestedReplyText(text).match(WORD) ?? [];

export const isSuggestedReplyQuestion = (text: string): boolean => {
  const characters = Array.from(text);
  let last = characters.length - 1;
  while (last >= 0 && !TERMINALS.has(characters[last] ?? '')) last -= 1;
  if (last < 0) return text.trimStart().startsWith('¿');
  const run: string[] = [];
  for (let index = last; index >= 0 && TERMINALS.has(characters[index] ?? ''); index -= 1) {
    run.push(characters[index] ?? '');
  }
  return run.some((character) => QUESTION_MARKS.has(character));
};

const phraseTokens = new Map<string, readonly string[]>();

const tokensOfPhrase = (phrase: string): readonly string[] => {
  const known = phraseTokens.get(phrase);
  if (known) return known;
  const tokens = suggestedReplyTokens(phrase);
  phraseTokens.set(phrase, tokens);
  return tokens;
};

/** Le texte contient-il l'une des expressions, mot pour mot et à la suite ? */
export const containsSuggestedReplyPhrase = (tokens: readonly string[], phrases: readonly string[]): boolean =>
  phrases.some((phrase) => {
    const needle = tokensOfPhrase(phrase);
    if (needle.length === 0 || needle.length > tokens.length) return false;
    for (let start = 0; start + needle.length <= tokens.length; start += 1) {
      if (needle.every((word, offset) => tokens[start + offset] === word)) return true;
    }
    return false;
  });

/** Le code de base d'une langue : `pt-BR` → `pt`, `FR` → `fr`. */
export const suggestedReplyBaseLanguage = (language: string | null | undefined): string | null => {
  const base = (language ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return base.length > 0 ? base : null;
};
