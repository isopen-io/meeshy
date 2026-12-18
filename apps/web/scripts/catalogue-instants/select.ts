/**
 * QUELLES LIGNES PORTENT LA DONNÉE (#23589) — un dessin du catalogue porte
 * des textes FIXES (les chiffres d'un cadran, un mot gravé dans le décor) et
 * des textes qui DISENT le moment (« RÉVEIL », « 07:15 », « debout »). Ces
 * derniers sont exactement ceux que nomme le titre du sticker : « Heure ·
 * RÉVEIL 07:15 debout ». Une ligne est donc une donnée quand sa suite de mots
 * se retrouve, dans l'ordre, parmi les mots du titre — ou quand elle en est
 * une PARTIE (« 12 » et « 00 », les deux volets de « 12:00 »). Un dessin
 * peut serrer ce que le titre espace (« 1% », « 1h12 ») : la comparaison les
 * resserre tous deux.
 *
 * Un Instant porte au plus trois données : au-delà, les plus grandes gardent
 * la main, les autres restent dans le dessin.
 *
 * QUELLE DONNÉE PORTE CHAQUE EMPLACEMENT (#23605) — celle que dit son TEXTE :
 * « 18:42 » est une heure, « 7° » une température, « 35 % » un niveau,
 * « Lun. 7 déc. » une date. Une ligne que sa forme ne classe pas reçoit la
 * donnée déclarée du sticker quand celle-ci est un mot libre (un lieu, une
 * météo…) ou quand elle EST la valeur du titre (« en charge ») ; dans une
 * combinaison, un nom propre est un lieu ; le reste est du texte. Une ligne
 * qui finit sur « de », « à »… annonce la donnée sans la porter.
 *
 * Le client remet une valeur saisie au PREMIER emplacement de sa donnée :
 * deux emplacements ne portent donc jamais la même. Le plus grand la garde,
 * l'autre reste dans le dessin.
 */
import { STICKER_INSTANT_MAX_DATA } from '@meeshy/shared/types/sticker-instant-tabs';

const normalize = (text: string): string =>
  text
    .normalize('NFC')
    .toLocaleLowerCase('fr')
    .replace(/[’‘]/g, "'")
    .replace(/…/g, '...');

/** Un nombre et son unité, serrés : « 1 % » et « 1% », « 1 h 12 » et « 1h12 », « 23 °C » et « 23° » se comparent égaux. */
const tightened = (text: string): string =>
  text
    .replace(/(\d)\s+(?=[%°:]|h(?!\p{L})|min(?!\p{L})|km(?!\p{L})|m(?!\p{L}))/gu, '$1')
    .replace(/(\d[h:°])\s+(?=\d)/gu, '$1')
    .replace(/°c(?!\p{L})/gu, '°');

const split = (text: string): readonly string[] => text.split(/\s+/).filter((word) => word !== '');
const words = (text: string): readonly string[] => split(normalize(text));
const tightWords = (text: string): readonly string[] => split(tightened(normalize(text)));

/** Les parties d'un NOMBRE : les volets d'une heure (`12:00`, `14h30`), les membres d'une date (`08.12`, `08/12`). */
const PART_SEPARATOR = /([:.\/h])/;

export type LinePart = { readonly separator: string; readonly index: number; readonly whole: string };
export type Match = { readonly kind: 'whole' } | ({ readonly kind: 'part' } & LinePart);

const containsRun = (haystack: readonly string[], needle: readonly string[]): boolean =>
  needle.length > 0 && haystack.some((_, start) => needle.every((word, k) => haystack[start + k] === word));

