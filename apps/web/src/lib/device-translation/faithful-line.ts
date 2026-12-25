/**
 * **UNE LIGNE TRADUITE SANS RIEN PERDRE** (#26407) — un modèle embarqué
 * n'écrit pas ce qu'il ne connaît pas : il efface les emojis, réécrit une
 * adresse (« https://6ample.com ») et saute des phrases quand on lui en donne
 * plusieurs d'un coup. Chaque phrase part donc seule, et une phrase qui revient
 * sans une adresse, une mention, un mot-dièse, un nom de fichier ou un emoji se
 * retraduit morceau par morceau, autour d'eux. Même règle que le serveur
 * (`services/translator`, `protect_entities`).
 *
 * Aucun « lookbehind » : Safari ne les lit qu'à partir d'iOS 16.4.
 */
const WORD = '[\\p{L}\\p{N}_]';
const EMOJI = '(?:\\p{Regional_Indicator}{2}|\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|\\u200D\\p{Extended_Pictographic})*)+';
const KEPT = [
  '\\[\\[[^\\[\\]\\n]+\\]\\]',
  '(?:https?:\\/\\/|www\\.)[^\\s<>]*[^\\s<>.,;:!?\'"»)\\]]',
  `[\\p{L}\\p{N}_.+-]+@${WORD}[\\p{L}\\p{N}_-]*(?:\\.[\\p{L}\\p{N}_-]+)+`,
  `[@#]${WORD}(?:[\\p{L}\\p{N}_.-]*${WORD})?`,
  `${WORD}*_${WORD}(?:[\\p{L}\\p{N}_.]*${WORD})?`,
  EMOJI,
].join('|');

const LETTER = /\p{L}/u;
const CONTINUES = /^[\p{L}\p{N}_/]/u;
const SEPARATORS = /^[\s,;:.!?…،؛؟)\]»–—-]+/u;
const ENDS_A_SENTENCE = /[.!?…؟。]$/u;
const SENTENCE_BREAK = /([.!?…؟]+)(\s+)(?=[^\s\p{Ll}])/gu;
/** « Mrs. », « Dr. », « M. » : un point qui ne finit pas la phrase. */
const ABBREVIATION = /(?:^|\s)\p{Lu}\p{L}{0,2}\.$/u;

export const keptIn = (text: string): readonly string[] => text.match(new RegExp(KEPT, 'gu')) ?? [];

const occurrences = (text: string, kept: string): number =>
  text.split(kept).slice(1).filter((after) => !LETTER.test(kept) || !CONTINUES.test(after)).length;

const keepsAll = (source: string, translated: string): boolean =>
  keptIn(source).every((kept, _, all) => occurrences(translated, kept) >= all.filter((other) => other === kept).length);

/** Les phrases, chacune suivie de l'espace qui la sépare de la suivante. */
export function sentencesOf(text: string): readonly { readonly text: string; readonly gap: string }[] {
  const sentences: { text: string; gap: string }[] = [];
  let start = 0;
  for (const match of text.matchAll(SENTENCE_BREAK)) {
    const end = match.index + (match[1] ?? '').length;
    const sentence = text.slice(start, end);
    if (ABBREVIATION.test(sentence)) continue;
    sentences.push({ text: sentence, gap: match[2] ?? '' });
    start = end + (match[2] ?? '').length;
  }
  return [...sentences, { text: text.slice(start), gap: '' }];
}

type Generate = (text: string) => Promise<string>;

/** Le modèle finit volontiers par un point que la source ne porte pas. */
const withoutAddedStop = (source: string, translated: string): string =>
  !ENDS_A_SENTENCE.test(source) && /[^.]\.$/u.test(translated) ? translated.slice(0, -1) : translated;

const translatePiece = async (piece: string, generate: Generate): Promise<string> => {
  if (!LETTER.test(piece)) return piece;
  const lead = SEPARATORS.exec(piece)?.[0] ?? '';
  const rest = piece.slice(lead.length);
  const core = rest.trimEnd();
  return lead + withoutAddedStop(core, (await generate(core)).trim()) + rest.slice(core.length);
};

const translateSentence = async (sentence: string, generate: Generate): Promise<string> => {
  if (!LETTER.test(sentence)) return sentence;
  const whole = withoutAddedStop(sentence, (await generate(sentence)).trim());
  if (keepsAll(sentence, whole)) return whole;
  const parts = sentence.split(new RegExp(`(${KEPT})`, 'gu'));
  const translated: string[] = [];
  for (const [index, part] of parts.entries()) translated.push(index % 2 === 1 ? part : await translatePiece(part, generate));
  return translated.join('');
};

export async function translateFaithfully(text: string, generate: Generate): Promise<string> {
  const translated: string[] = [];
  for (const sentence of sentencesOf(text)) translated.push((await translateSentence(sentence.text, generate)) + sentence.gap);
  return translated.join('');
}
