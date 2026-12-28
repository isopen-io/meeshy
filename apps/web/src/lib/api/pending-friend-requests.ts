import { hashKey, type QueryClient } from '@tanstack/react-query';

import type { FriendRequestRecord, FriendRequestsData, FriendRequestsPage } from './friend-requests';
import type { ApiResult } from './http';

/**
 * **LES DEMANDES EN ATTENTE, REÇUES ET ENVOYÉES, EN UNE LECTURE** (#26653) — les deux paniers partaient par paires à
 * chaque reprise. Une lecture `direction=any` sert les deux ; chaque panier garde sa clé, ses pages et ses écritures
 * optimistes (`friend-actions.ts`).
 *
 * - **Le compte des reçues reste juste** : la page commune plafonne à cent lignes pour les DEUX sens. Si elle ne suffit
 *   pas, ou si la passerelle la refuse, chaque sens se lit chez lui jusqu'à la fin de l'onglet.
 * - **Rien de plus récent n'est effacé** : la moitié non demandée n'entre au cache que s'il ne la tient pas, ou s'il la
 *   tient périmée depuis avant le départ de la lecture.
 * - **La lecture en vol appartient à la session qui l'a lancée** : un changement de compte ou une déconnexion vide le
 *   cache, et la coupe. Le transport ne règle jamais la réponse d'un compte quitté : la rejoindre au retour laissait
 *   les demandes sans réponse jusqu'au rechargement. Même règle que `FriendshipCache.clear()` (iOS, Android).
 * - **Elle ne dit rien de ce qui est arrivé après son départ** : un panier périmé pendant le vol se relit, et la réponse
 *   d'avant n'efface pas sa marque. Une panne garde son recul (`query-retry.ts`) : la relecture vient avec le rejeu.
 */

export type PendingBucket = 'received' | 'sent';

type Reading = Promise<ApiResult<FriendRequestsPage>>;

export type PendingRead = {
  readonly client: QueryClient;
  /** Qui parle, relu à chaque départ : une demande relancée part pour le compte courant, jamais pour celui qui l'a posée. */
  readonly identity: () => string | null;
  readonly bucket: PendingBucket;
  readonly keyOf: (bucket: PendingBucket) => readonly unknown[];
  readonly staleTime: number;
  /** Le signal de CETTE demande : la lecture commune, elle, sert les deux paniers et a le sien. */
  readonly signal?: AbortSignal;
  readonly together: (signal: AbortSignal) => Reading;
  readonly alone: () => Reading;
};

type Flight = {
  readonly identity: string;
  readonly startedAt: number;
  readonly reading: Reading;
  /** Les moitiés que cette lecture peut encore servir, et si une demande a déjà pris la sienne. Absente : périmée en vol. */
  readonly halves: Map<PendingBucket, 'free' | 'taken'>;
  /** Coupée par une lecture plus neuve : ce que le réseau rend alors n'est ni une panne ni un refus. */
  readonly cut: () => boolean;
  readonly abandon: () => void;
};

const inFlight = new WeakMap<QueryClient, Flight>();
const apart = new WeakMap<QueryClient, string>();

const REGISTERED = /^u:(.+)$/;

const halfOf = (requests: readonly FriendRequestRecord[], bucket: PendingBucket, readerId: string): FriendRequestsPage => ({
  requests: requests.filter(({ senderId, receiverId }) => (bucket === 'received' ? receiverId : senderId) === readerId),
  nextCursor: null,
});

const otherThan = (bucket: PendingBucket): PendingBucket => (bucket === 'received' ? 'sent' : 'received');

const isRefusal = (status: number): boolean => status >= 400 && status < 500 && status !== 401 && status !== 429;

