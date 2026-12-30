import type { QueryClient } from '@tanstack/react-query';

import { unwrap } from './client';
import type { ConversationsDeps } from './conversations';
import { hasOlderMessagesOf, messagesOf, recordSentMessage } from './fixtures';
import { fixtureHold } from './fixture-hold';
import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from './http';
import { writeLive, type LiveWriteOptions } from './live-cache-journal';
import { readRecentWindow } from './live-receipts';
import { readMessagePage } from './message-identity-refs';
import { canSendPlaintext, E2EE_PLAINTEXT_WITHHELD } from '@/lib/end-to-end-regime-ledger';
import type { SharedPlace } from '@/lib/send/shared-place';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';

import { nextMessagesCursor, pageOfMessages, threadWindowOf } from './messages-pages';
import { cachedOlderThreadPage, firstThreadPage, withKnownRowKeys, withUnaskedLanguages } from './messages-revalidation';
import type { MessagesInfiniteData, MessagesPage, MessagesPageParam } from './messages-pages';
import type { Message } from './types';
import { seedMineFromPage, snapshotMine } from './reactions-mine';
import { coversThreadLanguages, languagesStamp, sessionThreadLanguages, threadLanguagesKey } from './thread-languages';
import { sealedIfOpened } from './view-once-seal';
import { withSenderAccount } from './sender-account';

/**
 * LE PORT DU FIL (#5650, F2 ; PAGINÉ #6972) —
 * `GET conversations.byIdMessages?limit=50(&total=false|&before=<id>)`
 * (`services/gateway/src/routes/conversations/messages-list.ts:91-201`,
 * `optionalAuth`).
 *
 * **`before` EST UN ID DE MESSAGE**, jamais un horodatage : la description du
 * schéma de la passerelle dit « get messages before this timestamp » (`:119`)
 * et elle est FAUSSE — le handler résout l'id en `createdAt` sur la
 * conversation puis filtre `{ lt: … }` (`:386-397`). Le curseur à lui renvoyer
 * est donc `cursorPagination.nextCursor`, l'id du DERNIER message servi (le
 * plus ANCIEN, tri DESC).
 *
 * `limit=50` est le PLAFOND de cette route (`validatePagination(…,
 * { maxLimit: 50 })`, `:232`) — demander davantage rend 50, jamais une erreur.
 *
 * ORDRE : la passerelle sert `createdAt DESC` (vue par défaut CHRONOLOGIE,
 * `messages-list-views.ts:101-107`) ; ce port RENVERSE en ASCENDANT **par
 * page** — l'ordre des fixtures (`fixtures.ts:80-96`) et de `place()`
 * (`grouping.ts`). C'est `flattenMessagePages` (`messages-pages.ts`) qui
 * recolle les pages dans le bon sens ; voir son doc-comment, le piège y est.
 */
export const messagesQueryKey = (id: string) => ['conversations', id, 'messages'] as const;

const MESSAGES_LIMIT = 50;

export async function loadMessages(
  params: ConversationsDeps & {
    readonly conversationId: string;
    readonly before?: MessagesPageParam;
    readonly signal?: AbortSignal;
    /** Le cache où cette page entre : sa relecture peut alors revenir en 304 sous `live-receipts` (`live-receipts.ts`). */
    readonly client?: QueryClient;
  },
): Promise<ApiResult<MessagesPage>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    /* Une page d'HISTORIQUE peut être retenue par un gate (#9216, #9219) :
       servie sur-le-champ, elle tombait toujours dans la fenêtre où le
       virtualiseur défile encore, jamais dans celle d'une page qui arrive par
       le réseau — `check-thread-virtualization.mjs` joue les deux. */
    const held = params.before === undefined ? null : fixtureHold('messages-before', params.before);
    if (held !== null) await held;
    const page = pageOfMessages(messagesOf(params.conversationId), {
      ...(params.before !== undefined ? { before: params.before } : {}),
      limit: MESSAGES_LIMIT,
    });
    /**
     * LA FICTION DE `hasOlderMessagesOf` SURVIT À LA PAGINATION (#6972) — le
     * corpus de `c-rattrapage` compte TRENTE messages, sous la limite : la loi
     * de fenêtrage seule rendrait `hasOlder` faux, et le Résumé Vivant
     * perdrait « Sur les N derniers messages », le seul état que cette
     * conversation existe pour rendre atteignable (`fixtures.ts:919`).
     *
     * **`hasOlder` SANS CURSEUR** — la seule forme cohérente ici, et une forme
     * que la passerelle ne produit jamais (un `hasMore` vrai y vient toujours
     * avec le `nextCursor` du dernier message servi). Le fil DÉCLARE donc un
     * historique et n'offre AUCUNE descente : le 2e refus de
     * `nextMessagesCursor` désarme la sentinelle, la fenêtre reste PARTIELLE,
     * et aucune requête ne part.
     *
     * L'écriture précédente rendait le curseur du plus ancien message chargé.
     * La page suivante revenait alors VIDE — le corpus étant épuisé — et
     * `hasOlder` de cette page vide, qui borde désormais la fenêtre, valait
     * FAUX : passer par le mode Résumé après avoir touché le haut du fil
     * effaçait « Sur les N derniers messages » pour de bon. La fiction se
     * falsifiait elle-même, et `check-reading-mode.mjs` l'a dit.
     */
    if (params.before === undefined && !page.hasOlder && hasOlderMessagesOf(params.conversationId)) {
      return { ok: true, data: { ...page, hasOlder: true, nextCursor: null } };
    }
    return { ok: true, data: page };
  }
  const served = await requestMessageRows({
    ...params,
    /* LE TOTAL N'EST LU PAR PERSONNE (#26651) : sans lui, la passerelle ne
       compte plus tout le fil à chaque ouverture. Une passerelle d'avant ignore
       le paramètre ; une page d'historique n'a jamais compté. */
    query: { limit: String(MESSAGES_LIMIT), ...(params.before !== undefined ? { before: params.before } : { total: 'false' }) },
  });
  if (!served.ok) return served;
  return {
    ok: true,
    data: {
      messages: [...served.data.rows].reverse(),
      hasOlder: served.data.hasMore,
      /* LA MOITIÉ JETÉE (#6972) — `cursorPagination` était lu pour son SEUL
         `hasMore`, et `nextCursor` — la valeur à renvoyer en `before` —
         mourait ici. Le fil savait donc qu'un historique existait, sans
         jamais pouvoir le demander. */
      nextCursor: served.data.nextCursor,
      ...languagesStamp(served.data.languages),
    },
  };
}

