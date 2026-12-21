/**
 * LE CLASSEMENT DE MES AMIS (#22743, vue Amis v3 — L1 à L4).
 *
 * La première puce du rail, « Classer », ouvre sept tris. La loi est PURE et la
 * même sur les trois plateformes : le web la consomme, iOS et Android la portent
 * et la rejouent sur `packages/shared/design/friends/friends-order-vectors.json`.
 *
 * | tri | sa donnée | son sens naturel |
 * |---|---|---|
 * | `alphabet` (défaut) | le nom affiché | A → Z |
 * | `streak` | les jours de flamme d'une série en cours | les plus longs d'abord |
 * | `level` | le niveau | les plus hauts d'abord |
 * | `rank` | le rang de Gloire, puis la division, puis la Gloire | les plus hauts d'abord |
 * | `seniority` | la date de l'amitié (`friendsSince`) | la plus ancienne d'abord |
 * | `circle` | le cercle | le plus proche d'abord : Sang, Proche, Ami, Connaissance |
 * | `activity` | la présence | en ligne d'abord, puis la dernière activité la plus récente |
 *
 * Les règles :
 *
 * - Un ami SANS la donnée du tri passe après les autres, dans les deux sens. Sous
 *   `alphabet`, la donnée est un nom qui commence par une lettre latine : ce qui
 *   se range sous « # » (chiffre, signe, émoji, autre écriture, nom vide) passe
 *   en dernier, comme dans l'index alphabétique de la v2.
 * - Sous `alphabet`, la LETTRE range d'abord (A … Z, la même sur les trois
 *   plateformes), le nom ensuite : un en-tête de lettre ne paraît donc qu'une
 *   fois, quelle que soit la langue du lecteur.
 * - Les égalités se départagent par le nom, dans l'ordre de la langue du lecteur,
 *   accents et casse repliés, les nombres lus comme des nombres ; deux homonymes
 *   gardent l'ordre servi (tri stable).
 * - « Inverser l'ordre » retourne la comparaison de la donnée du tri, pas le
 *   départage par le nom ; sous `alphabet`, le nom EST la donnée : Z → A.
 * - Un tri dont la donnée n'est servie pour AUCUN ami ne paraît pas au menu
 *   (`availableFriendsOrders`) ; un choix gardé qui n'y paraît plus retombe sur
 *   l'alphabet (`resolveFriendsOrder`).
 * - Les en-têtes de lettre ne paraissent que sous `alphabet`, un en-tête par
 *   cercle sous `circle`, aucun ailleurs (`friendsOrderSections`). Un en-tête
 *   coiffe une SUITE de lignes voisines (`friendsOrderGroups`) : la liste ne se
 *   retrie jamais pour ses en-têtes.
 *
 * Rien n'est deviné : la loi ne lit que ce que l'appelant lui remet, et une
 * valeur illisible vaut une donnée absente.
 */

import { GLORY_RANKS } from './game/glory.js';

export const FRIENDS_ORDER_KEYS = ['alphabet', 'streak', 'level', 'rank', 'seniority', 'circle', 'activity'] as const;

export type FriendsOrderKey = (typeof FRIENDS_ORDER_KEYS)[number];

export const FRIENDS_ORDER_DEFAULT: FriendsOrderKey = 'alphabet';

/** Les cercles d'un ami, du plus proche au moins proche : l'ordre du tri et de ses en-têtes. */
export const FRIENDS_ORDER_CIRCLES = ['BLOOD', 'CLOSE', 'FRIEND', 'ACQUAINTANCE'] as const;

export type FriendsOrderCircle = (typeof FRIENDS_ORDER_CIRCLES)[number];

/** Les rangs de Gloire, du plus bas au plus haut ; le Mythe est au-dessus de tous. */
export const FRIENDS_ORDER_RANKS: readonly string[] = [...GLORY_RANKS.map((rank) => rank.key), 'mythe'];

export type FriendsOrderSections = 'letters' | 'circles' | 'none';

/** L'en-tête de ce qui ne commence pas par une lettre latine. */
export const FRIENDS_ORDER_OTHER_LETTER = '#';

const LATIN_LETTER = /^[A-Z]$/;

/**
 * La lettre d'un nom : sa première lettre, accents repliés (É → E, Œ → O, Æ → A), en capitale ; « # » pour un
 * chiffre, un signe, un émoji, une autre écriture ou un nom vide.
 */
export function friendsOrderLetter(name: string): string {
  const first = name
    .trim()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/^[Œœ]/u, 'O')
    .replace(/^[Ææ]/u, 'A')
    .slice(0, 1)
    .toUpperCase();
  return LATIN_LETTER.test(first) ? first : FRIENDS_ORDER_OTHER_LETTER;
}

export type FriendsOrderChoice = { readonly key: FriendsOrderKey; readonly reversed: boolean };

