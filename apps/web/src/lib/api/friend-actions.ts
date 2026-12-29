import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { RelationRequestLevel } from '@meeshy/shared/types/relation';

import { BLOCKED_USERS_QUERY_KEY, blockUser, unblockUser, type BlockedData } from './blocks';
import { cleanContactName, setContactName } from './contact-name';
import { PUBLIC_PROFILE_QUERY_PREFIX, type PublicProfileView, type ServedRelation } from './public-profile';
import {
  FRIEND_REQUEST_BUCKETS,
  friendRequestsQueryKey,
  respondToFriendRequest,
  sendFriendRequest,
  FRIENDS_QUERY_PREFIX,
  type FriendRequestAction,
  type FriendRequestBucket,
  type FriendRequestRecord,
  type FriendRequestsData,
  type FriendRequestsDeps,
  type PersonSummary,
} from './friend-requests';
import { FRIEND_SUGGESTIONS_QUERY_KEY, dismissFriendSuggestion, type FriendSuggestionsResponse } from './friend-suggestions';

/**
 * **LES GESTES D'AMITIÉ, OPTIMISTES ET IDEMPOTENTS** (#6363) — CLAUDE.md §
 * Optimistic Updates : instantané → application locale → réseau → retour
 * arrière sur échec. Miroir `RequestsViewModel.accept/reject/cancel`,
 * `ConnectionActionView.sendRequest` et `BlockedViewModel.unblock`.
 *
 * **Le même cache que la pastille.** Accepter ou refuser RETIRE la ligne du
 * panier des reçues, que la pastille de la porte « Amis » et le compte du
 * profil lisent : ils baissent au tap, pas au retour de la passerelle.
 *
 * **Idempotents : un double tap = UNE requête.** Tant qu'un geste est en vol
 * pour une demande (ou une personne), un second appel rend la MÊME promesse au
 * lieu d'en émettre une autre — le second clic d'un double clic arrive avant
 * que la ligne ne quitte l'écran, et « refuser » deux fois aurait rendu 404 au
 * second, donc un retour arrière d'une ligne déjà partie.
 *
 * **Hors ligne, rien ne part** : le web n'a pas de file d'écriture (#6325),
 * et un geste appliqué localement qui ne partira jamais serait un contrôle qui
 * ment. L'écran le dit ; iOS, lui, met le geste en file.
 *
 * Le retour arrière restaure l'INSTANTANÉ puis revalide la famille : un
 * événement arrivé entre le geste et l'échec est rattrapé par la relecture.
 */

export type FriendActionDeps = FriendRequestsDeps & {
  readonly queryClient: QueryClient;
  readonly isOnline: () => boolean;
  readonly viewerId: () => string | null;
};

export type FriendActionOutcome = 'done' | 'offline' | 'failed';

const inFlight = new Map<string, Promise<FriendActionOutcome>>();