/** Les rangées d'une page du fil, DANS L'ORDRE SERVI, et ce que la passerelle
 * dit autour d'elles — `cursorPagination` et, en fenêtre `around`, `hasNewer`.
 * Le SEUL site qui lit la réponse de `GET …/messages` : `loadMessages` et la
 * fenêtre ancrée (`messages-window.ts`, #7420) n'en font que l'ordre. */
export type ServedMessageRows = {
  readonly rows: readonly Message[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly hasNewer: boolean;
  /** Les langues demandées avec cette lecture, telles qu'envoyées ; absent : aucune, la passerelle a tout joint. */
  readonly languages?: string;
};

/** Une panne, pas un refus ni un abandon : la passerelle n'a rien dit de ce fil. */
const isOutage = ({ status, code }: ApiFailure): boolean => code !== 'ABORTED' && (status === 0 || status === 429 || status >= 500);

export async function requestMessageRows(
  params: ConversationsDeps & {
    readonly conversationId: string;
    readonly query: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
    /** La fenêtre RÉCENTE seule : une page d'historique ou une fenêtre ancrée n'en porte pas. */
    readonly client?: QueryClient;
  },
): Promise<ApiResult<ServedMessageRows>> {
  const mineBefore = snapshotMine();
  /* LES LANGUES DU LECTEUR, ET ELLES SEULES (#26651) — la passerelle joignait
     toutes les traductions de chaque message, texte, transcriptions et pistes ;
     elle ne joint plus que celles-ci. Une passerelle qui ignore le paramètre
     sert tout, et rien de ce qui se lit ne change. Sans compte : pas de filtre. */
  const wantedNow = (): string | undefined =>
    threadLanguagesKey(params.threadLanguages === undefined ? sessionThreadLanguages(params.transport, params.conversationId) : params.threadLanguages(params.conversationId));
  const languages = wantedNow();
  const { client, conversationId, transport } = params;
  const reader = transport.identity?.();
  const request: HttpRequest = {
    method: 'GET',
    path: `${conversationsEndpoints.byIdMessages(conversationId)}?${new URLSearchParams({ ...params.query, ...languagesStamp(languages) }).toString()}`,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  };
  /* LES AUTEURS DÉJÀ CONNUS NE VOYAGENT PLUS (#26651) — complétés ici, avant tout ce qui lit la page. */
  const result = await readMessagePage(params, (headers) =>
    client === undefined
      ? transport.request<readonly Message[]>({ ...request, headers })
      : readRecentWindow({ client, conversationId, transport, request: { ...request, headers }, cached: () => client.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId)) }),
  );
  if (!result.ok) return result;
  /* LES LANGUES ONT CHANGÉ PENDANT LA LECTURE (un profil ou une interface relus au démarrage) : la page n'a pas les nouvelles,
     et tant qu'elle n'est pas en cache rien d'autre ne la relirait. Elle repart une fois dans la liste d'à présent. Si cette
     seconde lecture tombe en panne, la première vaut mieux qu'un écran vide : elle garde la marque de ses langues, et la
     prochaine lecture du fil la relit. */
  const wanted = wantedNow();
  if (wanted !== undefined && !coversThreadLanguages(languages, wanted)) {
    const again = await requestMessageRows(params);
    if (again.ok || !isOutage(again) || transport.identity?.() !== reader) return again;
  }
  /* « MA RÉACTION » DÈS LE CHARGEMENT (#5863, #7936) — lue sur la page
     (`currentUserReactions`), sans requête de plus : `reactions-mine.ts`. */
  seedMineFromPage(result.data, mineBefore);
  return {
    ok: true,
    data: {
      /* UNE VUE UNIQUE DÉJÀ OUVERTE PAR MOI ARRIVE PURGÉE (#7580) — même si
         une passerelle antérieure à #7578 sert encore son contenu : rien
         n'en atteint le cache persisté. */
      rows: result.data.map((message) => sealedIfOpened(withSenderAccount(message))),
      hasMore: result.cursorPagination?.hasMore === true,
      nextCursor: result.cursorPagination?.nextCursor ?? null,
      hasNewer: result.hasNewer === true,
      ...languagesStamp(languages),
    },
  };
}

