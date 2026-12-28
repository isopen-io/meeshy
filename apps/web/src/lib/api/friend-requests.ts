import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import * as directoryEndpoints from '@meeshy/shared/api/endpoints/directory';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { parseRequestLevel, type RelationRequestLevel } from '@meeshy/shared/types/relation';

import { servedRingOf } from '@/lib/profile-decor/served-ring';

import { unwrap } from './client';
import type { DataSource } from './config';
import { FRIEND_REQUESTS_QUERY_ROOT, FRIENDS_STALE_TIME } from './friends-keys';
import type { ApiResult, HttpTransport } from './http';
import { readPendingRequests } from './pending-friend-requests';

/**
 * **LE PORT DES DEMANDES D'AMITIÉ** (#6363, #6321) — miroir `FriendService`
 * (iOS, `packages/MeeshySDK/Sources/MeeshySDK/Services/FriendService.swift`)
 * et de ce que `FriendshipCache.hydrate` en tire.
 *
 * `GET directory.friendRequests?direction=&status=&limit=&cursor=`,
 * `POST` pour envoyer, `PATCH …/:id {action}` pour accepter, refuser, annuler
 * (`services/gateway/src/routes/directory/friend-requests.ts`). La route
 * DÉPRÉCIÉE `/friend-requests` n'est pas appelée : un client neuf ne s'inscrit
 * pas sur la liste des appelants qui retardent son retrait.
 *
 * **TROIS PANIERS, trois questions** — les demandes REÇUES en attente (la liste
 * « Reçues », la pastille de la porte « Amis » et le compte du profil lisent
 * CE panier et nul autre), les ENVOYÉES en attente, et les ACCEPTÉES dans les
 * deux sens (qui est déjà un contact). Chaque page porte cent lignes, le plafond
 * de la route (`LIMITE_MAX_DEMANDES`) : la passerelle ne sert aucun compte.
 *
 * **Une partie décodée est une PROJECTION.** La route charge `isOnline` et
 * `lastActiveAt` de chaque partie (gatées par `servirParties`, mais servies en
 * clair pour un ami). Le cache de requêtes est persisté (`query-client.ts`) et
 * la présence d'autrui n'y entre jamais (D-60) ; l'écran n'en peint aucune.
 */

export const FRIEND_REQUEST_BUCKETS = ['received', 'sent', 'accepted'] as const;
export type FriendRequestBucket = (typeof FRIEND_REQUEST_BUCKETS)[number];

export const FRIEND_REQUESTS_PAGE_SIZE = 100;

export type PersonSummary = {
  readonly id: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: string | null;
  /** Le contour équipé servi avec la personne (#10945) ; absent sans contour (#10946). */
  readonly ring?: ServedProfileDecorItem;
  /**
   * Le nom que LE LECTEUR donne à cette personne (#21417) : son carnet, ou son
   * choix. `null` = aucun ; ABSENT = la charge ne le sert pas (recherche,
   * bloqués, fiche publique), et la surface n'offre alors pas de le changer.
   */
  readonly contactName?: string | null;
};

export type FriendRequestRecord = {
  readonly id: string;
  readonly senderId: string;
  readonly receiverId: string;
  readonly status: string;
  readonly message: string | null;
  readonly createdAt: string;
  readonly sender: PersonSummary | null;
  readonly receiver: PersonSummary | null;
  /**
   * Le cran que la demande vise (#13933, #13938) — Connaissance, Proche ou Sang.
   * ABSENT = Ami, le sens historique d'une demande (`targetLevel` nul ou absent
   * sur le fil) ; une valeur illisible reste une demande simple, jamais un cran
   * inventé (iso `FriendRequest.requestedLevel`).
   */
  readonly targetLevel?: Exclude<RelationRequestLevel, 'FRIEND'>;
};