function once(key: string, run: () => Promise<FriendActionOutcome>): Promise<FriendActionOutcome> {
  const pending = inFlight.get(key);
  if (pending !== undefined) return pending;
  const started = run().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

type Snapshot = readonly (readonly [QueryKey, unknown])[];

/**
 * **TOUTE ENTRÉE DE PROFIL QUI PORTE CET IDENTIFIANT** (#7083) — la fiche
 * `/u/:handle` est mise en cache par HANDLE (`publicProfileQueryKey`), et une
 * même personne y entre sous plusieurs clés : son pseudo depuis une mention,
 * son identifiant depuis une notification. Patcher la seule clé visitée
 * laisserait la jumelle afficher l'état d'AVANT le geste dès la navigation
 * suivante — l'exact défaut que ce lot évite ailleurs en gardant UNE source.
 *
 * Le PRÉFIXE est importé de `public-profile.ts`, jamais recopié : une chaîne
 * écrite deux fois diverge au premier renommage, et rien ne rougirait.
 */
export const profileKeysFor = (queryClient: QueryClient, userId: string): readonly QueryKey[] =>
  queryClient
    .getQueriesData<PublicProfileView>({ queryKey: PUBLIC_PROFILE_QUERY_PREFIX })
    .filter(([, data]) => data?.profile.id === userId)
    .map(([key]) => key);

/**
 * **LA RELATION ET SA LIGNE S'ÉCRIVENT ENSEMBLE** (#7122) — la fiche ne lit
 * plus de panier : `relation` et `relationRequestId` SONT son état relationnel
 * entier. Patcher l'un sans l'autre rendrait « Annuler » inatteignable juste
 * après « Ajouter » — le contrôle absent, au lieu du contrôle mort, mais le
 * même geste perdu (loi 4).
 */
const patchProfileRelations = (
  queryClient: QueryClient,
  userId: string,
  relation: ServedRelation,
  relationRequestId: string | null,
): void => {
  profileKeysFor(queryClient, userId).forEach((key) => {
    queryClient.setQueryData<PublicProfileView>(key, (view) =>
      view === undefined ? view : { ...view, relation, relationRequestId },
    );
  });
};

/**
 * **LE BLOCAGE SE PATCHE SUR LA FICHE, PAS SEULEMENT DANS LE PANIER** (#7125) —
 * `/u/:handle` DÉDUISAIT l'état du panier ; il le lit maintenant sur le FIL
 * (`blockedByViewer`, servi avec `expand=relation`). Écrire le seul panier
 * laisserait donc « Bloquer » sans AUCUN effet sur l'écran d'où on vient de le
 * toucher — le contrôle mort que la loi 4 interdit, et la forme exacte du
 * défaut que `withBlockedFirst` a déjà corrigé une fois, un cache plus loin.
 *
 * **`relation` ne bouge PAS** : bloquer n'efface pas la ligne d'amitié, et
 * débloquer doit rendre la relation qu'on avait. Les deux dimensions sont
 * orthogonales jusque dans l'écriture optimiste.
 */
export const patchProfileBlocked = (queryClient: QueryClient, userId: string, blockedByViewer: boolean): void => {
  profileKeysFor(queryClient, userId).forEach((key) => {
    queryClient.setQueryData<PublicProfileView>(key, (view) => (view === undefined ? view : { ...view, blockedByViewer }));
  });
};

const snapshotOf = (queryClient: QueryClient, keys: readonly QueryKey[]): Snapshot =>
  keys.map((key) => [key, queryClient.getQueryData(key)] as const);

/** L'instantané d'un geste RELATIONNEL : ses paniers ET chaque fiche de la
 * personne touchée — sans quoi `restore` défairait la moitié du geste. */
const relationalSnapshot = (queryClient: QueryClient, userId: string, buckets: readonly QueryKey[]): Snapshot =>
  snapshotOf(queryClient, [...buckets, ...profileKeysFor(queryClient, userId)]);

/**
 * **RENDRE UNE ENTRÉE À SON NÉANT DEMANDE `removeQueries`, PAS `setQueryData`**
 * (revue #7083) — `setQueryData(key, undefined)` N'EFFACE RIEN : `undefined`
 * signifie « ne pas mettre à jour ». Un geste qui AMORCE un panier jamais lu
 * (`withRequestFirst`, `withBlockedFirst`) laissait donc son amorce derrière
 * lui quand la passerelle refusait — une liste d'UNE ligne, fabriquée par un
 * geste qui a échoué, et présentée comme la liste entière. L'invalidation qui
 * suit la rattrapait seulement si un observateur était monté.
 */
const restore = (queryClient: QueryClient, snapshot: Snapshot): void => {
  snapshot.forEach(([key, data]) => {
    if (data === undefined) queryClient.removeQueries({ queryKey: key, exact: true });
    else queryClient.setQueryData(key, data);
  });
  void queryClient.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
};

const withoutRequest = (data: FriendRequestsData | undefined, id: string): FriendRequestsData | undefined =>
  data === undefined ? data : { ...data, pages: data.pages.map((page) => ({ ...page, requests: page.requests.filter((row) => row.id !== id) })) };

const withRequestFirst = (data: FriendRequestsData | undefined, request: FriendRequestRecord, replacing: string): FriendRequestsData => {
  const seed: FriendRequestsData = { pages: [{ requests: [], nextCursor: null }], pageParams: [null] };
  const base = data ?? seed;
  return {
    ...base,
    pages: base.pages.map((page, index) => {
      const kept = page.requests.filter((row) => row.id !== replacing && row.id !== request.id);
      return index === 0 ? { ...page, requests: [request, ...kept] } : { ...page, requests: kept };
    }),
  };
};

/**
 * **UNE DEMANDE AU-DELÀ D'AMI NE TOUCHE PAS LA FICHE** (#13938) — `relation` dit
 * « contact, en attente, rien » (`relationAvec`) : demander Proche ou Sang à un
 * Ami, ou refuser et annuler une telle demande, le laisse un contact. Patcher la
 * fiche à « en attente » ou à « rien » ferait mentir l'écran sur un lien qui
 * n'a pas bougé. Seule la demande d'un CONTACT (Connaissance, Ami) la réécrit.
 */
const RAISES_ABOVE_CONTACT: ReadonlySet<RelationRequestLevel> = new Set<RelationRequestLevel>(['CLOSE', 'BLOOD']);

const rewritesProfile = (level: RelationRequestLevel | undefined): boolean => level === undefined || !RAISES_ABOVE_CONTACT.has(level);

const update = (queryClient: QueryClient, bucket: FriendRequestBucket, next: (data: FriendRequestsData | undefined) => FriendRequestsData | undefined) =>
  queryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey(bucket), next);