/**
 * `messagesInfiniteOptions` — spreadable dans `useInfiniteQuery` OU
 * `QueryClient.fetchInfiniteQuery`, SANS `select` (motif
 * `conversationsInfiniteOptions`, `api/conversations.ts`) : un appelant qui
 * n'a besoin que des PAGES brutes n'en paie pas le coût.
 *
 * `initialPageParam: undefined` ⇒ la première page ne porte AUCUN `before` —
 * la MÊME absence que `nextCursor` d'un fil épuisé.
 */
export function messagesInfiniteOptions(deps: ConversationsDeps, conversationId: string) {
  const load = async (part: { readonly before?: string; readonly client?: QueryClient }, signal: AbortSignal | undefined): Promise<MessagesPage> =>
    unwrap(await loadMessages({ ...deps, conversationId, ...part, ...(signal !== undefined ? { signal } : {}) }));
  const cachedOf = (client: QueryClient | undefined) => client?.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId));
  return {
    queryKey: messagesQueryKey(conversationId),
    /* LA PAGE 1 SEULE à la relecture d'un fil déjà chargé, recollée au présent
       tenu, les pages anciennes reprises du cache (#18918, `messages-revalidation.ts`).
       Toute page venue du réseau garde la clé de rangée que le cache connaît (#25130), et les traductions qu'elle n'a pas
       demandées (#26651). */
    queryFn: async ({ pageParam, signal, client }: { readonly pageParam?: MessagesPageParam; readonly signal?: AbortSignal; readonly client?: QueryClient }) => {
      const cached = cachedOf(client);
      const withKnown = (page: MessagesPage): MessagesPage => withUnaskedLanguages(cached, withKnownRowKeys(cached, page));
      if (pageParam == null) return firstThreadPage({ client, conversationId, cached, served: withKnown(await load(client === undefined ? {} : { client }, signal)) });
      return cachedOlderThreadPage({ client, conversationId, cached, cursor: pageParam }) ?? withKnown(await load({ before: pageParam }, signal));
    },
    initialPageParam: undefined as MessagesPageParam,
    getNextPageParam: nextMessagesCursor,
  };
}

/** FABRIQUE (F3) — la même forme que `conversationsQuery`. `select` reste une
 * fonction de MODULE (`threadWindowOf`), jamais une lambda écrite en ligne :
 * le doc-comment de `flattenMessagePages` porte la mesure.
 *
 * **`staleTime: 0` (#7353)** — un fil n'est PAS une famille quasi-immuable
 * (`query-freshness.test.ts`, #6974) : c'est la donnée la plus VIVANTE de
 * l'application. Le défaut de `createAppQueryClient` (30 s) laissait un
 * rechargement qui suit une absence COURTE dans la fenêtre de fraîcheur :
 * le cache restauré était servi et rien ne revalidait, alors que le serveur
 * avait avancé (recette staging 2026-09-21). Cache-first reste entier (D-2,
 * aucun spinner sur un cache non vide) : la valeur ne gouverne QUE la
 * revalidation de fond — la MÊME doctrine que `useStoryFeed` / `usePost`.
 * Posée ICI, dans la fabrique que `useMessages` consomme telle quelle, pour
 * que le témoin `thread-reload-freshness.test.ts` mesure ce que l'écran sert. */
export function messagesQuery(deps: ConversationsDeps, conversationId: string) {
  return { ...messagesInfiniteOptions(deps, conversationId), select: threadWindowOf, staleTime: 0 };
}

export type { HttpTransport };

/* ───────────────────────── LE CACHE DU FIL ─────────────────────────────── */