/** La ligne est-elle dite par le titre ? Entière, ou comme partie d'un de ses mots. */
export function matchTitle(line: string, title: string): Match | null {
  if (containsRun(words(title), words(line)) || containsRun(tightWords(title), tightWords(line))) return { kind: 'whole' };
  const titleWords = tightWords(title);
  const lineWords = tightWords(line);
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

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const SHORT = ['janv', 'févr', 'fév', 'avr', 'juil', 'sept', 'oct', 'nov', 'déc', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
const SEASONS = ['printemps', 'été', 'automne', 'hiver'];
const WEATHER = ['pluie', 'soleil', 'neige', 'orage', 'vent', 'brouillard', 'nuages', 'nuageux', 'éclaircie', 'éclaircies', 'canicule', 'averse', 'grêle'];
const PRONOUNS = ['moi', 'toi', 'lui', 'elle', 'nous', 'vous', 'eux', 'elles'];
/** Les mots qui annoncent une donnée sans la porter : « Gare de », « Hiver à ». */
const LEAD_IN = /\s(?:de|du|des|d'|à|au|aux|en|le|la|les|l'|dans|sur|vers|pour)$/u;
/** Les données que dit la FORME d'un texte ; les autres (lieu, météo, saison, texte…) sont des mots libres. */
const SHAPED = new Set(['heure', 'duree', 'temperature', 'batterie', 'distance', 'date']);

const isDateToken = (token: string): boolean =>
  /^\d{1,4}[.,]?$/u.test(token) ||
  /^\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?$/u.test(token) || [...MONTHS, ...DAYS].includes(token) || SHORT.includes(token.replace(/\.$/u, ''));

/** La donnée que dit la FORME d'un texte, ou `null` quand elle ne dit rien. */
export function datumOfText(text: string, declared: string): string | null {
  const t = tightened(normalize(text)).trim();
  if (/^\d{1,2}h\d{2}$/u.test(t) && declared === 'duree') return 'duree';
  if (/^\d{1,2}(?::\d{2}|h(?:\d{2})?)$/u.test(t)) return declared === 'duree' ? 'duree' : 'heure';
  if (/^\d+(?:min|s|sec)$/u.test(t)) return 'duree';
  if (/^[-−]?\d+(?:[.,]\d+)?°f?$/u.test(t)) return 'temperature';
  if (/^\d{1,3}%\s*!*$/u.test(t)) return declared === 'batterie' ? 'batterie' : null;
  if (/^\d[\d\s.,]*(?:km|m|mi)$/u.test(t)) return 'distance';
  if (/^\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?$/u.test(t)) return 'date';
  if (/\p{L}/u.test(t) && t.split(/\s+/u).every(isDateToken)) return 'date';
  if (SEASONS.includes(t)) return 'saison';
  if (WEATHER.includes(t)) return 'meteo';
  return null;
}

/** Un nom propre de une à trois Majuscules (« Lyon », « New York », « Gare de Lyon », « Chez Sam ») : dans une combinaison, c'est un lieu. */
const isPlace = (text: string): boolean => {
  const t = text.trim();
  if (PRONOUNS.includes(normalize(t))) return false;
  if (/^chez\s+\p{Lu}/iu.test(t)) return true;
  return /^\p{Lu}\p{Ll}[\p{Ll}'’-]*(?:\s+(?:(?:de|du|des|la|sur)\s+)?\p{Lu}\p{Ll}[\p{Ll}'’-]*){0,2}$/u.test(t) || /^\p{Lu}{2,12}$/u.test(t);
};

type Group = { readonly id: string; readonly text: string; readonly size: number; readonly order: number };

/** La valeur que le titre donne au sticker : ce qui suit sa catégorie (« Batterie · en charge » ⇒ « en charge »). */
const titleValue = (title: string): string => normalize(title.split('·').slice(1).join('·')).trim();

function datumsOf(groups: readonly Group[], title: string, declared: string): ReadonlyMap<string, string> {
  const shaped = new Map(groups.flatMap((group) => {
    const datum = datumOfText(group.text, declared);
    return datum === null ? [] : [[group.id, datum] as const];
  }));
  const free = groups.filter((group) => !shaped.has(group.id));
  const bySize = [...free].sort((a, b) => b.size - a.size || a.order - b.order);
  const isTitle = (group: Group): boolean => normalize(group.text) === titleValue(title);
  const announces = (group: Group): boolean => LEAD_IN.test(normalize(group.text));
  const declaredTaken = [...shaped.values()].includes(declared);
  const carrier =
    declared === 'combinaison' || declaredTaken
      ? undefined
      : SHAPED.has(declared)
        ? bySize.find(isTitle)
        : (bySize.find(isTitle) ?? bySize.find((group) => !announces(group)));
  const place = declared === 'combinaison' ? bySize.find((group) => isPlace(group.text) && !announces(group)) : undefined;
  return new Map(
    groups.map((group) => [
      group.id,
      shaped.get(group.id) ?? (group === carrier ? declared : group === place ? 'lieu' : 'texte'),
    ]),
  );
}

/**
 * Les données d'un dessin : ses lignes dites par le titre, au plus trois
 * EMPLACEMENTS, chacun avec sa donnée. Les volets d'un même mot (« 12 »,
 * « 00 » de « 12:00 ») sont UN emplacement. Les emplacements suivent l'ordre
 * du dessin.
 */
export function chooseData(lines: readonly Candidate[], title: string, datum: string): readonly Chosen[] {
  const matched = lines.flatMap((line) => {
    const match = matchTitle(line.text, title);
    return match === null ? [] : [{ line, match, group: match.kind === 'part' ? `part:${match.whole}` : `line:${line.key}` }];
  });
  const ids = [...new Set(matched.map((m) => m.group))];
  const groups: readonly Group[] = ids.map((id, order) => {
    const members = matched.filter((m) => m.group === id);
    const first = members[0] as (typeof members)[number];
    return {
      id,
      order,
      size: Math.max(...members.map((m) => m.line.size)),
      text: first.match.kind === 'part' ? first.match.whole : first.line.text,
    };
  });
  const kept = [...groups].sort((a, b) => b.size - a.size || a.order - b.order).slice(0, STICKER_INSTANT_MAX_DATA);
  const datums = datumsOf(kept, title, datum);
  const unique = [...kept]
    .sort((a, b) => b.size - a.size || a.order - b.order)
    .filter((group, i, all) => all.findIndex((other) => datums.get(other.id) === datums.get(group.id)) === i);
  const ordered = groups.filter((group) => unique.includes(group)).map((group) => group.id);
  return matched
    .filter((m) => ordered.includes(m.group))
    .map((m) => ({
      key: m.line.key,
      slot: `ligne.${ordered.indexOf(m.group) + 1}`,
      datum: datums.get(m.group) as string,
      part: m.match.kind === 'part' ? { separator: m.match.separator, index: m.match.index, whole: m.match.whole } : null,
    }));
}