const withoutSuggestion = (data: FriendSuggestionsResponse | undefined, userId: string): FriendSuggestionsResponse | undefined =>
  data === undefined ? data : { ...data, suggestions: data.suggestions.filter((suggestion) => suggestion.id !== userId) };

/**
 * **RÉPONDRE À QUELQU'UN LE RETIRE DES SUGGESTIONS** (#26647) — la passerelle n'y remet pas une personne qui m'a adressé
 * une demande, quel qu'en soit le statut. Sa demande la masquait ; la demande partie, elle revenait « Ajouter » tant que
 * la file n'était pas relue. Annuler MA demande, au contraire, l'efface : la personne redevient proposable. Des
 * suggestions jamais lues n'entrent pas dans l'instantané : les rendre au néant retirerait leur lecture en vol.
 */
const suggestionsAnsweredBy = (queryClient: QueryClient, action: FriendRequestAction): readonly QueryKey[] =>
  action === 'cancel' || queryClient.getQueryData(FRIEND_SUGGESTIONS_QUERY_KEY) === undefined ? [] : [FRIEND_SUGGESTIONS_QUERY_KEY];

const OPTIMISTIC_PREFIX = 'optimiste:';

const isProvisional = (request: FriendRequestRecord): boolean => request.id.startsWith(OPTIMISTIC_PREFIX);

/**
 * **UNE DEMANDE PROVISOIRE NE S'ANNULE PAS PAR SON IDENTIFIANT** (#6418) — il
 * est fabriqué ici (`optimiste:<userId>`), la passerelle ne le connaît pas. On
 * attend l'enregistrement en vol, puis on annule la VRAIE demande. Si l'envoi a
 * échoué, elle n'existe pas : il n'y a rien à annuler. Une ligne provisoire
 * sans envoi en vol (un cache restauré au milieu d'un envoi) ne part pas : la
 * famille se relit, et la vérité de la passerelle la remplace.
 */
async function respondOnceRecorded(params: {
  readonly request: FriendRequestRecord;
  readonly action: FriendRequestAction;
  readonly deps: FriendActionDeps;
}): Promise<FriendActionOutcome> {
  const { request, deps } = params;
  const sending = inFlight.get(`send:${request.receiverId}`);
  if (sending === undefined) {
    void deps.queryClient.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
    return 'failed';
  }
  if ((await sending) !== 'done') return 'done';
  const recorded = deps.queryClient
    .getQueryData<FriendRequestsData>(friendRequestsQueryKey('sent'))
    ?.pages.flatMap((page) => page.requests)
    .find((row) => row.receiverId === request.receiverId && !isProvisional(row));
  return recorded === undefined ? 'done' : performRespondToRequest({ ...params, request: recorded });
}