/**
 * **LES ACCÈS AU CACHE DU FIL** (#6972, étape 1 ; CINQUIÈME accès #7223) —
 * deux pour ÉCRIRE, trois pour LIRE, et rien d'autre ne connaît la forme de
 * la page.
 *
 * Avant #6972, SIX sites l'écrivaient en direct : `realtime-apply.ts`
 * (`applyMessageNew`, `applyMessageTranslation`), `reactions.ts`
 * (`applyDelta`), `send/perform-send.ts` (l'accusé), `routes/thread.tsx`
 * (la consommation d'une vue unique). Chacun recopiait `{ ...page, messages:
 * … }` et le prédicat de dédoublonnage — donc chacun devenait un défaut le
 * jour où la forme changerait. C'est exactement ce que D-44 a soldé pour la
 * Lentille avant de la paginer (`findCachedConversation` / `patchConversation`,
 * `api/conversations.ts`) : **un site lit, un site patche**.
 *
 * `page === undefined` ⇒ **NO-OP**, sur les deux écritures : un fil qui n'est
 * pas OUVERT n'a rien à peindre localement, et fabriquer une page ici
 * inventerait un historique dont on ne connaît ni le curseur ni les bornes
 * (la prochaine ouverture le chargera par `GET …/messages`).
 *
 * `latestCachedThreadMessage` (#7223) rejoint les lectures pour la MÊME
 * raison que les quatre premiers accès : `applyReadStatusUpdated`
 * (`realtime-apply.ts`) a besoin du message le plus RÉCENT d'un fil — et ne
 * doit pas réapprendre que `pages[0]` est la page la plus récente,
 * ASCENDANTE en interne.
 *
 * **CE REPLI N'EST PLUS LA RÈGLE NOMINALE (#7348).** `ReadStatusSummary`
 * porte désormais `messageId?` : quand la charge NOMME son message, le puits
 * cible `findCachedThreadMessage` ci-dessus, pas cette lecture-ci. Elle ne
 * sert plus qu'à la passerelle qui ne pose pas encore ce champ (G-5/#7347 —
 * `MessageReadStatusService.getLatestMessageSummary` décrit alors le dernier
 * message non supprimé de la conversation, et il faut bien en désigner un).
 */

/**
 * Le réducteur d'un fil — `readonly Message[]` → `readonly Message[]`. La
 * MÊME signature que `applyReactionDelta`/`applyConsumption` portaient déjà :
 * ce module ne fait que leur donner UN hôte.
 *
 * **IL EST APPLIQUÉ PAGE PAR PAGE**, donc ce doit être une TRANSFORMATION de
 * rangées (un `map`) — jamais une insertion : appender ici ajouterait la
 * rangée à CHAQUE page chargée. L'insertion a son propre site,
 * `upsertThreadMessage` ci-dessous, qui sait sur quelle page poser un message
 * neuf. Pour un `map`, l'application par page est exactement équivalente à
 * l'application sur le fil aplati.
 */
export type ThreadMessagesUpdater = (messages: readonly Message[]) => readonly Message[];

export function patchThreadMessages(
  queryClient: QueryClient,
  conversationId: string,
  updater: ThreadMessagesUpdater,
  options: LiveWriteOptions = {},
): void {
  const patched = (data: MessagesInfiniteData | undefined): MessagesInfiniteData | undefined =>
    data === undefined || !Array.isArray(data.pages) ? data : { ...data, pages: data.pages.map((page) => ({ ...page, messages: updater(page.messages) })) };
  queryClient
    .getQueryCache()
    .findAll({ queryKey: messagesQueryKey(conversationId) })
    .forEach((query) => writeLive(queryClient, query.queryKey, patched, options));
}

/**
 * LES FENÊTRES DU FIL (#7420) — le présent (`messagesQueryKey`) ET les
 * fenêtres ancrées autour d'un message (`messages-window.ts`), qui vivent sous
 * le MÊME préfixe : une réaction, une traduction ou une consommation reçue
 * pendant qu'on lit un message ancien doit atteindre la rangée qu'on lit.
 * C'est pourquoi `patchThreadMessages` écrit par PRÉFIXE, chaque requête par le
 * journal des écritures vives (`live-cache-journal.ts`, #18914).
 */
function threadWindowsOf(queryClient: QueryClient, conversationId: string): readonly MessagesInfiniteData[] {
  return queryClient
    .getQueriesData<MessagesInfiniteData>({ queryKey: messagesQueryKey(conversationId) })
    .map(([, data]) => data)
    .filter((data): data is MessagesInfiniteData => data !== undefined && Array.isArray(data.pages));
}

/**
 * `mergedThreadRow` — LA LOI DE LA FUSION, écrite UNE fois (#9262).
 *
 * `upsertThreadMessage` est le site unique qui pose une rangée (#6972), appelé
 * par le temps réel (`applyMessageNew`) **et** par l'accusé REST d'un envoi
 * (`perform-send.ts`). La porte a été unifiée ; la loi qu'elle appliquait ne
 * l'était pas : elle REMPLAÇAIT la rangée trouvée, ce qui suppose que la
 * charge entrante en sait toujours autant que la rangée en place. Sur le
 * chemin de l'accusé, c'est faux — `confirmedMessageOf`
 * (`send/local-message.ts`) ne greffe que l'identifiant serveur et les
 * compteurs servis, donc `deliveredCount` retombe à **0** et `translations` à
 * la liste **vide** du message local. Un `read-status:updated` arrivé pendant
 * que le POST était en vol peignait ✓✓ ; l'accusé le remplaçait par 0/0, et
 * `deliveryOf` rendait « envoyé » : **la coche redescendait de ✓✓ à ✓**.
 *
 * L'ÉTALEMENT porte l'essentiel : une clé ABSENTE de la charge ne touche pas
 * celle en place, donc `recipientCount`, `readByAllAt` et `deliveredToAllAt`
 * — que le message local ne porte pas — survivent sans clause dédiée. Deux
 * champs demandent une loi explicite, parce que la charge les porte À 0 :
 *
 *   - `deliveredCount` / `readCount` prennent le **MAXIMUM**. C'est la seule
 *     lecture qui ne dépende pas de l'ORDRE d'arrivée des deux transports —
 *     et ces compteurs ne décroissent pas dans la vie d'un message.
 *   - `translations` : une liste **vide** n'affirme rien, une liste pleine
 *     si. Vide ⇒ on garde celle en place, qu'`applyMessageTranslation` a
 *     peut-être déjà remplie.
 *
 * LA BORNE DE CETTE LOI : elle vaut parce que les deux seuls appelants de
 * production portent soit un message serveur COMPLET (temps réel), soit la
 * rangée locale greffée de son accusé. Un appelant futur qui aurait besoin de
 * RETIRER une clé ne peut pas passer par ici sans le dire : l'étalement la
 * garderait.
 */
