/**
 * QUELLES LIGNES PORTENT LA DONNÉE (#23589) — un dessin du catalogue porte
 * des textes FIXES (les chiffres d'un cadran, un mot gravé dans le décor) et
 * des textes qui DISENT le moment (« RÉVEIL », « 07:15 », « debout »). Ces
 * derniers sont exactement ceux que nomme le titre du sticker : « Heure ·
 * RÉVEIL 07:15 debout ». Une ligne est donc une donnée quand sa suite de mots
 * se retrouve, dans l'ordre, parmi les mots du titre — ou quand elle en est
 * une PARTIE (« 12 » et « 00 », les deux volets de « 12:00 »).
 *
 * Un Instant porte au plus trois données : au-delà, les plus grandes gardent
 * la main, les autres restent dans le dessin. La plus grande porte la donnée
 * déclarée du sticker (`d`) ; les autres sont des textes.
 */
import { STICKER_INSTANT_MAX_DATA } from '@meeshy/shared/types/sticker-instant-tabs';

const normalize = (text: string): string =>
  text
    .normalize('NFC')
    .toLocaleLowerCase('fr')
    .replace(/[’‘]/g, "'")
    .replace(/…/g, '...');

const words = (text: string): readonly string[] => normalize(text).split(/\s+/).filter((word) => word !== '');

/** Les parties d'un NOMBRE : les volets d'une heure (`12:00`, `14h30`), les membres d'une date (`08.12`, `08/12`). */
const PART_SEPARATOR = /([:.\/h])/;

export type LinePart = { readonly separator: string; readonly index: number; readonly whole: string };
export type Match = { readonly kind: 'whole' } | ({ readonly kind: 'part' } & LinePart);

const containsRun = (haystack: readonly string[], needle: readonly string[]): boolean =>
  needle.length > 0 && haystack.some((_, start) => needle.every((word, k) => haystack[start + k] === word));

/** La ligne est-elle dite par le titre ? Entière, ou comme partie d'un de ses mots. */
export function matchTitle(line: string, title: string): Match | null {
  const titleWords = words(title);
  const lineWords = words(line);
  if (containsRun(titleWords, lineWords)) return { kind: 'whole' };
  if (lineWords.length !== 1) return null;
  const only = lineWords[0] as string;
  if (!/^\d+$/.test(only)) return null;
  const whole = titleWords.find((word) => /^\d+(?:[:.\/h]\d+)+$/.test(word) && word.split(PART_SEPARATOR).filter((_, i) => i % 2 === 0).includes(only));
  if (whole === undefined) return null;
  const pieces = whole.split(PART_SEPARATOR);
  const separator = pieces[1] as string;
  const index = pieces.filter((_, i) => i % 2 === 0).indexOf(only);
  const original = title.split(/\s+/).find((word) => normalize(word) === whole) ?? whole;
  return { kind: 'part', separator, index, whole: original };
}

export type Candidate = { readonly key: string; readonly text: string; readonly size: number };
export type Chosen = { readonly key: string; readonly slot: string; readonly datum: string; readonly part: LinePart | null };

/**
 * Les données d'un dessin : ses lignes dites par le titre, au plus trois
 * EMPLACEMENTS. Les volets d'un même mot (« 12 », « 00 » de « 12:00 ») sont
 * UN emplacement. L'emplacement de la plus grande ligne porte la donnée
 * déclarée ; les emplacements suivent l'ordre du dessin.
 */
export function chooseData(lines: readonly Candidate[], title: string, datum: string): readonly Chosen[] {
  const matched = lines.flatMap((line) => {
    const match = matchTitle(line.text, title);
    return match === null ? [] : [{ line, match, group: match.kind === 'part' ? `part:${match.whole}` : `line:${line.key}` }];
  });
  const groups = [...new Set(matched.map((m) => m.group))];
  const sizeOf = (group: string) => Math.max(...matched.filter((m) => m.group === group).map((m) => m.line.size));
  const kept = [...groups].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, STICKER_INSTANT_MAX_DATA);
  const ordered = groups.filter((group) => kept.includes(group));
  const lead = kept[0];
  return matched
    .filter((m) => ordered.includes(m.group))
    .map((m) => ({
      key: m.line.key,
      slot: `ligne.${ordered.indexOf(m.group) + 1}`,
      datum: m.group === lead ? datum : 'texte',
      part: m.match.kind === 'part' ? { separator: m.match.separator, index: m.match.index, whole: m.match.whole } : null,
    }));
}
