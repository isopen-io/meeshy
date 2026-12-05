import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import type { RelationLink } from '@/lib/api/relations';
import { CIRCLE_LEVELS, listedLinks, type CircleLevel } from '@/lib/relations/circles';
import type { ColdState } from '@/lib/view/cold-state';

import { shownNameOf } from './view';

/**
 * **« MES AMIS », LES RÈGLES PURES** (#21589) — V2 de la planche
 * `docs/product/vues-complexes-vue-finale.md`, miroir de `MyFriendsSections`
 * (`apps/ios/Meeshy/Features/Contacts/ContactsListViewModel.swift`). Sans état,
 * sans I/O, jouables sans écran.
 *
 * - **Qui** : l'autre partie de chaque demande ACCEPTÉE, lue dans le panier
 *   `accepted` que l'index de relation de la vue Amis lit déjà — une personne,
 *   une ligne, même si deux demandes acceptées la nomment.
 * - **Le niveau** : celui que la passerelle sert pour le lien (`GET /relations`),
 *   jamais un niveau deviné. Un ami sans lien servi n'a pas de niveau affiché.
 * - **L'ordre** : le nom sous lequel la personne s'affiche, puis son
 *   identifiant ; la présence se lit sur chaque ligne, elle ne trie ni ne filtre
 *   (comme iOS : une liste qui se réordonne à chaque connexion fuit sous le doigt).
 * - **La recherche** : à partir de deux caractères, elle filtre la liste sur
 *   place (nom donné, nom de profil, pseudo).
 * - **Le web n'a qu'une section** (« Sur Meeshy ») : sans carnet, ni « Carnet sur
 *   Meeshy » ni « À inviter » (D-62). Moins de trois sections, pas de rail (loi 15).
 */

export const MY_FRIENDS_MIN_QUERY = 2;

export type MyFriend = { readonly person: PersonSummary; readonly level: CircleLevel | null };

const LAST = '\u{FFFF}';

/** L'autre partie d'une demande acceptée, telle que la charge la sert ; aucune si le lecteur n'y figure pas. */
export function friendOf(request: FriendRequestRecord, viewerId: string | null): PersonSummary | null {
  if (viewerId === null) return null;
  if (request.senderId === viewerId) return request.receiver;
  if (request.receiverId === viewerId) return request.sender;
  return null;
}

export function myFriendsOf(params: {
  readonly viewerId: string | null;
  readonly accepted: readonly FriendRequestRecord[];
  readonly links: readonly RelationLink[];
}): readonly MyFriend[] {
  const levels = new Map(listedLinks(params.links).map((link) => [link.userId, link.effectiveLevel] as const));
  const people = params.accepted.flatMap((request) => {
    const person = friendOf(request, params.viewerId);
    return person === null || person.id === params.viewerId ? [] : [person];
  });
  const unique = people.filter((person, index) => people.findIndex((other) => other.id === person.id) === index);
  const sortKey = (person: PersonSummary): string => `${(shownNameOf(person) ?? LAST).toLocaleLowerCase()}${person.id}`;
  return unique
    .map((person) => [sortKey(person), { person, level: CIRCLE_LEVELS.find((level) => level === levels.get(person.id)) ?? null }] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, friend]) => friend);
}

const needleOf = (query: string): string | null => {
  const trimmed = query.trim().toLocaleLowerCase();
  return trimmed.length >= MY_FRIENDS_MIN_QUERY ? trimmed : null;
};

/** La recherche est active : deux caractères ou plus, sans les blancs. */
export const isFriendsSearch = (query: string): boolean => needleOf(query) !== null;

/** Les amis qui répondent à la recherche, ou tous sous deux caractères. */
export function matchingFriends(friends: readonly MyFriend[], query: string): readonly MyFriend[] {
  const needle = needleOf(query);
  if (needle === null) return friends;
  return friends.filter(({ person }) =>
    [person.username, person.displayName, person.contactName].some((text) => text !== null && text !== undefined && text.toLocaleLowerCase().includes(needle)),
  );
}

/** Ce que la ligne dit de la présence à la voix — le point de l'avatar la dit à l'œil. Hors ligne, rien. */
export type PresenceWord = 'online' | 'recent';

export function presenceWordOf(status: UserPresenceStatus): PresenceWord | null {
  if (status === 'online') return 'online';
  return status === 'offline' ? null : 'recent';
}

/**
 * Ce que l'écran peint : avant la première page, l'état froid (chargement,
 * erreur, hors ligne) ; ensuite, cache d'abord, la liste — vide, sans réponse à
 * la recherche, ou pleine.
 */
export type MyFriendsBody = 'loading' | 'error' | 'offline' | 'empty' | 'noMatch' | 'list';

export function myFriendsBodyOf(params: { readonly cold: ColdState; readonly total: number; readonly shown: number }): MyFriendsBody {
  if (params.cold !== 'ready') return params.cold;
  if (params.total === 0) return 'empty';
  return params.shown === 0 ? 'noMatch' : 'list';
}