export type FriendRequestsPage = { readonly requests: readonly FriendRequestRecord[]; readonly nextCursor: string | null };
export type FriendRequestsData = InfiniteData<FriendRequestsPage, unknown>;
export type PendingRequests = { readonly count: number; readonly more: boolean };

export type FriendRequestsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export { FRIENDS_QUERY_PREFIX, FRIENDS_STALE_TIME } from './friends-keys';
export const friendRequestsQueryKey = (bucket: FriendRequestBucket) => [...FRIEND_REQUESTS_QUERY_ROOT, bucket] as const;

const optionalText = z.optional(z.nullable(z.string()));

const textOrNull = (value: string | null | undefined): string | null =>
  value === undefined || value === null || value.trim() === '' ? null : value;

const WirePerson = z.object({
  id: z.string().check(z.minLength(1)),
  username: z.string(),
  displayName: optionalText,
  avatar: optionalText,
  contactName: optionalText,
});

export function decodePerson(raw: unknown): PersonSummary | null {
  const parsed = WirePerson.safeParse(raw);
  if (!parsed.success) return null;
  const { id, username, displayName, avatar, contactName } = parsed.data;
  const ring = servedRingOf(raw);
  return {
    id,
    username,
    displayName: textOrNull(displayName),
    avatar: textOrNull(avatar),
    ...(ring === null ? {} : { ring }),
    ...(contactName === undefined ? {} : { contactName: textOrNull(contactName) }),
  };
}

const WireRequest = z.object({
  id: z.string().check(z.minLength(1)),
  senderId: z.string().check(z.minLength(1)),
  receiverId: z.string().check(z.minLength(1)),
  status: z.string(),
  message: optionalText,
  createdAt: z.string().check(z.refine((value) => Number.isFinite(Date.parse(value)))),
  sender: z.optional(z.unknown()),
  receiver: z.optional(z.unknown()),
  targetLevel: z.optional(z.unknown()),
});

const raisedLevelOf = (value: unknown): { readonly targetLevel?: Exclude<RelationRequestLevel, 'FRIEND'> } => {
  const level = parseRequestLevel(value);
  return level === null || level === 'FRIEND' ? {} : { targetLevel: level };
};

export function decodeFriendRequest(raw: unknown): FriendRequestRecord | null {
  const parsed = WireRequest.safeParse(raw);
  if (!parsed.success) return null;
  const wire = parsed.data;
  return {
    id: wire.id,
    senderId: wire.senderId,
    receiverId: wire.receiverId,
    status: wire.status,
    message: textOrNull(wire.message),
    createdAt: new Date(wire.createdAt).toISOString(),
    sender: decodePerson(wire.sender),
    receiver: decodePerson(wire.receiver),
    ...raisedLevelOf(wire.targetLevel),
  };
}

const WirePagination = z.object({ hasMore: z.optional(z.boolean()), nextCursor: optionalText });

const nextCursorOf = (pagination: unknown): string | null => {
  const parsed = WirePagination.safeParse(pagination);
  return parsed.success && parsed.data.hasMore === true ? textOrNull(parsed.data.nextCursor) : null;
};

/** Ce qu'une lecture demande : un panier, ou les deux paniers en attente à la fois (`pending-friend-requests.ts`). */
type FriendRequestsAsk = FriendRequestBucket | 'pending';

const BUCKET_QUERY: Readonly<Record<FriendRequestsAsk, { readonly direction: string; readonly status: string }>> = {
  pending: { direction: 'any', status: 'pending' },
  received: { direction: 'received', status: 'pending' },
  sent: { direction: 'sent', status: 'pending' },
  accepted: { direction: 'any', status: 'accepted' },
};

const listPath = (bucket: FriendRequestsAsk, cursor: string | null): string => {
  const query = new URLSearchParams({ ...BUCKET_QUERY[bucket], limit: String(FRIEND_REQUESTS_PAGE_SIZE) });
  if (cursor !== null) query.set('cursor', cursor);
  return `${directoryEndpoints.friendRequests}?${query.toString()}`;
};

