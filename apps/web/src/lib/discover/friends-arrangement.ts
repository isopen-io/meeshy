import {
  availableFriendsOrders,
  friendsOrderGroups,
  friendsOrderSections,
  orderFriends,
  resolveFriendsOrder,
  type FriendsOrderFacts,
  type FriendsOrderGroup,
  type FriendsOrderKey,
  type FriendsOrderSections,
} from '@meeshy/shared/utils/friends-order';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { applyFriendsFilter, friendsFilterChips, resolveFriendsFilter, type FriendsFilter, type FriendsFilterChip } from './friends-filter';
import type { MyFriend } from './my-friends';
import { shownNameOf } from './view';

/**
 * **LA SECTION AMIS RANGÉE** (#22742, vue Amis v3, L1–L5 et M1 ; iso `FriendsArrangement` iOS) — pure, sans écran.
 *
 * La vue Amis et « Mes amis » ne rangent rien elles-mêmes : elles remettent leurs amis, le tri gardé sur l'appareil,
 * le filtre touché et ce qu'elles savent de chacun (`FriendsOrderFacts`) ; la règle rend ce que le rail et la liste
 * posent. Le classement est la loi PARTAGÉE (`@meeshy/shared/utils/friends-order`, rejouée sur
 * `packages/shared/design/friends/friends-order-vectors.json`) : le web la consomme, il ne la réécrit pas.
 *
 * - **Le tri** range partout où mes amis paraissent ; un tri dont la donnée n'est servie pour aucun ami, ou que ce
 *   client n'offre pas, ne paraît pas au menu, et un choix gardé qui n'y paraît plus retombe sur l'alphabet.
 * - **Les filtres** ne se posent que lorsque la section Amis est seule à l'écran ; ils retiennent, le tri range.
 * - **Les en-têtes** : les lettres sous l'alphabet, un en-tête par cercle sous le cercle, aucun ailleurs.
 * - **Pendant une recherche**, l'ordre de la recherche reste : ni tri, ni filtre, ni en-tête.
 */

/** Les tris que ce client pose au menu « Classer » : ceux dont il lit la donnée. Le niveau, le rang et l'ancienneté
 *  arrivent avec la lecture groupée du jeu et de `friendsSince`. */
export const SHOWN_FRIENDS_ORDERS = ['alphabet', 'streak', 'circle', 'activity'] as const satisfies readonly FriendsOrderKey[];

export type ShownFriendsOrder = (typeof SHOWN_FRIENDS_ORDERS)[number];

/** « Classer » se pose dès qu'il y a de quoi ranger : deux amis au moins. */
export const FRIENDS_ORDER_MIN_ROWS = 2;

export type FriendsOrderChoiceOf<K extends FriendsOrderKey> = { readonly key: K; readonly reversed: boolean };

export type FriendsArrangement<T, K extends FriendsOrderKey = FriendsOrderKey> = {
  /** Les tris du menu « Classer », dans son ordre. */
  readonly available: readonly K[];
  /** Le tri en vigueur. */
  readonly choice: FriendsOrderChoiceOf<K>;
  /** Les puces de filtre ; vide : la rangée ne se pose pas. */
  readonly chips: readonly FriendsFilterChip[];
  /** Le filtre en vigueur. */
  readonly filter: FriendsFilter;
  /** Les amis que le filtre retient, rangés par le tri. */
  readonly friends: readonly T[];
  /** Les en-têtes de la liste : lettres, cercles, ou aucun. */
  readonly sections: FriendsOrderSections;
  /** Les mêmes amis sous leurs en-têtes, par suites voisines ; sans en-tête, un seul groupe. */
  readonly groups: readonly FriendsOrderGroup<T>[];
};