export function mergedThreadRow<T extends Message>(previous: Message, incoming: T): T {
  const fusionnee = { ...previous, ...incoming } as T & Message;
  const translations = incoming.translations.length === 0 ? previous.translations : incoming.translations;
  return {
    ...fusionnee,
    deliveredCount: Math.max(previous.deliveredCount, incoming.deliveredCount),
    readCount: Math.max(previous.readCount, incoming.readCount),
    translations,
  };
}

/**
 * `upsertThreadMessage` — FUSIONNE par `id` **OU** `clientMessageId` si la
 * rangée existe (§ `mergedThreadRow` ci-dessus), sinon APPEND en queue
 * (l'ordre ASCENDANT que ce port établit).
 *
 * La loi était écrite DEUX fois — `applyMessageNew` (`realtime-apply.ts`) et
 * `upsertConfirmed` (`send/perform-send.ts`) — et leurs doc-comments
 * affirmaient déjà être « la MÊME règle » (D-11/D-28). Elles divergeaient
 * pourtant sur un point : `upsertConfirmed` comparait `m.clientMessageId ===
 * confirmed.clientMessageId` SANS garde, ce qui fait matcher `undefined ===
 * undefined` — inoffensif parce qu'un `LocalMessage` en porte toujours un,
 * mais faux comme loi. La garde est ici : le `clientMessageId` de la charge
 * ENTRANTE doit être défini pour servir de clé.
 */
export function upsertThreadMessage(
  queryClient: QueryClient,
  conversationId: string,
  message: Message & { readonly clientMessageId?: string },
): void {
  const cid = message.clientMessageId;
  const matches = (m: Message): boolean =>
    m.id === message.id || (cid !== undefined && (m as { readonly clientMessageId?: string }).clientMessageId === cid);

  /* LA FENÊTRE ANCRÉE (#7420) n'accueille que des REMPLACEMENTS : un message
     neuf est plus récent qu'elle, il appartient au présent — l'y poser
     ouvrirait un trou entre sa dernière page et lui. */
  const replacedInWindow = (data: MessagesInfiniteData | undefined): MessagesInfiniteData | undefined => {
    if (data === undefined || !Array.isArray(data.pages) || !data.pages.some((page) => page.messages.some(matches))) return data;
    return {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        messages: page.messages.map((m) => (matches(m) ? mergedThreadRow(m, message) : m)),
      })),
    };
  };
  queryClient
    .getQueryCache()
    .findAll({ queryKey: messagesQueryKey(conversationId), predicate: (query) => query.queryKey.length > 3 })
    .forEach((query) => writeLive(queryClient, query.queryKey, replacedInWindow));

  writeLive<MessagesInfiniteData>(queryClient, messagesQueryKey(conversationId), (data) => {
    if (data === undefined || !Array.isArray(data.pages)) return data;

    const host = data.pages.findIndex((page) => page.messages.some(matches));
    if (host !== -1) {
      return {
        ...data,
        pages: data.pages.map((page, i) =>
          i === host
            ? { ...page, messages: page.messages.map((m) => (matches(m) ? mergedThreadRow(m, message) : m)) }
            : page,
        ),
      };
    }

    /* APPEND SUR `pages[0]` — LA PAGE LA PLUS RÉCENTE. On pagine vers le
       PASSÉ : la page 1 (celle sans `before`) porte les messages les plus
       récents, et un message NEUF est plus récent que tout le chargé. Le
       mettre sur la dernière page l'enverrait au FOND de l'historique.
       `pages` VIDE (un `fetchInfiniteQuery` qui vient d'être remis à zéro) ⇒
       rien à peindre, même doctrine que « le fil n'est pas ouvert ». */
    const newest = data.pages[0];
    if (newest === undefined) return data;
    return {
      ...data,
      pages: [{ ...newest, messages: [...newest.messages, message] }, ...data.pages.slice(1)],
    };
  });
}