export function performRespondToRequest({
  request,
  action,
  deps,
}: {
  readonly request: FriendRequestRecord;
  readonly action: FriendRequestAction;
  readonly deps: FriendActionDeps;
}): Promise<FriendActionOutcome> {
  if (isProvisional(request)) return respondOnceRecorded({ request, action, deps });
  return once(`request:${request.id}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const from: FriendRequestBucket = action === 'cancel' ? 'sent' : 'received';
    /* L'AUTRE partie : l'expéditeur d'une reçue, le destinataire d'une envoyée
       — la personne dont la FICHE porte cette relation. */
    const otherId = action === 'cancel' ? request.receiverId : request.senderId;
    const suggestions = suggestionsAnsweredBy(deps.queryClient, action);
    const snapshot = relationalSnapshot(deps.queryClient, otherId, [friendRequestsQueryKey(from), friendRequestsQueryKey('accepted'), ...suggestions]);
    update(deps.queryClient, from, (data) => withoutRequest(data, request.id));
    suggestions.forEach((key) => deps.queryClient.setQueryData<FriendSuggestionsResponse>(key, (data) => withoutSuggestion(data, otherId)));
    /* Accepter, refuser, annuler ÉTEIGNENT la ligne : il n'y a plus rien à
       patcher, et un identifiant survivant offrirait un geste sans objet. */
    if (rewritesProfile(request.targetLevel)) patchProfileRelations(deps.queryClient, otherId, action === 'accept' ? 'friend' : 'none', null);
    if (action === 'accept') {
      update(deps.queryClient, 'accepted', (data) => withRequestFirst(data, { ...request, status: 'accepted' }, request.id));
    }

    const result = await respondToFriendRequest(deps, request.id, action);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    if (action === 'accept' && result.data !== null) {
      update(deps.queryClient, 'accepted', (data) => withRequestFirst(data, result.data ?? request, request.id));
    }
    return 'done';
  });
}

const optimisticRequestId = (userId: string): string => `optimiste:${userId}`;

/**
 * Envoyer une demande — d'Ami, ou d'un CRAN (`targetLevel`, #13938) : le MÊME
 * geste, le même instantané, la même ligne provisoire dans le panier des
 * envoyées. « Mes cercles » lit le cran en attente dans ce panier : la ligne
 * dit « Demande envoyée · Proche » au tap, pas au retour de la passerelle.
 */
export function performSendRequest({
  person,
  deps,
  targetLevel,
}: {
  readonly person: PersonSummary;
  readonly deps: FriendActionDeps;
  readonly targetLevel?: RelationRequestLevel;
}): Promise<FriendActionOutcome> {
  return once(`send:${person.id}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const snapshot = relationalSnapshot(deps.queryClient, person.id, [friendRequestsQueryKey('sent')]);
    const placeholderId = optimisticRequestId(person.id);
    const raised = targetLevel === undefined || targetLevel === 'FRIEND' ? {} : { targetLevel };
    const touchesProfile = rewritesProfile(raised.targetLevel);
    /* La fiche reçoit l'identifiant PROVISOIRE, celui que `isProvisional`
       reconnaît : « Annuler » est donc offert pendant le vol et sait attendre
       l'enregistrement, au lieu de disparaître le temps de la requête. */
    if (touchesProfile) patchProfileRelations(deps.queryClient, person.id, 'pending_sent', placeholderId);
    const placeholder: FriendRequestRecord = {
      id: placeholderId,
      senderId: deps.viewerId() ?? '',
      receiverId: person.id,
      status: 'pending',
      message: null,
      createdAt: new Date().toISOString(),
      sender: null,
      receiver: person,
      ...raised,
    };
    update(deps.queryClient, 'sent', (data) => withRequestFirst(data, placeholder, placeholderId));

    const result = await sendFriendRequest(deps, person.id, targetLevel);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    update(deps.queryClient, 'sent', (data) => withRequestFirst(data, { ...result.data, receiver: result.data.receiver ?? person }, placeholderId));
    if (touchesProfile) patchProfileRelations(deps.queryClient, person.id, 'pending_sent', result.data.id);
    return 'done';
  });
}

export const withoutBlocked = (data: BlockedData | undefined, userId: string): BlockedData | undefined =>
  data === undefined ? data : { ...data, pages: data.pages.map((page) => ({ ...page, users: page.users.filter((row) => row.id !== userId) })) };

/**
 * **UN PANIER JAMAIS LU S'AMORCE, il ne s'ignore pas** (revue #7083) — la
 * JUMELLE `withRequestFirst` amorce déjà le sien (`seed`, ci-dessus), et c'est
 * l'asymétrie entre les deux qui faisait le défaut : `if (data === undefined)
 * return data` rendait `undefined` à `setQueryData`, qui n'écrit alors RIEN.
 * Le geste partait sur le réseau et l'écran ne bougeait pas — « Bloquer »
 * devenait un contrôle sans effet visible (loi 4) exactement quand le panier
 * n'était pas encore lu ou que sa lecture avait échoué. Les témoins d'alors
 * SEMAIENT tous le cache avant le geste : aucun ne pouvait le voir.
 *
 * Ce que l'amorce affirme est BORNÉ et vrai : la personne est bloquée. La
 * revalidation de la famille remplace la page par la liste entière, et un
 * refus restaure l'instantané — c'est-à-dire `undefined`.
 */
export const withBlockedFirst = (data: BlockedData | undefined, person: PersonSummary): BlockedData => {
  const seed: BlockedData = { pages: [{ users: [], nextCursor: null }], pageParams: [null] };
  const base = data ?? seed;
  return {
    ...base,
    pages: base.pages.map((page, index) => {
      const kept = page.users.filter((row) => row.id !== person.id);
      return index === 0 ? { ...page, users: [person, ...kept] } : { ...page, users: kept };
    }),
  };
};

