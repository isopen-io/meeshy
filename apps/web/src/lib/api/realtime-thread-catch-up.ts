import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import { CONVERSATIONS_QUERY_KEY, findCachedConversation } from './conversations';
import { BLOCKED_USERS_QUERY_KEY } from './friends-keys';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from './game-state-order';
import { MY_PROFILE_QUERY_KEY } from './me-keys';
import { findCachedThreadMessage, messagesQueryKey } from './messages';
import type { MessagesInfiniteData } from './messages-pages';
import { ownReadAt } from './own-reads';

/**
 * **UN MESSAGE ANNONCÉ FINIT DANS LE FIL OUVERT** (#9291) — retour porteur
 * 2026-10-04 : « on a parfois la notification, mais pas le message dans le
 * fil ».
 *
 * DEUX TROUS, deux remèdes.
 *
 * 1. **La requête en vol écrase le temps réel.** `upsertThreadMessage` pose
 *    le message dans le cache du fil ; mais si une requête du fil est en vol
 *    à cet instant (ouverture, retour de focus, reconnexion, page plus
 *    ancienne), TanStack remplace le cache par SA réponse — partie AVANT le
 *    message (`infiniteQueryBehavior` capture `oldPages` au départ). Le
 *    message disparaissait jusqu'à la relecture suivante. On relançait la
 *    requête ; c'est désormais le journal des écritures vives
 *    (`live-cache-journal.ts`, #18914) qui rejoue l'écriture sur la réponse,
 *    sans relance ni requête de plus.
 *
 * 2. **`message:new` ne parvient pas** (`catchUpThreadMessage`). Il ne voyage
 *    que dans la room de la conversation ; `conversation:updated` et
 *    `notification:new` voyagent dans la room PERSONNELLE. Un socket absent de
 *    la room (jonction échouée, chemin d'admission sans auto-join, coupure non
 *    détectée) voyait la ligne de liste et la cloche bouger, le fil restant
 *    muet. Le signal personnel qui NOMME un message absent du fil en cache
 *    relit ce fil : rien ne part quand le message y est déjà (le cas nominal),
 *    ni quand le fil n'a jamais été ouvert (la prochaine ouverture le charge).
 *
 * 3. **La LISTE avait le même trou** (#9637, retour porteur 2026-10-07 : « les
 *    derniers messages reçus disparaissent », web et coque Android). Une
 *    relecture de la liste partie avant le message remettait l'aperçu
 *    précédent sur la ligne ; même remède, le journal.
 *
 * 4. **La conversation HORS PAGE** (#10573, `createUnknownRowCatchUp`).
 *    `patchConversation` ne patche qu'une ligne que la liste en cache porte :
 *    un message dans une conversation au-delà des pages chargées, ou née
 *    pendant que le socket était sourd, ne remontait jamais en tête. La liste
 *    est relue, UNE fois par rafale.
 *
 * 5. **La PREMIÈRE authentification** (#10573, `catchUpFirstAuthentication`).
 *    Le socket se branche après la première peinture : ce qui est parti entre
 *    la lecture REST et l'entrée dans les rooms ne parvient jamais.
 */

/** Invalider ANNULE la requête en vol (`cancelRefetch`) et en relance une, qui
 * contient ce que le temps réel vient de poser. */
const relaunch = (queryClient: QueryClient, queryKey: readonly unknown[]): void => {
  void queryClient.invalidateQueries({ queryKey, exact: true });
};

const relaunchThread = (queryClient: QueryClient, conversationId: string): void =>
  relaunch(queryClient, messagesQueryKey(conversationId));

/** La LISTE seule (`exact`) : `['conversations']` préfixe aussi la case et la
 * page de chaque fil, qu'une relecture de liste n'a pas à relancer. */
const relaunchConversationList = (queryClient: QueryClient): void => relaunch(queryClient, CONVERSATIONS_QUERY_KEY);

/** La fenêtre d'une rafale : une salve de `message:new` d'un groupe hors page
 * ne coûte qu'UNE relecture, partie après elle. */
export const UNKNOWN_ROW_COALESCE_MS = 500;