const decodeAll = (raw: unknown): readonly FriendRequestRecord[] =>
  (Array.isArray(raw) ? raw : []).flatMap((row) => {
    const request = decodeFriendRequest(row);
    return request === null ? [] : [request];
  });

export async function loadFriendRequests(
  params: FriendRequestsDeps & { readonly bucket: FriendRequestsAsk; readonly cursor: string | null; readonly signal?: AbortSignal },
): Promise<ApiResult<FriendRequestsPage>> {
  if (__FIXTURES__ && params.source === 'fixtures' && params.bucket !== 'pending') {
    const { fixtureFriendRequests } = await import('./fixtures-friends');
    return { ok: true, data: { requests: fixtureFriendRequests(params.bucket), nextCursor: null } };
  }
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: listPath(params.bucket, params.cursor),
    ...(params.signal === undefined ? {} : { signal: params.signal }),
  });
  if (!result.ok) return result;
  return { ok: true, data: { requests: decodeAll(result.data), nextCursor: nextCursorOf(result.pagination) } };
}

type PageContext = { readonly client?: QueryClient; readonly pageParam: string | null; readonly signal?: AbortSignal };

const readBucket = async (deps: FriendRequestsDeps, bucket: FriendRequestBucket, { client, pageParam, signal }: PageContext): Promise<ApiResult<FriendRequestsPage>> => {
  const alone = () => loadFriendRequests({ ...deps, bucket, cursor: pageParam, ...(signal === undefined ? {} : { signal }) });
  if (client === undefined || bucket === 'accepted' || pageParam !== null || deps.source === 'fixtures') return alone();
  return readPendingRequests({
    client,
    identity: () => deps.transport.identity?.() ?? null,
    bucket,
    keyOf: friendRequestsQueryKey,
    staleTime: FRIENDS_STALE_TIME,
    ...(signal === undefined ? {} : { signal }),
    together: (shared) => loadFriendRequests({ ...deps, bucket: 'pending', cursor: null, signal: shared }),
    alone,
  });
};

/**
 * **CINQ MINUTES DE FRAÎCHEUR POUR TOUTE LA FAMILLE `['friends']`** (#6974) —
 * la fenêtre la mieux ADOSSÉE du lot, et la seule dont le raisonnement tient
 * sur le temps réel plutôt que sur l'inventaire des auteurs :
 *
 * - `socket.ts:385` invalide `FRIENDS_QUERY_PREFIX` sur les QUATRE événements
 *   d'amitié (`friend-request:new`, `:cancelled`, `:accepted`, `:rejected`) —
 *   donc une demande reçue, annulée, acceptée ou refusée ARRIVE, quelle que
 *   soit la fenêtre ;
 * - chaque (ré)authentification du socket relit les demandes et les cercles
 *   (`FRIENDS_CATCH_UP_ROOTS`), ce qui couvre le trou d'une coupure ; les
 *   suggestions et les bloqués, qu'aucun événement ne nourrit, n'ont que la
 *   fenêtre (#26647) ;
 * - `friend-actions.ts:66`/`:85`/`:107` écrit le cache sur les gestes locaux.
 *
 * Une fenêtre longue n'est donc pas un pari sur l'immobilité de la donnée :
 * c'est la conséquence du fait qu'un canal temps réel porte déjà ses
 * changements. La fenêtre ne retient que ce qu'AUCUN de ces trois chemins ne
 * dit — et il n'en reste rien de visible.
 *
 * **Ce que la fenêtre ÉVITE** est mesuré et documenté à part
 * (`decisions.md:2036`) : un rafraîchissement d'une requête infinie refait
 * AUTANT d'appels que de pages chargées, séquentiellement. `useExhaustPages`
 * (`routes/discover.tsx:128`, `:129`, `routes/conversation-new.tsx:105`) tire
 * TOUTES les pages du panier `accepted` à cent lignes la page : un compte à
 * 350 contacts payait quatre allers-retours à chaque focus passé 30 s.
 *
 * **Un appelant peut la neutraliser, et l'un l'a fait** (#6981, corrigé) :
 * `use-pending-friend-requests.ts` reposait `staleTime: 30_000` APRÈS avoir
 * répandu cette fabrique, et son observateur est monté sur neuf routes
 * (`floating-gate.ts`). `query-core` ne fait voter personne — `Query.onFocus()`
 * refetche dès qu'UN SEUL observateur juge la donnée périmée — donc cette
 * seule surcharge ramenait le panier `received` à une fenêtre de 30 s POUR
 * TOUT LE MONDE, et l'entrée étant infinie, chaque focus rejouait toutes les
 * pages chargées.
 *
 * La surcharge est retirée, et `use-pending-friend-requests.test.tsx` garde
 * désormais l'EFFET sur le vrai hook : un montage à 31 s ne déclenche aucun
 * vol. Un témoin de source aurait laissé revenir la surcharge.
 */
