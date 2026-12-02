import { useInfiniteQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { friendRequestsQueryOptions, pendingRequestsOf } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';

/**
 * **LE COMPTE DES DEMANDES REÇUES** (#6321) — miroir de
 * `FriendshipCache.shared.pendingReceivedCount`. La porte « Amis » des
 * en-têtes le porte en pastille (`friends-door.tsx`, #21315) ; il a quitté
 * l'échelle flottante avec le barreau « Découvrir ».
 *
 * Il lit le panier `received` de `friend-requests.ts` — la MÊME entrée de cache
 * que la section « À répondre » de la vue Amis et le compte du profil (D-62) : accepter ou refuser
 * retire la ligne de ce panier au tap (`friend-actions.ts`), et la pastille
 * baisse dans la même image ; `friend-request:*` l'invalide (`socket.ts`).
 *
 * La page porte cent lignes : au-delà, le compte vaut 100 et la pastille dit
 * « 99+ » (`unreadBadgeText`) — jamais un nombre exact qu'on n'a pas lu.
 *
 * Sans session sur la passerelle, aucune requête : un 401 fermerait une
 * session qui n'existe pas.
 */
export function usePendingFriendRequestCount(): number {
  const authenticated = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const received = useInfiniteQuery(
    {
      ...friendRequestsQueryOptions(apiDeps, 'received'),
      enabled: apiDeps.source === 'fixtures' || authenticated,
      // AUCUN `staleTime` ici (#6981) — celui de `friendRequestsQueryOptions`
      // vaut cinq minutes (#6974), et le reposer à 30 s par-dessus le rendait
      // MORT-NÉ. `query-core` ne fait voter personne : `Query.onFocus()`
      // refetche dès qu'UN SEUL observateur juge la donnée périmée. Cet
      // observateur-ci étant monté sur chaque écran qui porte la porte « Amis », sa
      // surcharge suffisait à annuler la fenêtre pour tout le monde — et
      // l'entrée étant INFINIE, chaque focus rejouait TOUTES les pages
      // chargées, à cent lignes la page.
    },
    appQueryClient,
  );
  return pendingRequestsOf(received.data)?.count ?? 0;
}
