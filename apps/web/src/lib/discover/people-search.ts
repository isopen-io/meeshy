/**
 * **LA RECHERCHE D'UNE PERSONNE** (#22742, vue Amis v3, M2 ; iso `PeopleSearch` iOS) — pure, sans DOM ni requête.
 *
 * La recherche répond sur le nom de profil, le @pseudo et le nom personnel que le lecteur a donné (`contactName`),
 * dans toutes les sections : accents et casse repliés (« elo » trouve « Élodie »), un « @ » de tête ignoré
 * (« @lea » cherche « lea »). Sous deux caractères elle n'est pas active, et tout le monde y répond.
 */

export const PEOPLE_SEARCH_MIN_QUERY = 2;

export type SearchedPerson = {
  readonly username: string;
  readonly displayName: string | null;
  readonly contactName?: string | null;
};

/** Accents, casse et largeur repliés : « É » vaut « e », « Ｌ » vaut « l ». */
const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** La requête prête à comparer : sans blancs autour ni « @ » de tête, repliée ; `null` sous deux caractères. */
export function peopleSearchNeedle(query: string): string | null {
  const trimmed = query.trim().replace(/^@/, '');
  return [...trimmed].length >= PEOPLE_SEARCH_MIN_QUERY ? fold(trimmed) : null;
}

/** La recherche est active : deux caractères ou plus, sans les blancs ni le « @ » de tête. */
export const isPeopleSearch = (query: string): boolean => peopleSearchNeedle(query) !== null;

/** La personne répond-elle à la recherche ? Sur son nom, son @pseudo ou le nom personnel que le lecteur lui donne. */
export function personMatchesSearch(person: SearchedPerson | null, query: string): boolean {
  const needle = peopleSearchNeedle(query);
  if (needle === null) return true;
  if (person === null) return false;
  return [person.displayName, person.username, person.contactName].some((field) => field !== null && field !== undefined && fold(field).includes(needle));
}