/**
 * **LE RELEVÉ DES NON-LUS N'EST PAS UNE ARRIVÉE** (#26643) — juste après chaque
 * `authenticated`, la passerelle émet un `conversation:unread-updated` par
 * conversation du lecteur, zéros compris. Un compte de plus d'une page relisait
 * donc sa liste à chaque connexion, pour des lignes que cette relecture ne
 * ramène pas. Un compteur ne vaut une arrivée qu'une fois ce relevé passé ; une
 * vraie arrivée se dit aussi par `message:new` et `conversation:updated`.
 */
export const UNREAD_SNAPSHOT_MS = 10_000;

export type UnknownRowCatchUp = {
  readonly note: (conversationId: string) => void;
  readonly noteUnread: (count: { readonly conversationId: string; readonly unreadCount: number }) => void;
  /** La connexion vient de s'authentifier : le relevé des non-lus arrive. */
  readonly authenticated: () => void;
  readonly dispose: () => void;
};

/**
 * Une liste jamais chargée n'est pas demandée : son ouverture la chargera. Le
 * minuteur est celui de la connexion (`RealtimeDeps.scheduleTimeout`), donc
 * témoignable sans attendre, et annulé à sa destruction.
 */
export function createUnknownRowCatchUp(params: {
  readonly queryClient: QueryClient;
  readonly scheduleTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeoutFn: (handle: unknown) => void;
  readonly now: () => number;
}): UnknownRowCatchUp {
  const { queryClient } = params;
  let pending: { readonly handle: unknown } | null = null;
  let snapshotUntil = Number.NEGATIVE_INFINITY;
  const note = (conversationId: string): void => {
    if (pending !== null) return;
    if (queryClient.getQueryData(CONVERSATIONS_QUERY_KEY) === undefined) return;
    if (findCachedConversation(queryClient, conversationId) !== undefined) return;
    pending = {
      handle: params.scheduleTimeout(() => {
        pending = null;
        relaunchConversationList(queryClient);
      }, UNKNOWN_ROW_COALESCE_MS),
    };
  };
  return {
    note,
    noteUnread: ({ conversationId, unreadCount }) => {
      if (unreadCount > 0 && params.now() > snapshotUntil) note(conversationId);
    },
    authenticated: () => {
      snapshotUntil = params.now() + UNREAD_SNAPSHOT_MS;
    },
    dispose: () => {
      if (pending !== null) params.clearTimeoutFn(pending.handle);
      pending = null;
    },
  };
}

/**
 * LES TROIS FORMES QUE LA FENÊTRE DE PREMIÈRE CONNEXION PEUT AVOIR VIDÉES
 * (#20421) — la LISTE (long. 1), la FICHE (long. 2) et le fil VIVANT
 * (long. 3 + `'messages'`).
 *
 * **La fiche en était exclue, sur une raison vraie qui répondait à côté** :
 * « `message:new` ne la nourrit pas ». C'est exact, et ce n'est pas la
 * question — **huit** écrivains temps réel du cache de détail vivent dans ce
 * répertoire, tous branchés sur la MÊME connexion dont la première
 * authentification déclenche ce rattrapage : le RÉGIME de chiffrement
 * (`realtime-encryption-regime`, `realtime-encryption-changed`, qui invalident
 * cette clé exacte), les DROITS d'envoi servis (`realtime-participant-rights`,
 * #20277), le RANG du lecteur (`realtime-viewer-role`), le nom et les réglages
 * (`realtime-conversation-updated`), `isMember` (`realtime-membership`), le
 * nombre de membres (`realtime-member-count`) et la disparition de la fiche
 * entière (`realtime-conversation-gone`).
 *
 * Ce que la fenêtre coûtait, au plus cher : une conversation passée en
 * chiffrement de bout en bout pendant l'intervalle laissait le client sur le
 * régime CLAIR — la fiche non relue, tenue fraîche par son `staleTime` de 30 s
 * — et le composeur envoyait en clair dans une conversation chiffrée, ce que la
 * passerelle REFUSE (fail-closed, #9224).
 *
 * **Une FENÊTRE ANCRÉE reste dehors (long. 5), et sa raison n'a pas bougé** :
 * elle porte le PASSÉ (#7420), que l'intervalle ne peut pas avoir modifié.
 *
 * **La longueur 2 affirme qu'aucune AUTRE famille ne vit à cette forme sous
 * cette racine** — c'est la seconde affirmation d'une énumération, celle que
 * personne ne relit (leçon 261). Mesurée vraie au jour du lot : les sœurs de la
 * racine sont `['conversations', id, 'media' | 'members']` (long. 3) et
 * `['conversations', 'search', q]` (long. 3), et les catégories vivent sur une
 * racine à elles (`CONVERSATION_CATEGORIES_QUERY_KEY = ['conversation-categories']`).
 * Un cliquet de source la tient (`socket-missed-catch-up.test.ts`).
 */