export function friendsArrangementOf<T, K extends FriendsOrderKey = FriendsOrderKey>(params: {
  readonly friends: readonly T[];
  /** Les tris que ce client sait poser (ceux dont il lit la donnée), l'alphabet en tête : c'est le tri de repli. */
  readonly offered: readonly [K, ...K[]];
  /** Le tri gardé sur l'appareil, tel que relu. */
  readonly stored: { readonly key?: unknown; readonly reversed?: unknown } | null | undefined;
  /** La puce de filtre touchée ; elle retombe sur « Tous » si elle ne paraît plus. */
  readonly requestedFilter: FriendsFilter;
  /** La section de mes amis est seule à l'écran. */
  readonly alone: boolean;
  readonly searching: boolean;
  /** La langue du lecteur : elle range les noms. */
  readonly locale: string;
  /** Ce que la vue sait de chaque ami — rien n'est deviné. */
  readonly factsOf: (friend: T) => FriendsOrderFacts;
}): FriendsArrangement<T, K> {
  const read = new Map(params.friends.map((friend) => [friend, params.factsOf(friend)] as const));
  const factsOf = (friend: T): FriendsOrderFacts => read.get(friend) ?? params.factsOf(friend);
  const served = availableFriendsOrders(params.friends, factsOf);
  const available = params.offered.filter((key) => served.includes(key));
  const resolved = resolveFriendsOrder(params.stored, available);
  const kept = available.find((key) => key === resolved.key);
  const choice: FriendsOrderChoiceOf<K> = kept === undefined ? { key: params.offered[0], reversed: false } : { key: kept, reversed: resolved.reversed };
  if (params.searching) {
    return { available, choice, chips: [], filter: 'all', friends: params.friends, sections: 'none', groups: params.friends.length === 0 ? [] : [{ header: null, items: params.friends }] };
  }
  const chips = params.alone ? friendsFilterChips(params.friends, factsOf) : [];
  const filter = resolveFriendsFilter(params.requestedFilter, chips);
  const retained = applyFriendsFilter(filter, params.friends, factsOf);
  const friends = orderFriends(retained, { key: choice.key, reversed: choice.reversed, locale: params.locale, factsOf });
  return { available, choice, chips, filter, friends, sections: friendsOrderSections(choice.key), groups: friendsOrderGroups(friends, { key: choice.key, factsOf }) };
}

/** « Classer » se pose : hors recherche, avec de quoi ranger. */
export const showsFriendsOrder = (params: { readonly friends: number; readonly searching: boolean }): boolean =>
  !params.searching && params.friends >= FRIENDS_ORDER_MIN_ROWS;

/** Le tri que l'appareil garde quand on touche une entrée du menu : un autre tri part dans son sens naturel. */
export const choosingFriendsOrder = <K extends FriendsOrderKey>(current: FriendsOrderChoiceOf<K>, key: K): FriendsOrderChoiceOf<K> =>
  key === current.key ? current : { key, reversed: false };

/** « Inverser l'ordre » : le même tri, retourné. */
export const reversingFriendsOrder = <K extends FriendsOrderKey>(current: FriendsOrderChoiceOf<K>): FriendsOrderChoiceOf<K> => ({ key: current.key, reversed: !current.reversed });

/**
 * Ce que le web sait d'un ami pour le ranger et le filtrer : son nom affiché, les jours de notre flamme, mon cercle
 * avec lui, sa présence vivante. Chaque donnée absente reste absente — elle ne compte ni au tri ni au filtre.
 */
export function friendOrderFactsOf(params: {
  readonly friend: MyFriend;
  /** Les jours de la série en cours (`friendFlameDays`), `null` sans série. */
  readonly flameDays: number | null;
  /** La présence que la ligne affiche. */
  readonly presence: UserPresenceStatus;
  /** Sa dernière activité servie par la présence vivante ; `null` : non servie. */
  readonly lastActiveAt: string | null;
}): FriendsOrderFacts {
  return {
    name: shownNameOf(params.friend.person) ?? '',
    streakDays: params.flameDays,
    circle: params.friend.level,
    online: params.presence === 'online',
    lastActiveAt: params.lastActiveAt,
  };
}
