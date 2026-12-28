import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';

/**
 * **LES RÈGLES PURES DE LA VUE AMIS** (#6363, #21317) — ce que l'adresse
 * ouvre, et ce qu'une personne est pour le lecteur
 * (`UserRelationshipResolver`), sans DOM ni requête.
 */

export const DISCOVER_TAB_PARAM = 'onglet';
export const REQUEST_FILTER_PARAM = 'demandes';

/** Les trois vues de `/discover` : la liste des amis à traiter, et les deux listes à part. */
export type FriendsView = 'friends' | 'blocked' | 'circles';

/** La section qu'une adresse d'avant désignait, vers laquelle la liste se place à l'ouverture. */
export type FriendsFocus = 'received' | 'sent' | null;

export type FriendsDestination = { readonly view: FriendsView; readonly focus: FriendsFocus };

/**
 * **LES ADRESSES D'AVANT RESTENT SERVIES** (#21317, rétrocompatibilité #9223).
 * `/discover` portait quatre onglets dans `?onglet=` et un filtre dans
 * `?demandes=` ; c'est UNE liste désormais. Une notification déjà délivrée, un
 * lien du profil ou un favori ouvrent toujours le bon endroit :
 *
 * | adresse d'avant | ce qu'elle ouvre |
 * |---|---|
 * | `?onglet=requests` (`&demandes=received`) | la liste, placée sur « À répondre » |
 * | `?onglet=requests&demandes=sent` | la liste, placée sur « En attente » |
 * | `?onglet=blocked`, `?onglet=circles` | la liste à part, inchangée |
 * | `?onglet=discover`, absent, inconnu | la liste |
 */
export function friendsDestinationFromSearch(tab: string | null, filter: string | null): FriendsDestination {
  if (tab === 'blocked' || tab === 'circles') return { view: tab, focus: null };
  if (tab === 'requests') return { view: 'friends', focus: filter === 'sent' ? 'sent' : 'received' };
  return { view: 'friends', focus: null };
}

export type Relationship =
  | { readonly kind: 'self' }
  | { readonly kind: 'blocked' }
  | { readonly kind: 'friend' }
  | { readonly kind: 'pendingSent'; readonly request: FriendRequestRecord }
  | { readonly kind: 'pendingReceived'; readonly request: FriendRequestRecord }
  | { readonly kind: 'none' };

export type RelationshipIndex = {
  readonly viewerId: string | null;
  readonly blocked: ReadonlySet<string>;
  readonly friends: ReadonlySet<string>;
  readonly sent: ReadonlyMap<string, FriendRequestRecord>;
  readonly received: ReadonlyMap<string, FriendRequestRecord>;
};

/**
 * L'INDEX se bâtit depuis les MÊMES paniers que les sections de demandes et la
 * pastille : une personne passe « En attente » dans la recherche à l'instant où
 * la demande entre dans le panier des envoyées, et redevient « Ajouter » à
 * l'instant où elle en sort. Deux sources, et un geste aurait pu dire deux
 * états sur le même écran.
 */
export function relationshipIndexOf(params: {
  readonly viewerId: string | null;
  readonly received: readonly FriendRequestRecord[];
  readonly sent: readonly FriendRequestRecord[];
  readonly accepted: readonly FriendRequestRecord[];
  readonly blocked: readonly PersonSummary[];
}): RelationshipIndex {
  const { viewerId } = params;
  const otherParties = params.accepted.flatMap((request) => [request.senderId, request.receiverId].filter((id) => id !== viewerId));
  return {
    viewerId,
    blocked: new Set(params.blocked.map((person) => person.id)),
    friends: new Set(otherParties),
    sent: new Map(params.sent.map((request) => [request.receiverId, request])),
    received: new Map(params.received.map((request) => [request.senderId, request])),
  };
}

/** L'ordre d'`UserRelationshipResolver.resolve` puis de `FriendshipCache.status` : soi, bloqué, contact, envoyée, reçue. */
export function relationshipOf(index: RelationshipIndex, userId: string): Relationship {
  if (userId === index.viewerId) return { kind: 'self' };
  if (index.blocked.has(userId)) return { kind: 'blocked' };
  if (index.friends.has(userId)) return { kind: 'friend' };
  const sent = index.sent.get(userId);
  if (sent !== undefined) return { kind: 'pendingSent', request: sent };
  const received = index.received.get(userId);
  if (received !== undefined) return { kind: 'pendingReceived', request: received };
  return { kind: 'none' };
}

/**
 * QUI RESTE PROPOSÉ (iso `FriendSuggestionStrip.cards` Android) — une demande envoyée garde sa carte, « En attente » ;
 * une personne devenue amie, bloquée, ou qui a écrit la première quitte les suggestions.
 */
export const staysSuggested = ({ kind }: Relationship): boolean => kind === 'none' || kind === 'pendingSent';

/** Le nom de PROFIL : nom affiché, sinon identifiant, sinon rien. */
export function profileNameOf(person: PersonSummary | null): string | null {
  if (person === null) return null;
  return person.displayName ?? (person.username === '' ? null : person.username);
}

/**
 * **LE NOM SOUS LEQUEL UNE PERSONNE S'AFFICHE** (#21417) — le site unique : le
 * nom que le lecteur lui donne s'il n'est pas vide, sinon son nom de profil.
 */
export function shownNameOf(person: PersonSummary | null): string | null {
  const given = person?.contactName?.trim() ?? '';
  return given === '' ? profileNameOf(person) : given;
}

/** `sender?.name ?? "Inconnu"` d'iOS : le nom affiché, sinon le repli fourni par l'appelant. */
export function personNameOf(person: PersonSummary | null, unknown: string): string {
  return shownNameOf(person) ?? unknown;
}
