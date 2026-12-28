/**
 * **LA FAMILLE DES CLÉS D'AMITIÉ** (#6363, #6321) — le préfixe que partagent
 * les trois paniers de demandes (`friend-requests.ts`) et les bloqués
 * (`blocks.ts`). Module SANS dépendance : le temps réel (`socket.ts`)
 * l'importe pour invalider la famille sans emporter le port, ses décodeurs ni
 * `zod` dans son chunk (`budgets.json › realtime`, `dynamic_only`).
 */
export const FRIENDS_QUERY_PREFIX = ['friends'] as const;

/**
 * Le panier des BLOQUÉS et la fenêtre de fraîcheur de la famille, ici pour la
 * même raison (#10593) : la liste des conversations lit le panier (le menu
 * d'une ligne dit « Bloquer » ou « Débloquer ») sans emporter le port ni
 * `zod` dans son chunk — elle charge le port à la demande. `blocks.ts` et
 * `friend-requests.ts` les réexportent ; le raisonnement des cinq minutes est
 * écrit chez `friend-requests.ts`.
 */
export const BLOCKED_USERS_QUERY_KEY = [...FRIENDS_QUERY_PREFIX, 'blocked'] as const;

export const FRIENDS_STALE_TIME = 5 * 60_000;

/** Les trois paniers de demandes — reçues, envoyées, acceptées (`friendRequestsQueryKey`, `friend-requests.ts`). */
export const FRIEND_REQUESTS_QUERY_ROOT = [...FRIENDS_QUERY_PREFIX, 'requests'] as const;

/** « Mes cercles » (#13938, `relations.ts`) — dans la famille : une demande acceptée, refusée ou annulée relit aussi les cercles. */
export const RELATION_LINKS_QUERY_KEY = [...FRIENDS_QUERY_PREFIX, 'relations'] as const;

/** Les personnes suggérées (`friend-suggestions.ts`) — la porte « Amis », au premier rendu, lit cette entrée sans emporter le port (#26118). */
export const FRIEND_SUGGESTIONS_QUERY_KEY = [...FRIENDS_QUERY_PREFIX, 'suggestions'] as const;

/**
 * **CE QU'UNE COUPURE DU TEMPS RÉEL A PU FAIRE MANQUER À LA FAMILLE** (#26647) — les branches qu'un événement
 * nourrit, relues à chaque (ré)authentification (`CATCH_UP_FAMILIES`, `socket.ts`) :
 *
 * - les DEMANDES : `friend-request:new`, `:cancelled`, `:accepted`, `:rejected` ;
 * - les CERCLES, porte de montée comprise : les quatre mêmes, et `relation:level-raised` ;
 * - les BLOQUÉS : `user:blocked-by-me` et `:unblocked-by-me`, mes gestes faits ailleurs (#19366).
 *
 * Les SUGGESTIONS (une fournée par jour) n'y sont pas : elles se relisent à leur fenêtre de cinq minutes, comme sur iOS
 * et Android, où aucune reconnexion ne les relit. Une
 * personne liée ou demandeuse pendant la coupure quitte les suggestions par les demandes et les cercles
 * (`suggestedPeopleOf`), et n'y revient pas quand on lui répond (`suggestionsAnsweredBy`, `friend-actions.ts`).
 * `socket-friends-catch-up.test.ts` exige une décision pour toute branche neuve.
 */
export const FRIENDS_CATCH_UP_ROOTS = [FRIEND_REQUESTS_QUERY_ROOT, RELATION_LINKS_QUERY_KEY, BLOCKED_USERS_QUERY_KEY] as const;
