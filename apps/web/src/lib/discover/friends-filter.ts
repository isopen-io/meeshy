import { FRIENDS_ORDER_CIRCLES, type FriendsOrderCircle } from '@meeshy/shared/utils/friends-order';

/**
 * **LES FILTRES DE LA SECTION AMIS** (#22742, vue Amis v3, M1 ; iso `FriendsFilters` iOS) — purs, sans écran.
 *
 * Quand la section Amis est seule à l'écran, une seconde rangée de puces la filtre par cercle et par présence :
 * Tous · Sang n · Proches n · Amis n · Connaissances n · En ligne n. Une puce vide ne paraît pas ; sans aucune puce à
 * côté de « Tous », la rangée ne se pose pas. Le filtre retient, le tri range : les deux se combinent.
 */

export type FriendsFilter = 'all' | FriendsOrderCircle | 'online';

/** Une puce de filtre : son filtre, et le compte des amis qu'il retient (`null` pour « Tous »). */
export type FriendsFilterChip = { readonly filter: FriendsFilter; readonly count: number | null };

export type FriendsFilterFacts = { readonly circle?: string | null | undefined; readonly online?: boolean | null | undefined };

const retains = (filter: FriendsFilter, facts: FriendsFilterFacts): boolean => {
  if (filter === 'all') return true;
  return filter === 'online' ? facts.online === true : facts.circle === filter;
};

/**
 * Les puces de la rangée : « Tous », puis chaque cercle qui compte des amis, du plus proche au moins proche, puis
 * « En ligne ». Sans aucune puce à côté de « Tous », aucune puce.
 */
export function friendsFilterChips<T>(friends: readonly T[], factsOf: (friend: T) => FriendsFilterFacts): readonly FriendsFilterChip[] {
  const facts = friends.map(factsOf);
  const narrowing = ([...FRIENDS_ORDER_CIRCLES, 'online'] as const).flatMap((filter) => {
    const count = facts.filter((friend) => retains(filter, friend)).length;
    return count > 0 ? [{ filter, count }] : [];
  });
  return narrowing.length === 0 ? [] : [{ filter: 'all', count: null }, ...narrowing];
}

/** Le filtre en vigueur : celui demandé si sa puce paraît encore, sinon « Tous ». */
export const resolveFriendsFilter = (requested: FriendsFilter, chips: readonly FriendsFilterChip[]): FriendsFilter =>
  chips.some((chip) => chip.filter === requested) ? requested : 'all';

/** Les amis que le filtre retient, dans l'ordre remis. */
export function applyFriendsFilter<T>(filter: FriendsFilter, friends: readonly T[], factsOf: (friend: T) => FriendsFilterFacts): readonly T[] {
  return filter === 'all' ? friends : friends.filter((friend) => retains(filter, factsOf(friend)));
}
