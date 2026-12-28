import { matchQuery, onlineManager, type Query, type QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { SocketClient } from '@/lib/net/socket';

import { CONVERSATIONS_QUERY_KEY } from './conversations-reread';
import { forgetOwnReads } from './own-reads';
import { asksForMore, isListOrLiveThread } from './realtime-thread-catch-up';
import { installReturnAuthority, LIVE_NET_MS, type ReturningQuery } from './return-rereads';

/**
 * **CE QUE LE TEMPS RÉEL TIENT, IL LE RATTRAPE SEUL** (#26647). Au retour, la
 * réauthentification du socket relit la liste et chaque famille de
 * `CATCH_UP_FAMILIES`, une fois les salles rejointes : c'est le bon moment, et
 * le seul nécessaire. Trois états par connexion :
 *
 * - `live` — authentifié sans interruption : les évènements ont tout apporté,
 *   un retour ne relit que ce qui a plus de `LIVE_NET_MS` (ce qu'aucun
 *   évènement ne dit) ou ce qu'une invalidation a périmé ;
 * - `awaited` — la connexion est coupée ou se prouve : son rattrapage arrive,
 *   rien ne le double ;
 * - `down` — jamais authentifiée, ou pas revenue en `RETURN_NET_MS`, réseau
 *   présent : les relectures ordinaires reprennent. Après un retour, ce délai
 *   les joue une fois lui-même ; un réseau revenu sous un socket qui se croit
 *   encore connecté passe par là.
 */
export const RETURN_NET_MS = 6_000;
/** Une famille relue depuis moins longtemps que cela ne repart pas quand le délai la rattrape. */
const NET_FRESH_MS = 30_000;

type Family = { readonly queryKey: readonly unknown[]; readonly exact: boolean };

export type LiveReturn = {
  /** Un retour — réseau, premier plan — attend la preuve ou la réauthentification du socket. */
  readonly returning: () => void;
  /** Le socket a prouvé qu'il n'a jamais été coupé : il n'y a rien à rattraper. */
  readonly proven: () => void;
};

export type LiveCoverage = LiveReturn & { readonly dispose: () => void };

export function bindLiveCoverage(params: {
  readonly socket: SocketClient;
  readonly queryClient: QueryClient;
  readonly families: readonly Family[];
  readonly now: () => number;
  readonly scheduleTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeoutFn: (handle: unknown) => void;
}): LiveCoverage {
  const { socket, queryClient, now } = params;
  const families: readonly Family[] = [{ queryKey: CONVERSATIONS_QUERY_KEY, exact: false }, ...params.families];
  const isAmong = (tied: readonly Family[], query: ReturningQuery): boolean => {
    const cached = queryClient.getQueryCache().get(query.queryHash);
    return cached === query && tied.some((family) => matchQuery(family, cached));
  };
  let authenticatedOnce = false;
  let status: 'live' | 'awaited' | 'down' = 'down';
  let cut = false;
  let span: object = {};
  let net: { readonly handle: unknown; readonly rereads: boolean } | null = null;

  const outlived = ({ state }: ReturningQuery): boolean => state.isInvalidated || now() - state.dataUpdatedAt > LIVE_NET_MS;
  const reread = (predicate: (query: Query) => boolean): void => {
    for (const { queryKey, exact } of families) {
      void queryClient.refetchQueries({ queryKey, exact, type: 'active', predicate }, { cancelRefetch: false });
    }
  };
  const disarm = (): void => {
    if (net !== null) params.clearTimeoutFn(net.handle);
    net = null;
  };
  /* Hors réseau, l'attente continue : le retour du réseau en armera une autre. */
  const awaitReturn = (rereads: boolean): void => {
    disarm();
    status = 'awaited';
    const expire = (): void => {
      net = null;
      if (!onlineManager.isOnline()) return;
      status = cut || !socket.connected ? 'down' : 'live';
      if (rereads) reread((query) => query.isStaleByTime(NET_FRESH_MS));
    };
    net = { handle: params.scheduleTimeout(expire, RETURN_NET_MS), rereads };
  };

  const uninstall = installReturnAuthority({
    queryClient,
    holds: () => status === 'live',
    span: () => span,
    rereads: (query) => {
      if (!isAmong(families, query)) return undefined;
      if (status === 'down') return true;
      return status === 'live' && outlived(query);
    },
    /* Le rattrapage d'`authenticated` (`socket.ts`) : la première connexion ne relit des conversations que la liste, les fiches et les fils vivants. */
    relaunches: (query) => {
      if (status === 'live' || asksForMore(query)) return false;
      return authenticatedOnce ? isAmong(families, query) : isListOrLiveThread(query.queryKey) || isAmong(params.families, query);
    },
  });

  const onAuthenticated = (): void => {
    disarm();
    cut = false;
    authenticatedOnce = true;
    span = {};
    status = 'live';
  };
  /* Une coupure peut précéder la PREMIÈRE authentification : ce que la page a lu avant elle ne dispense de rien (#26652). */
  const onDisconnect = (): void => {
    cut = true;
    forgetOwnReads(queryClient);
    if (status === 'live') awaitReturn(false);
  };
  socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
  socket.on<unknown>('disconnect', onDisconnect);

  return {
    returning: () => {
      forgetOwnReads(queryClient);
      if (status !== 'down' && net?.rereads !== true) awaitReturn(true);
    },
    proven: () => {
      if (status !== 'awaited' || cut) return;
      disarm();
      status = 'live';
      reread(outlived);
    },
    dispose: () => {
      disarm();
      uninstall();
      forgetOwnReads(queryClient);
      socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
      socket.off<unknown>('disconnect', onDisconnect);
    },
  };
}