// La valeur vit dans `friends-keys.ts` (#10593), module sans dépendance.

export function friendRequestsQueryOptions(deps: FriendRequestsDeps, bucket: FriendRequestBucket) {
  return {
    queryKey: friendRequestsQueryKey(bucket),
    staleTime: FRIENDS_STALE_TIME,
    initialPageParam: null as string | null,
    queryFn: async (context: PageContext) => unwrap(await readBucket(deps, bucket, context)),
    getNextPageParam: (page: FriendRequestsPage) => page.nextCursor ?? undefined,
  };
}

export const flattenFriendRequests = (data: FriendRequestsData | undefined): readonly FriendRequestRecord[] =>
  data?.pages.flatMap((page) => page.requests) ?? [];

/** Le compte des demandes REÇUES : la somme des pages chargées, « plus » tant qu'un curseur reste. */
export function pendingRequestsOf(data: FriendRequestsData | undefined): PendingRequests | null {
  if (data === undefined) return null;
  return { count: flattenFriendRequests(data).length, more: (data.pages.at(-1)?.nextCursor ?? null) !== null };
}

export type FriendRequestAction = 'accept' | 'reject' | 'cancel';

export async function respondToFriendRequest(
  deps: FriendRequestsDeps,
  id: string,
  action: FriendRequestAction,
): Promise<ApiResult<FriendRequestRecord | null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureRespondFriendRequest } = await import('./fixtures-friends');
    return fixtureRespondFriendRequest(id, action);
  }
  const result = await deps.transport.request<unknown>({
    method: 'PATCH',
    path: directoryEndpoints.friendRequestsById(id),
    body: { action },
  });
  return result.ok ? { ...result, data: decodeFriendRequest(result.data) } : result;
}

/**
 * Envoyer une demande — d'Ami (le sens historique) ou d'un CRAN (#13938) :
 * `targetLevel` n'entre dans le corps que s'il est posé et n'est pas Ami, donc
 * la demande simple part exactement comme avant. Le serveur refuse les sauts de
 * phase, le cool-down et l'inéligibilité (409) ; le client ne fait que ne pas
 * proposer ce qu'il refusera.
 */
export async function sendFriendRequest(
  deps: FriendRequestsDeps,
  receiverId: string,
  targetLevel?: RelationRequestLevel,
): Promise<ApiResult<FriendRequestRecord>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureSendFriendRequest } = await import('./fixtures-friends');
    return fixtureSendFriendRequest(receiverId);
  }
  const body = targetLevel === undefined || targetLevel === 'FRIEND' ? { receiverId } : { receiverId, targetLevel };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: directoryEndpoints.friendRequests, body });
  if (!result.ok) return result;
  const request = decodeFriendRequest(result.data);
  return request === null ? { ok: false, status: 0, error: 'Demande illisible' } : { ...result, data: request };
}