function depart({ client, keyOf, together }: PendingRead, identity: string): Flight {
  const halves: Flight['halves'] = new Map([['received', 'free'], ['sent', 'free']]);
  const bucketOf = new Map([...halves.keys()].map((bucket) => [hashKey(keyOf(bucket)), bucket]));
  const network = new AbortController();
  const stopWatching = client.getQueryCache().subscribe((event) => {
    const bucket = bucketOf.get(event.query.queryHash);
    if (bucket === undefined) return;
    if (event.type === 'removed') flight.abandon();
    if (event.type === 'updated' && event.action.type === 'invalidate') halves.delete(bucket);
  });
  const land = (): void => {
    stopWatching();
    if (inFlight.get(client) === flight) inFlight.delete(client);
  };
  const flight: Flight = {
    identity,
    startedAt: Date.now(),
    reading: together(network.signal),
    halves,
    cut: () => network.signal.aborted,
    abandon: () => {
      halves.clear();
      land();
      network.abort();
    },
  };
  inFlight.set(client, flight);
  void flight.reading.then(land, land);
  return flight;
}

/**
 * TanStack n'annonce pas une invalidation déjà posée. Un panier qu'on n'a encore jamais lu n'a rien à protéger : sa marque
 * se lève au départ, pour que le prochain événement s'entende.
 */
function hearNextEvent(client: QueryClient, queryKey: readonly unknown[]): void {
  const query = client.getQueryCache().find({ queryKey });
  if (query?.state.isInvalidated === true && query.state.data === undefined) query.setState({ isInvalidated: false });
}

/**
 * La lecture en vol, si elle peut encore servir ce panier ; sinon une neuve, qui la remplace. Un panier DÉJÀ périmé n'a pas
 * entendu ce qui est arrivé pendant le vol : il ne monte que si l'autre panier attend encore cette lecture, car un
 * événement l'aurait relancée.
 */
function boarded(read: PendingRead, identity: string): Flight {
  const { client, bucket, keyOf } = read;
  const other = otherThan(bucket);
  const flying = inFlight.get(client);
  const half = flying?.identity === identity ? flying.halves.get(bucket) : undefined;
  const outdated = client.getQueryState(keyOf(bucket))?.isInvalidated === true;
  const awaited = half === 'free' && flying?.halves.has(other) === true && client.getQueryState(keyOf(other))?.fetchStatus === 'fetching';
  const joins = flying !== undefined && half !== undefined && (!outdated || awaited);
  if (!joins) flying?.abandon();
  const flight = joins ? flying : depart(read, identity);
  flight.halves.set(bucket, 'taken');
  hearNextEvent(client, keyOf(bucket));
  return flight;
}

function keepOther({ client, keyOf, staleTime }: PendingRead, other: PendingBucket, page: FriendRequestsPage, startedAt: number): void {
  const held = client.getQueryState<FriendRequestsData>(keyOf(other));
  const outdated = held?.data === undefined || held.isInvalidated || held.dataUpdatedAt + staleTime <= startedAt;
  if (!outdated || held?.fetchStatus === 'fetching' || (held?.dataUpdatedAt ?? 0) >= startedAt) return;
  client.setQueryData<FriendRequestsData>(keyOf(other), { pages: [page], pageParams: [null] });
}

export async function readPendingRequests(read: PendingRead): Reading {
  const { client, bucket, signal, alone } = read;
  const identity = read.identity();
  const readerId = identity === null ? undefined : REGISTERED.exec(identity)?.[1];
  if (identity === null || readerId === undefined || apart.get(client) === identity) return alone();
  const { reading, startedAt, halves, cut } = boarded(read, identity);
  const answer = await reading;
  if (signal?.aborted === true) return answer;
  if (cut()) return readPendingRequests(read);
  if (answer.ok ? answer.data.nextCursor !== null : isRefusal(answer.status)) {
    apart.set(client, identity);
    return alone();
  }
  if (!answer.ok) return answer;
  if (!halves.has(bucket)) return readPendingRequests(read);
  const { requests } = answer.data;
  const other = otherThan(bucket);
  if (halves.has(other)) keepOther(read, other, halfOf(requests, other, readerId), startedAt);
  return { ok: true, data: halfOf(requests, bucket, readerId) };
}
