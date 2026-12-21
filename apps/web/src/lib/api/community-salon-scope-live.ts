import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { Conversation } from '@meeshy/shared/types/conversation';

import { CONVERSATIONS_QUERY_KEY, conversationQueryKey, patchConversationDetail } from './conversations';

/**
 * **LA PORTÉE @ D'UN SALON SUIT SA COMMUNAUTÉ** (#24810) — `openCommunity`,
 * servi par la fiche du salon (`GET /conversations/:id`, #24603), n'était relu
 * qu'à l'ouverture du fil : une communauté rendue privée, supprimée ou
 * désactivée laissait la liste @ proposer en local des contacts non membres
 * jusqu'au prochain rechargement. La passerelle reste seule juge à l'envoi ;
 * ceci aligne seulement ce que l'écran PROPOSE.
 *
 * Les événements `community:*` ne nomment pas les salons : la fiche se
 * retrouve par son `communityId`, parmi les fiches de DÉTAIL en cache
 * (`['conversations', id]`). La liste ne porte pas `openCommunity`.
 *
 * Fermer est CERTAIN (une communauté privée, supprimée ou désactivée n'est
 * jamais ouverte) : la fiche est corrigée sur place, sans réseau, et le
 * journal du temps réel rejoue la correction sur une relecture déjà en vol.
 * Ouvrir ne l'est pas (la passerelle seule sait si la communauté est vivante) :
 * la fiche fermée se relit. Une fiche qui ne dit pas l'ouverture (serveur
 * antérieur) n'est pas touchée.
 */

const salonDetailsOf = (queryClient: QueryClient, communityId: string): readonly Conversation[] =>
  queryClient
    .getQueriesData<Conversation>({ queryKey: CONVERSATIONS_QUERY_KEY })
    .flatMap(([queryKey, data]: readonly [QueryKey, Conversation | undefined]) =>
      queryKey.length === 2 && data !== undefined && data.communityId === communityId && typeof data.openCommunity === 'boolean'
        ? [data]
        : [],
    );

export function closeCommunitySalonsScope(queryClient: QueryClient, communityId: string): void {
  salonDetailsOf(queryClient, communityId)
    .filter((salon) => salon.openCommunity === true)
    .forEach((salon) => patchConversationDetail(queryClient, salon.id, (current) => ({ ...current, openCommunity: false })));
}

export function rereadClosedCommunitySalons(queryClient: QueryClient, communityId: string): void {
  salonDetailsOf(queryClient, communityId)
    .filter((salon) => salon.openCommunity === false)
    .forEach((salon) => void queryClient.invalidateQueries({ queryKey: conversationQueryKey(salon.id), exact: true }));
}