export const isListOrLiveThread = (queryKey: QueryKey): boolean =>
  queryKey[0] === CONVERSATIONS_QUERY_KEY[0]
  && (queryKey.length === 1 || queryKey.length === 2 || (queryKey.length === 3 && queryKey[2] === 'messages'));

/**
 * DÉJÀ SERVIE ET AU REPOS — le seul état où une relecture rattrape quelque
 * chose, et le seul où elle ne double rien.
 *
 * Une requête jamais servie est celle du démarrage à froid : elle partira
 * APRÈS l'entrée dans les rooms et couvrira donc la fenêtre entière. Une
 * requête en vol (cache restauré, relecture déjà lancée) la couvre de même,
 * puisque sa réponse est postérieure à son départ. Dans les deux cas la
 * relancer coûterait une requête de plus sur le chemin de la première
 * peinture, sans rien apprendre.
 *
 * Une page DEMANDÉE au défilement ne couvre rien de tel (#26657) : elle apporte
 * le passé, et peut attendre cinquante secondes une passerelle qui redémarre.
 * Les pages déjà là se relisent donc sans l'attendre.
 */
const servedAndAtRest = (query: Query): boolean =>
  query.state.dataUpdatedAt > 0 && (query.state.fetchStatus !== 'fetching' || asksForMore(query));

/** Une page de plus est demandée : relire la requête reprend les pages déjà là, jamais celle-ci. */
export const asksForMore = (query: Query): boolean => query.state.fetchMeta?.fetchMore !== undefined;

/**
 * **CE QUE LA PAGE VIENT DE LIRE NE SE REDEMANDE PAS À LA CONNEXION** (#26652) — au plus une lecture par minute, la règle
 * d'iOS (`AuthManager.refreshCurrentUserProfile`) et d'Android (`SessionRepository.revalidateIfStale`). Deux familles
 * seulement : l'évènement suivant répare ce qu'un évènement émis entre la lecture et l'entrée dans les salles aurait
 * apporté — `profile:updated` porte l'état de ce que la session affiche et sa date, `game:updated` fait relire toute la
 * progression. Les autres gardent leur relecture. Au-delà d'une minute, après une coupure même antérieure à la première
 * connexion (`live-coverage.ts`), une copie du disque ou une donnée invalidée se relisent comme avant.
 *
 * LES BLOQUÉS ne tiennent que dix secondes : un blocage fait ailleurs s'annonce une seule fois (`user:blocked-by-me`), et
 * rien ne réparerait celui qui passe avant l'entrée dans les salles. Leur montage précède la connexion d'un instant.
 */
const HELD_BY_OWN_READ: ReadonlyMap<QueryKey, number> = new Map<QueryKey, number>([
  [MY_PROFILE_QUERY_KEY, 60_000],
  [ENGAGEMENT_PROGRESS_QUERY_KEY, 60_000],
  [BLOCKED_USERS_QUERY_KEY, 10_000],
]);

const justReadHere = (queryClient: QueryClient, query: Query, holdsMs: number): boolean => {
  const readAt = ownReadAt(queryClient, query);
  return readAt !== undefined && !query.state.isInvalidated && Date.now() - readAt < holdsMs;
};