/**
 * `cachedThreadConversationIds` — les conversations dont le fil EST en cache.
 * Le prédicat vient de `applyMessageTranslation` (`realtime-apply.ts`), dont
 * la charge (`TranslationEvent`) ne porte PAS `conversationId` : il faut
 * balayer. Trois segments EXACTEMENT, `['conversations', <id>, 'messages']` —
 * ni la liste (`['conversations']`), ni la case d'une conversation
 * (`['conversations', <id>]`), ni la lecture souveraine de l'administration
 * (`ADMIN_SOUVERAIN_PREFIXE`, une clé délibérément AUTRE,
 * `routes/admin-conversation-reading.tsx`).
 */
export function cachedThreadConversationIds(queryClient: QueryClient): readonly string[] {
  return queryClient
    .getQueryCache()
    .findAll({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey.length === 3 &&
        query.queryKey[0] === 'conversations' &&
        query.queryKey[2] === 'messages',
    })
    .map((query) => query.queryKey[1] as string);
}

/** `findCachedThreadMessage` — motif `findCachedConversation` : `undefined`
 * si le message n'y est pas, si le fil n'est pas ouvert, OU si le cache porte
 * encore une forme antérieure (jamais une exception — `CACHE_SCHEMA` purge,
 * mais un appelant qui lirait entre-temps ne doit rien casser). */