/**
 * **BLOQUER** (#7083) — la JUMELLE de `performUnblock`, au même `once` et au
 * même instantané.
 *
 * **Le blocage s'écrit dans le PANIER DES BLOQUÉS, pas dans la relation du
 * fil.** `relationAvec` (`routes/directory/person.ts:72-93`) n'a pas de valeur
 * `blocked` : bloquer quelqu'un n'efface pas la ligne d'amitié, et le serveur
 * continue de servir `friend` ou `none`. Écrire `'blocked'` dans `relation`
 * inventerait une sixième valeur de fil que la revalidation suivante
 * effacerait — un geste qui « marche » puis se défait tout seul. Le panier,
 * lui, est la source que « Découvrir » lit déjà : UNE source, et les deux
 * surfaces bougent ensemble.
 *
 * **La FICHE, elle, porte le champ `blockedByViewer`** (#7125) et se patche
 * donc AUSSI — § `patchProfileBlocked` : deux surfaces, deux formes du même
 * état, un seul geste qui les écrit et un seul instantané qui les rend.
 */
export function performBlock({ person, deps }: { readonly person: PersonSummary; readonly deps: FriendActionDeps }): Promise<FriendActionOutcome> {
  return once(`block:${person.id}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const snapshot = relationalSnapshot(deps.queryClient, person.id, [BLOCKED_USERS_QUERY_KEY]);
    deps.queryClient.setQueryData<BlockedData>(BLOCKED_USERS_QUERY_KEY, (data) => withBlockedFirst(data, person));
    patchProfileBlocked(deps.queryClient, person.id, true);

    const result = await blockUser(deps, person.id);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    return 'done';
  });
}

export function performUnblock({ person, deps }: { readonly person: PersonSummary; readonly deps: FriendActionDeps }): Promise<FriendActionOutcome> {
  return once(`unblock:${person.id}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const snapshot = relationalSnapshot(deps.queryClient, person.id, [BLOCKED_USERS_QUERY_KEY]);
    deps.queryClient.setQueryData<BlockedData>(BLOCKED_USERS_QUERY_KEY, (data) => withoutBlocked(data, person.id));
    patchProfileBlocked(deps.queryClient, person.id, false);

    const result = await unblockUser(deps, person.id);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    return 'done';
  });
}

/**
 * **ÉCARTER UNE SUGGESTION** (#21316) — la carte quitte la bande et la vue
 * Amis au geste ; la passerelle ne la reproposera pas avant son délai. Un
 * échec la remet à sa place.
 */
export function performDismissSuggestion({ userId, deps }: { readonly userId: string; readonly deps: FriendActionDeps }): Promise<FriendActionOutcome> {
  return once(`dismiss:${userId}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const snapshot = snapshotOf(deps.queryClient, [FRIEND_SUGGESTIONS_QUERY_KEY]);
    deps.queryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, (data) => withoutSuggestion(data, userId));

    const result = await dismissFriendSuggestion(deps, userId);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    return 'done';
  });
}

const renamed = (person: PersonSummary | null, userId: string, contactName: string | null): PersonSummary | null =>
  person === null || person.id !== userId ? person : { ...person, contactName };

const withContactName = (data: FriendRequestsData | undefined, userId: string, contactName: string | null): FriendRequestsData | undefined =>
  data === undefined
    ? data
    : {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          requests: page.requests.map((row) =>
            row.senderId !== userId && row.receiverId !== userId
              ? row
              : { ...row, sender: renamed(row.sender, userId, contactName), receiver: renamed(row.receiver, userId, contactName) },
          ),
        })),
      };

/**
 * **RENOMMER QUELQU'UN POUR SOI** (#21417) — le nom change au geste dans
 * chaque panier qui porte la personne ; un texte vide le VIDE et le nom de
 * profil revient. Un échec rend le nom d'avant.
 */
export function performRenameContact({
  userId,
  name,
  deps,
}: {
  readonly userId: string;
  readonly name: string | null;
  readonly deps: FriendActionDeps;
}): Promise<FriendActionOutcome> {
  return once(`rename:${userId}`, async () => {
    if (!deps.isOnline()) return 'offline';
    const contactName = cleanContactName(name);
    const snapshot = snapshotOf(deps.queryClient, FRIEND_REQUEST_BUCKETS.map(friendRequestsQueryKey));
    FRIEND_REQUEST_BUCKETS.forEach((bucket) => update(deps.queryClient, bucket, (data) => withContactName(data, userId, contactName)));

    const result = await setContactName(deps, userId, contactName);
    if (!result.ok) {
      restore(deps.queryClient, snapshot);
      return 'failed';
    }
    return 'done';
  });
}
