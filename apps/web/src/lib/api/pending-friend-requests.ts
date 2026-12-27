import type { QueryClient } from '@tanstack/react-query';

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
 */

export type PendingBucket = 'received' | 'sent';

type Read = () => Promise<ApiResult<FriendRequestsPage>>;

export type PendingRead = {
  readonly client: QueryClient;
  readonly identity: string | null;
  readonly bucket: PendingBucket;
  readonly keyOf: (bucket: PendingBucket) => readonly unknown[];
  readonly staleTime: number;
  readonly together: Read;
  readonly alone: Read;
};

type Joint = { readonly identity: string; readonly startedAt: number; readonly reading: Promise<ApiResult<FriendRequestsPage>> };

const inFlight = new WeakMap<QueryClient, Joint>();
const apart = new WeakMap<QueryClient, string>();

const REGISTERED = /^u:(.+)$/;

const halfOf = (requests: readonly FriendRequestRecord[], bucket: PendingBucket, readerId: string): FriendRequestsPage => ({
  requests: requests.filter(({ senderId, receiverId }) => (bucket === 'received' ? receiverId : senderId) === readerId),
  nextCursor: null,
});

const isRefusal = (status: number): boolean => status >= 400 && status < 500 && status !== 401 && status !== 429;

function joined({ client, together }: PendingRead, identity: string): Joint {
  const flying = inFlight.get(client);
  if (flying?.identity === identity) return flying;
  const joint = { identity, startedAt: Date.now(), reading: together() };
  inFlight.set(client, joint);
  const land = (): void => {
    if (inFlight.get(client) === joint) inFlight.delete(client);
  };
  void joint.reading.then(land, land);
  return joint;
}

function keepOther({ client, keyOf, staleTime, bucket }: PendingRead, page: FriendRequestsPage, startedAt: number): void {
  const other: PendingBucket = bucket === 'received' ? 'sent' : 'received';
  const held = client.getQueryState<FriendRequestsData>(keyOf(other));
  const outdated = held?.data === undefined || held.isInvalidated || held.dataUpdatedAt + staleTime <= startedAt;
  if (!outdated || held?.fetchStatus === 'fetching' || (held?.dataUpdatedAt ?? 0) >= startedAt) return;
  client.setQueryData<FriendRequestsData>(keyOf(other), { pages: [page], pageParams: [null] });
}

export async function readPendingRequests(read: PendingRead): Promise<ApiResult<FriendRequestsPage>> {
  const { client, identity, bucket, alone } = read;
  const readerId = identity === null ? undefined : REGISTERED.exec(identity)?.[1];
  if (identity === null || readerId === undefined || apart.get(client) === identity) return alone();
  const { reading, startedAt } = joined(read, identity);
  const answer = await reading;
  if (answer.ok ? answer.data.nextCursor !== null : isRefusal(answer.status)) {
    apart.set(client, identity);
    return alone();
  }
  if (!answer.ok) return answer;
  const { requests } = answer.data;
  keepOther(read, halfOf(requests, bucket === 'received' ? 'sent' : 'received', readerId), startedAt);
  return { ok: true, data: halfOf(requests, bucket, readerId) };
}