export const FRIENDS_ORDER_DEFAULT_CHOICE: FriendsOrderChoice = { key: FRIENDS_ORDER_DEFAULT, reversed: false };

/** Ce que la loi lit d'un ami — chaque donnée est optionnelle : absente, nulle ou illisible, elle n'est pas servie. */
export type FriendsOrderFacts = {
  /** Le nom AFFICHÉ sur la ligne : le nom personnel, sinon le nom de profil, sinon le pseudo. */
  readonly name: string;
  /** Les jours de la série en cours ; zéro ou absent : pas de série. */
  readonly streakDays?: number | null;
  readonly level?: number | null;
  /** La clé du rang de Gloire (`murmure` … `legende`, `mythe`). */
  readonly rank?: string | null;
  /** V (5) à I (1) ; `null` pour le Mythe. */
  readonly division?: number | null;
  readonly glory?: number | null;
  /** La date de l'amitié, ISO 8601. */
  readonly friendsSince?: string | null;
  readonly circle?: string | null;
  /** L'ami est EN LIGNE (l'état que le client affiche, pas la colonne brute). */
  readonly online?: boolean | null;
  /** Sa dernière activité, ISO 8601 — servie à Proche et au-dessus seulement. */
  readonly lastActiveAt?: string | null;
};

const isCount = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