export function findCachedThreadMessage(
  queryClient: QueryClient,
  conversationId: string,
  messageId: string,
): Message | undefined {
  for (const data of threadWindowsOf(queryClient, conversationId)) {
    for (const page of data.pages) {
      const found = page.messages.find((m) => m.id === messageId);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Une rangée que le SERVEUR n'a jamais vue — la bulle optimiste, tant que
 * l'accusé n'a pas remplacé son identifiant local par l'identifiant serveur
 * (`localMessageOf` pose `id === clientMessageId`, `send/local-message.ts`).
 * Un message du serveur ne porte pas de `clientMessageId`, et `undefined` ne
 * peut égaler aucun `id` : la comparaison est donc juste dans les deux sens.
 */
export const isUnconfirmedLocalMessage = (message: Message): boolean =>
  (message as { readonly clientMessageId?: string }).clientMessageId === message.id;

/**
 * `latestCachedThreadMessage` (#7223) — le message le plus récent d'un fil en
 * cache que le SERVEUR connaît, ou `undefined` si le fil n'est pas ouvert, n'a
 * aucun message, ou n'en porte que des optimistes.
 *
 * `pages[0]` est la page la plus RÉCENTE (doc-comment `MessagesPage`,
 * `messages-pages.ts`) et chaque page est ASCENDANTE en interne
 * (§ `upsertThreadMessage` ci-dessus, « APPEND SUR `pages[0]` ») — le dernier
 * élément de `pages[0].messages` est donc le plus récent de tout le fil, sans
 * balayer les autres pages. Un `pages[0]` VIDE (page en cours de remplacement)
 * retombe correctement sur `undefined`.
 *
 * **LES BULLES OPTIMISTES SONT SAUTÉES (revue-correction W2).** L'unique
 * appelant applique un résumé qui décrit le dernier message NON SUPPRIMÉ EN
 * BASE (`MessageReadStatusService.getLatestMessageSummary`) : une rangée que
 * le serveur n'a pas encore reçue ne peut pas être celle-là, et l'estamper
 * posait des compteurs d'un AUTRE message sur un envoi en vol — que
 * `confirmedMessageOf` conserve quand l'accusé ne porte pas `readCount`.
 * On descend donc jusqu'à la rangée CONFIRMÉE la plus récente, qui est bien
 * celle que le résumé décrit.
 */
export function latestCachedThreadMessage(queryClient: QueryClient, conversationId: string): Message | undefined {
  const data = queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId));
  if (data === undefined || !Array.isArray(data.pages)) return undefined;
  const newest = data.pages[0];
  if (newest === undefined) return undefined;
  return [...newest.messages].reverse().find((m) => !isUnconfirmedLocalMessage(m));
}

/**
 * `latestSurvivingThreadMessage` (#11466) — le message le plus récent du fil en
 * cache qui reste VISIBLE une fois `excludingId` supprimé : ni supprimé, ni
 * bulle optimiste. Toutes les fenêtres et toutes les pages, parce que le
 * remplaçant peut vivre sur une page plus ancienne que celle du supprimé.
 * `undefined` si le fil n'est pas chargé ou ne porte aucun survivant — seul le
 * serveur sait alors ce qui précède. Miroir iOS `mostRecentSurvivor`.
 */
export function latestSurvivingThreadMessage(queryClient: QueryClient, conversationId: string, excludingId: string): Message | undefined {
  return threadWindowsOf(queryClient, conversationId)
    .flatMap((data) => data.pages.flatMap((page) => page.messages))
    .filter((m) => m.id !== excludingId && m.deletedAt == null && !isUnconfirmedLocalMessage(m))
    .reduce<Message | undefined>(
      (latest, m) => (latest === undefined || new Date(m.createdAt).getTime() > new Date(latest.createdAt).getTime() ? m : latest),
      undefined,
    );
}

/**
 * L'ENVOI D'UN MESSAGE (#5813, étape 2 ; étendu #5668 aux pièces jointes) —
 * `POST conversations.byIdMessages`
 * (`services/gateway/src/routes/conversations/messages-send.ts:117-120`,
 * `SendMessageBodySchema:41-105`). SUCCÈS = **200**, pas 201
 * (`response.ts:38`, `messages-send.ts:391` — § 0 de la spécification #5813,
 * le critère de recette qui dit « 201 » est FAUX).
 *
 * `content` est OPTIONNEL (`.refine()` du serveur : `content.trim()` non vide
 * OU `attachmentIds.length > 0`, `messages-send.ts:96-105`) — un vocal PUR
 * part SANS la clé, jamais `content: ''`. `messageType` est OPTIONNEL et
 * n'est posé QUE hors du défaut serveur `'text'` (`messages-send.ts:59`,
 * `:142`) — la même discipline « aucune clé à sa valeur par défaut » que le
 * reste de ce port. `attachmentIds` : les ids rendus par
 * `POST attachments.upload` (`api/attachments.ts`), bornés à
 * `MAX_ATTACHMENTS_PER_MESSAGE` (`@meeshy/shared/types/attachment.ts:454`) —
 * la borne n'est PAS revérifiée ici, c'est `send/attachments.ts` /
 * `use-recorder.ts` qui composent la sélection, jamais un lot déjà hors
 * limite. Aucune clé posée à `undefined` (`exactOptionalPropertyTypes`).
 */
export type SendMessageBody = {
  readonly content?: string;
  readonly origin?: 'typed' | 'pasted' | 'suggested';
  readonly originalLanguage: string;
  readonly clientMessageId: string;
  readonly messageType?: 'image' | 'file' | 'audio' | 'video';
  readonly attachmentIds?: readonly string[];
  readonly replyToId?: string;
  /** La pièce NOMMÉE d'une réponse (#6303, #6164) — `messages-send.ts:70`, vérifiée côté passerelle. */
  readonly attachmentReplyTo?: { readonly attachmentId: string };
  /** LA STORY OU L'HUMEUR CITÉE (#10813) — `messages-send.ts:74`, admise par
   * `admitStoryReply` dans la seule conversation directe avec son auteur. */
  readonly storyReplyToId?: string;
  /**
   * LE TRANSFERT (#5866) — `messages-send.ts:71-72`. Aucune route dédiée :
   * un transfert EST un envoi qui désigne sa source, et la passerelle copie
   * elle-même les pièces jointes du message d'origine (mêmes blobs, aucun
   * ré-upload).
   *
   * **`attachmentIds` ET `forwardedFromId` SONT EXCLUSIFS** :
   * `MessageProcessor.handleAttachments` (`MessageProcessor.ts:726-727`) est
   * un `else if` — poser le premier DÉSACTIVE la copie. Le seul producteur de
   * ces deux clés est `forwardBodyOf` (`api/forward.ts`), qui n'écrit jamais
   * `attachmentIds` ; son doc-comment porte l'invariant.
   */
  readonly forwardedFromId?: string;
  /** OMIS quand la source est inconnue — `''` casse l'écriture `@db.ObjectId`. */
  readonly forwardedFromConversationId?: string;
  /** Les SEULES pièces du message source à recopier (#9914), avec `forwardedFromId` ; absent ⇒ tout le lot. */
  readonly forwardedAttachmentIds?: readonly string[];
  /**
   * LA COPIE SERVEUR D'UNE PIÈCE, SANS RÉ-UPLOAD (#8884) — `messages-send.ts:79`.
   * Le serveur recopie les pièces du message désigné vers le nouveau message
   * (mêmes blobs) : c'est ce qui fait qu'un envoi à N personnes ne coûte qu'UN
   * téléversement. Réservée à l'AUTEUR du message source. Exclusive de
   * `attachmentIds` comme `forwardedFromId` (même `else if`,
   * `MessageProcessor.ts:688`) ; `content` porte alors la légende.
   */
  readonly copyAttachmentsFromMessageId?: string;
  /**
   * LA PROTECTION (#6175) — `SendMessageBodySchema:76-81`
   * (`services/gateway/src/routes/conversations/messages-send.ts`). Chaque
   * clé est OMISE à sa valeur par défaut (`protectionBodyOf`,
   * `send/perform-send.ts`) — jamais `false`/`0` posé explicitement.
   */
  readonly isBlurred?: boolean;
  /** Chaîne ISO — le serveur n'en garde que la DISTANCE (`normalizeEphemeralDuration`) ; un client à jour envoie `ephemeralDuration`. */
  readonly expiresAt?: string;
  /** Secondes — le décompte part de la RÉCEPTION de chaque destinataire (#7451, #8905). */
  readonly ephemeralDuration?: number;
  readonly effectFlags?: number;
  readonly isViewOnce?: boolean;
  /**
   * LE LIEU PARTAGÉ (#7280) — champ DÉDIÉ, jamais fusionné dans un
   * `metadata` brut : cette enveloppe porte des champs à autorité serveur
   * qu'un passthrough permettrait de forger (`MessageRequest.location`,
   * `packages/shared/types/messaging.ts:171-175`). La validation STRICTE
   * (bornes des coordonnées, longueur des textes) vit côté passerelle
   * (`services/gateway/src/services/location/sharedPlace.ts`), jamais ici —
   * ce port n'en produit que la forme acceptée (`send/shared-place.ts`).
   */
  readonly location?: SharedPlace;
  /**
   * LE STICKER (#7938) — champ DÉDIÉ, même doctrine que `location` : la
   * passerelle seule le valide (`parseMessageSticker`) et l'écrit dans
   * `metadata.sticker`. Le web n'en produit qu'une forme : `{ stickerId }`,
   * un sticker de « Mes stickers » dont l'image part en pièce jointe.
   */
  readonly sticker?: MessageSticker;
};

/**
 * L'ACCUSÉ D'ENVOI — miroir strict de `SendMessageResponseData` iOS
 * (`MessageModels.swift:680-691`), lui-même le sous-ensemble que ce client
 * lit de `data` (§ 3.1 de la spécification #5813). Tout autre champ de
 * `data` (forme Prisma brute, `translations` objet, `sender`) est IGNORÉ
 * délibérément — la prochaine page `GET …/messages` sert la projection
 * complète (`flattenMessagePages`).
 *
 * `createdAt` reste une CHAÎNE : c'est `flattenMessagePages` (`messages-pages.ts`), pas
 * ce port, qui la revit en `Date` — D-26, « cache = forme du fil ».
 */
export type SentMessageAck = {
  readonly id: string;
  readonly clientMessageId?: string;
  readonly conversationId: string;
  readonly senderId?: string;
  readonly content?: string;
  readonly messageType?: string;
  readonly createdAt: string;
  readonly deliveredCount?: number;
  readonly readCount?: number;
};

/**
 * LA PROJECTION FAIL-CLOSED de `data` (§ 5 étape 2 de la spécification) —
 * une fonction de MODULE qui ne recopie QUE les clés de `SentMessageAck`.
 * `id`/`conversationId`/`createdAt` manquants ⇒ `null` : un accusé sans
 * identifiant n'en est pas un, jamais un confirmé à moitié construit.
 */
function projectAck(data: unknown): SentMessageAck | null {
  if (typeof data !== 'object' || data === null) return null;
  const raw = data as Record<string, unknown>;
  const { id, conversationId, createdAt } = raw;
  if (typeof id !== 'string' || typeof conversationId !== 'string' || typeof createdAt !== 'string') return null;
  return {
    id,
    conversationId,
    createdAt,
    ...(typeof raw.clientMessageId === 'string' ? { clientMessageId: raw.clientMessageId } : {}),
    ...(typeof raw.senderId === 'string' ? { senderId: raw.senderId } : {}),
    ...(typeof raw.content === 'string' ? { content: raw.content } : {}),
    ...(typeof raw.messageType === 'string' ? { messageType: raw.messageType } : {}),
    ...(typeof raw.deliveredCount === 'number' ? { deliveredCount: raw.deliveredCount } : {}),
    ...(typeof raw.readCount === 'number' ? { readCount: raw.readCount } : {}),
  };
}

/** `Message` (fixtures) → `SentMessageAck` — la forme réduite que le port
 * rend en source `fixtures`, `createdAt` encodé en CHAÎNE (même contrat que
 * le port `gateway`, § 3.5 de la spécification). */
function ackOf(created: Message, clientMessageId: string): SentMessageAck {
  return {
    id: created.id,
    clientMessageId,
    conversationId: created.conversationId,
    senderId: created.senderId,
    content: created.content,
    messageType: created.messageType,
    createdAt: created.createdAt.toISOString(),
    deliveredCount: created.deliveredCount,
    readCount: created.readCount,
  };
}

export async function sendMessage(
  params: ConversationsDeps & {
    readonly conversationId: string;
    readonly body: SendMessageBody;
    readonly signal?: AbortSignal;
  },
): Promise<ApiResult<SentMessageAck>> {
  /* #12949 — une conversation vue chiffrée de bout en bout reste fermée au clair, quoi que le serveur serve ensuite. */
  if (!canSendPlaintext({ conversationId: params.conversationId })) {
    return { ok: false, status: 0, error: 'Cette conversation est chiffrée de bout en bout : rien n’y part en clair', code: E2EE_PLAINTEXT_WITHHELD };
  }
  if (__FIXTURES__ && params.source === 'fixtures') {
    const created = recordSentMessage(params.conversationId, params.body);
    /* L'écho de jeu d'un envoi (#19761) : sous drapeau de gate seulement, l'acte avance et la progression se relit. */
    void import('./game-fixture-act-advance').then((acts) => acts.echoSendToGame());
    return { ok: true, data: ackOf(created, params.body.clientMessageId) };
  }
  const result = await params.transport.request<unknown>({
    method: 'POST',
    path: conversationsEndpoints.byIdMessages(params.conversationId),
    body: params.body,
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
  if (!result.ok) return result;
  const ack = projectAck(result.data);
  return ack === null ? { ok: false, status: 0, error: 'Accusé illisible' } : { ok: true, data: ack };
}
