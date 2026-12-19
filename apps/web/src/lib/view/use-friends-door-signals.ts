import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { flattenFriendRequests, friendRequestsQueryKey, type FriendRequestsData } from '@/lib/api/friend-requests';
import { notificationListKey, type NotificationsInfiniteData } from '@/lib/api/notifications';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { sessionStore } from '@/lib/api/session';
import { FRIENDS_DOOR_ROTATION_MS, friendsDoorSignalAt, friendsDoorSignals, type FriendsDoorLevel } from '@/lib/relations/friends-door-signals';
import { createIntervalClock, type IntervalClock } from '@/lib/view/interval-clock';

/**
 * **LES NIVEAUX QUE LE BOUTON AMIS SIGNALE, LUS LÀ OÙ ILS VIVENT DÉJÀ** (#22738) — la règle est
 * `friendsDoorSignals` ; ce crochet ne fait que lui remettre ses trois sources :
 *
 * - les demandes reçues : le panier `received`, la même entrée de cache que le chiffre du bouton
 *   (`use-pending-friend-requests.ts`), observée sans seconde requête ;
 * - les liens de relation : `GET /relations`, la requête de « Mes cercles », revalidée ici toutes les cinq minutes
 *   au plus (le temps réel invalide déjà la famille) ;
 * - les promotions en Connaissance non lues : les lignes `relation_acquaintance` non lues de la cloche DÉJÀ EN
 *   CACHE (liste « Toutes ») — aucune requête ; une cloche jamais ouverte ne signale rien.
 */

const ACQUAINTANCE_NOTIFICATION = 'relation_acquaintance';
const LINKS_STALE_TIME = 5 * 60_000;

const subscribe = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

const readReceived = (): FriendRequestsData | undefined => appQueryClient.getQueryData<FriendRequestsData>(friendRequestsQueryKey('received'));

const readBell = (): NotificationsInfiniteData | undefined => appQueryClient.getQueryData<NotificationsInfiniteData>(notificationListKey('all'));

const unreadAcquaintancesOf = (bell: NotificationsInfiniteData | undefined): number =>
  (bell?.pages ?? []).flatMap((page) => page.notifications).filter((notification) => notification.type === ACQUAINTANCE_NOTIFICATION && !notification.state.isRead).length;

export function useFriendsDoorSignals(): readonly FriendsDoorLevel[] {
  const authenticated = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const received = useSyncExternalStore(subscribe, readReceived, readReceived);
  const bell = useSyncExternalStore(subscribe, readBell, readBell);
  const links = useQuery({ ...relationLinksQueryOptions(apiDeps), staleTime: LINKS_STALE_TIME, enabled: apiDeps.source === 'fixtures' || authenticated }, appQueryClient);
  const requests = useMemo(() => flattenFriendRequests(received), [received]);
  const unreadAcquaintances = useMemo(() => unreadAcquaintancesOf(bell), [bell]);
  return useMemo(() => friendsDoorSignals({ requests, links: links.data ?? [], unreadAcquaintances }), [requests, links.data, unreadAcquaintances]);
}

/** L'horloge PARTAGÉE de la rotation : un seul minuteur pour toutes les portes montées, arrêté quand rien ne tourne. */
export const friendsDoorClock = createIntervalClock(FRIENDS_DOOR_ROTATION_MS);

/** Le niveau que la pastille montre : un seul ne tourne pas (aucun minuteur) ; plusieurs changent à chaque tour. */
export function useFriendsDoorLevel(signals: readonly FriendsDoorLevel[], clock: IntervalClock = friendsDoorClock): FriendsDoorLevel | null {
  const [turn, setTurn] = useState(0);
  const rotates = signals.length > 1;
  useEffect(() => {
    if (!rotates) return undefined;
    setTurn(0);
    return clock.subscribe(() => setTurn((current) => current + 1));
  }, [rotates, clock]);
  return friendsDoorSignalAt(signals, rotates ? turn : 0);
}