const timeOf = (value: string | null | undefined): number | null => {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

const rankIndex = (rank: string | null | undefined): number => (typeof rank === 'string' ? FRIENDS_ORDER_RANKS.indexOf(rank) : -1);

const circleIndex = (circle: string | null | undefined): number =>
  typeof circle === 'string' ? (FRIENDS_ORDER_CIRCLES as readonly string[]).indexOf(circle) : -1;

/** L'ami porte-t-il la donnée de ce tri ? Sans elle il passe après les autres. */
export function friendsOrderHasDatum(facts: FriendsOrderFacts, key: FriendsOrderKey): boolean {
  switch (key) {
    case 'alphabet':
      return friendsOrderLetter(facts.name) !== FRIENDS_ORDER_OTHER_LETTER;
    case 'streak':
      return isCount(facts.streakDays) && facts.streakDays > 0;
    case 'level':
      return isCount(facts.level) && facts.level >= 1;
    case 'rank':
      return rankIndex(facts.rank) >= 0;
    case 'seniority':
      return timeOf(facts.friendsSince) !== null;
    case 'circle':
      return circleIndex(facts.circle) >= 0;
    case 'activity':
      return facts.online === true || timeOf(facts.lastActiveAt) !== null;
  }
}

type Comparison = (a: FriendsOrderFacts, b: FriendsOrderFacts) => number;

const descending = (a: number, b: number): number => b - a;
const ascending = (a: number, b: number): number => a - b;

/**
 * La Gloire départage un même rang et une même division : la plus haute d'abord, retournée avec le tri ;
 * un ami dont la Gloire n'est pas servie passe après, dans les deux sens.
 */
const compareGlory = (a: FriendsOrderFacts, b: FriendsOrderFacts, direction: 1 | -1): number => {
  const [left, right] = [isCount(a.glory), isCount(b.glory)];
  if (left && right) return direction * descending(a.glory as number, b.glory as number);
  return left === right ? 0 : left ? -1 : 1;
};

/** Hors Mythe la division I (1) est la plus haute ; le Mythe n'en a pas. */
const divisionOf = (facts: FriendsOrderFacts): number => (isCount(facts.division) ? facts.division : 0);

const activityClass = (facts: FriendsOrderFacts): number => (facts.online === true ? 0 : 1);

/**
 * La comparaison de la donnée du tri, dans son sens naturel (`direction` 1) ou retournée (-1), entre deux
 * amis qui la portent tous les deux. Zéro : égalité, le nom départage.
 */
function compareDatum(key: Exclude<FriendsOrderKey, 'alphabet'>, direction: 1 | -1): Comparison {
  switch (key) {
    case 'streak':
      return (a, b) => direction * descending(a.streakDays as number, b.streakDays as number);
    case 'level':
      return (a, b) => direction * descending(a.level as number, b.level as number);
    case 'rank':
      return (a, b) =>
        direction * descending(rankIndex(a.rank), rankIndex(b.rank)) ||
        direction * ascending(divisionOf(a), divisionOf(b)) ||
        compareGlory(a, b, direction);
    case 'seniority':
      return (a, b) => direction * ascending(timeOf(a.friendsSince) as number, timeOf(b.friendsSince) as number);
    case 'circle':
      return (a, b) => direction * ascending(circleIndex(a.circle), circleIndex(b.circle));
    case 'activity':
      return (a, b) =>
        direction * ascending(activityClass(a), activityClass(b)) ||
        (activityClass(a) === 0 ? 0 : direction * descending(timeOf(a.lastActiveAt) as number, timeOf(b.lastActiveAt) as number));
  }
}

/** L'ordre de la langue du lecteur, accents et casse repliés, les nombres lus comme des nombres. */
export const friendsNameCollator = (locale: string): Intl.Collator => new Intl.Collator(locale, { sensitivity: 'base', numeric: true });

export type FriendsOrderOptions<T> = {
  readonly key: FriendsOrderKey;
  readonly reversed?: boolean;
  /** La langue du lecteur (BCP 47) : elle range les noms. */
  readonly locale: string;
  readonly factsOf: (friend: T) => FriendsOrderFacts;
};

/** Mes amis, classés. La liste remise n'est pas modifiée. */
export function orderFriends<T>(friends: readonly T[], options: FriendsOrderOptions<T>): T[] {
  const { key } = options;
  const direction = options.reversed === true ? -1 : 1;
  const collator = friendsNameCollator(options.locale);
  const byName: Comparison = (a, b) => collator.compare(a.name, b.name);
  const byLetter: Comparison = (a, b) => friendsOrderLetter(a.name).localeCompare(friendsOrderLetter(b.name), 'en');
  const byDatum: Comparison = key === 'alphabet' ? (a, b) => direction * (byLetter(a, b) || byName(a, b)) : compareDatum(key, direction);

  return friends
    .map((friend, served) => ({ friend, served, facts: options.factsOf(friend) }))
    .map((entry) => ({ ...entry, has: friendsOrderHasDatum(entry.facts, key) }))
    .sort((a, b) => {
      if (a.has !== b.has) return a.has ? -1 : 1;
      if (!a.has) return byName(a.facts, b.facts) || a.served - b.served;
      return byDatum(a.facts, b.facts) || (key === 'alphabet' ? 0 : byName(a.facts, b.facts)) || a.served - b.served;
    })
    .map((entry) => entry.friend);
}

/** Les tris du menu, dans son ordre : l'alphabet toujours, les autres dès qu'UN ami porte leur donnée. */
export function availableFriendsOrders<T>(friends: readonly T[], factsOf: (friend: T) => FriendsOrderFacts): FriendsOrderKey[] {
  const facts = friends.map(factsOf);
  return FRIENDS_ORDER_KEYS.filter((key) => key === 'alphabet' || facts.some((friend) => friendsOrderHasDatum(friend, key)));
}

export const isFriendsOrderKey = (value: unknown): value is FriendsOrderKey =>
  typeof value === 'string' && (FRIENDS_ORDER_KEYS as readonly string[]).includes(value);

/**
 * Le tri en vigueur : le choix gardé sur l'appareil s'il est lisible et que son tri paraît au menu, sinon
 * l'alphabet dans son sens naturel.
 */
export function resolveFriendsOrder(stored: { readonly key?: unknown; readonly reversed?: unknown } | null | undefined, available: readonly FriendsOrderKey[]): FriendsOrderChoice {
  if (stored === null || stored === undefined || !isFriendsOrderKey(stored.key) || !available.includes(stored.key)) return FRIENDS_ORDER_DEFAULT_CHOICE;
  return { key: stored.key, reversed: stored.reversed === true };
}

/** Les en-têtes de la liste sous ce tri : les lettres sous l'alphabet, les cercles sous le cercle, aucun ailleurs. */
export const friendsOrderSections = (key: FriendsOrderKey): FriendsOrderSections => (key === 'alphabet' ? 'letters' : key === 'circle' ? 'circles' : 'none');

/** Un groupe de la liste classée : son en-tête (`null` : pas d'en-tête) et ses lignes, dans l'ordre de la liste. */
export type FriendsOrderGroup<T> = { readonly header: string | null; readonly items: readonly T[] };

const headerOf = (facts: FriendsOrderFacts, sections: FriendsOrderSections): string | null => {
  if (sections === 'letters') return friendsOrderLetter(facts.name);
  if (sections === 'circles') return circleIndex(facts.circle) >= 0 ? (facts.circle as string) : null;
  return null;
};

/**
 * La liste DÉJÀ classée, découpée en groupes sous leurs en-têtes : la lettre (`A` … `Z`, `#`) sous `alphabet`,
 * le cercle (`BLOOD`, `CLOSE`, `FRIEND`, `ACQUAINTANCE`) sous `circle`, un seul groupe sans en-tête ailleurs.
 * Un groupe est une suite de lignes voisines : l'ordre remis est gardé tel quel.
 */
export function friendsOrderGroups<T>(ordered: readonly T[], options: { readonly key: FriendsOrderKey; readonly factsOf: (friend: T) => FriendsOrderFacts }): FriendsOrderGroup<T>[] {
  const sections = friendsOrderSections(options.key);
  return ordered.reduce<FriendsOrderGroup<T>[]>((groups, friend) => {
    const header = headerOf(options.factsOf(friend), sections);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.header === header) return [...groups.slice(0, -1), { header, items: [...last.items, friend] }];
    return [...groups, { header, items: [friend] }];
  }, []);
}