/**
 * LE RATTRAPAGE DE LA PREMIÈRE CONNEXION (#10573, #18573) — le socket se
 * branche après la première peinture, et ce qui est parti entre la lecture REST
 * et l'entrée dans les rooms n'a atteint aucun gestionnaire.
 *
 * Deux portées, parce que les familles ne se ressemblent pas :
 *
 * - les CONVERSATIONS, dont la liste, la FICHE et le fil VIVANT sont relus —
 *   une fenêtre ancrée reste dehors (#7420 : elle porte le passé). La fiche a
 *   été exclue jusqu'à #20421 sur une raison vraie qui répondait à côté ;
 *   le discriminant et les huit familles qui la nourrissent sont écrits à
 *   `isListOrLiveThread` ;
 * - les familles que l'appelant NOMME (`CATCH_UP_FAMILIES`, `socket.ts`) : la
 *   cloche, les demandes d'amitié, les messages favoris, le profil du lecteur,
 *   le fil social, le rail des stories, les humeurs et les catégories. Ce sont
 *   les MÊMES que la branche de reconnexion, et c'est le point du lot — la
 *   fenêtre est la même, donc la liste aussi. Seul le PRÉDICAT les sépare.
 *
 * **CETTE PHRASE A ÉTÉ FAUSSE DEUX LOTS DURANT** (#20336, cycle 217). Elle
 * affirmait déjà « ce sont les MÊMES », et #18641 puis #18914 ont ajouté quatre
 * familles à la seule branche de reconnexion sans qu'elle cesse d'être écrite
 * ici. **Une affirmation d'identité entre deux branches ne se maintient pas
 * toute seule** : ce qui la tient est que l'appelant n'ait qu'UNE liste à
 * passer aux deux, et que la portée (`exact`) voyage AVEC la clé plutôt que
 * d'être retapée au site. Chaque famille porte donc sa portée, et aucune
 * branche ne la décide.
 *
 * Dans les deux cas, seules les requêtes DÉJÀ SERVIES et au repos repartent
 * (`servedAndAtRest`), et seules les requêtes OBSERVÉES sont re-jouées
 * (`refetchType: 'active'` par défaut) ; une famille dont aucun écran n'est
 * ouvert est seulement marquée périmée.
 *
 * **CE QUE L'ÉLARGISSEMENT COÛTE, exactement** : une famille jamais servie ou
 * encore en vol ne coûte RIEN. Mais le cache de requêtes est PERSISTÉ
 * (`dehydrate`/`hydrate`, `query-client.ts` — seules les clés souveraines,
 * `admin` et hors-disque en sortent), donc au démarrage à froid une famille
 * RESTAURÉE est servie et au repos : elle repart, si un écran l'observe. C'est
 * le prix de la justesse, et c'est le MÊME que les cinq familles personnelles
 * paient déjà — pas une gratuité. Dire « gratuit » serait faux là où ce lot
 * agit le plus : sur un cache restauré, qui est précisément le cas où la
 * fenêtre a emporté quelque chose. Seuls le profil, la progression et les bloqués
 * s'en dispensent, quand cette page vient de les lire (`justReadHere`, #26652).
 */
export type CatchUpFamilyScope = {
  readonly queryKey: readonly unknown[];
  /** REQUIS : la portée voyage avec la clé, jamais avec la branche (`socket.ts`). */
  readonly exact: boolean;
};

export function catchUpFirstAuthentication(
  queryClient: QueryClient,
  families: readonly CatchUpFamilyScope[],
): void {
  void queryClient.invalidateQueries({
    queryKey: CONVERSATIONS_QUERY_KEY,
    predicate: (query) => servedAndAtRest(query) && isListOrLiveThread(query.queryKey),
  });
  for (const { queryKey, exact } of families) {
    const holdsMs = HELD_BY_OWN_READ.get(queryKey) ?? 0;
    void queryClient.invalidateQueries({
      queryKey,
      exact,
      predicate: (query) => servedAndAtRest(query) && !justReadHere(queryClient, query, holdsMs),
    });
  }
}

export function catchUpThreadMessage(
  queryClient: QueryClient,
  params: { readonly conversationId: string; readonly messageId: string },
): void {
  const data = queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(params.conversationId));
  if (data === undefined) return;
  if (findCachedThreadMessage(queryClient, params.conversationId, params.messageId) !== undefined) return;
  relaunchThread(queryClient, params.conversationId);
}
