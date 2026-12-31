import { QueryCache, QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query';

import { endToEndRegimeLedger, mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';

import { createAccountCacheShelf } from './account-caches';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, keepNewerGameState } from './game-state-order';
import { pruneGoneEphemerals, withoutMemoryOnlyDetail } from './ephemeral-cache';
import { apiConfig } from './config';
import { isStorageQuotaError } from '@/lib/storage-quota';
import { boundedQueries, createDataSerializer, MAX_PERSISTED_CHARS } from './persisted-cache-budget';
import { resetAbsentMedia } from './media-absent';
import { noteOwnRead } from './own-reads';
import { reactionStore } from './reaction-store';
import { retryDelay, shouldRetry, spareBackgroundRetries } from './query-retry';
import { rereadsOnReturn } from './return-rereads';
/* `souverain.ts` n'a AUCUNE dépendance — c'est ce qui le rend importable
   depuis le socle sans y tirer les décodeurs d'administration (#6862). */
import { estClefNonPersistable } from './souverain';
import { sessionIdentityKey, sessionStore, type SessionState, type SessionStoreApi } from './session';

/**
 * LE SOCLE DE TANSTACK QUERY (#5650, F5/F9) — ce module N'IMPORTE NI
 * `fixtures.ts` NI AUCUN PORT : le poids de la première peinture est un gate
 * (`budgets.json`), et les ports vivent dans les chunks de route.
 *
 * PERSISTANCE PAR `dehydrate`/`hydrate` (F5, réexports de `@tanstack/query-core`,
 * eux-mêmes déjà dans le chunk `data` du socle) — restauration SYNCHRONE
 * avant `createRoot` : zéro dépendance nouvelle, zéro squelette sur un cache
 * non vide au premier rendu (les paquets `persist-client` restaurent en
 * ASYNCHRONE, ce qui laisse passer un rendu `pending`).
 */

const CACHE_KEY = 'meeshy.query-cache';
const DEBOUNCE_MS = 250;

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function browserStorage(): StorageLike {
  try {
    const probe = '__meeshy_query_cache_probe__';
    globalThis.localStorage.setItem(probe, '1');
    globalThis.localStorage.removeItem(probe);
    return globalThis.localStorage;
  } catch {
    const memory = new Map<string, string>();
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => {
        memory.set(key, value);
      },
      removeItem: (key) => {
        memory.delete(key);
      },
    };
  }
}

type PersistedCache = {
  readonly buster: string;
  readonly state: DehydratedState;
  /**
   * « MES RÉACTIONS » (revue #5814, défaut majeur 5) — miroir de
   * `reactionStore.mine` (`reaction-store.ts`). AVANT ce champ, le compte
   * optimiste d'une réaction (`Message.reactionSummary`, dans `state`
   * ci-dessus) survivait à un rechargement alors que « qui a posé cet
   * emoji » (`reactionStore`, zustand vanilla, hors de ce cache) repartait
   * TOUJOURS à vide : à CHAQUE relance de la PWA ou de la coque, un lecteur
   * qui avait réagi voyait son propre emoji sans « la vôtre », un second tap
   * le RE-comptait (double-comptage définitif, capture `K1-reaction-double-
   * comptee.png`), et le retrait devenait INERTE (loi 4). Les deux moitiés
   * d'un même fait — « combien » et « qui » — doivent vivre sur la MÊME
   * horloge : celle-ci, le même `buster`, la même purge à la déconnexion
   * (D-6). `optional` : un cache écrit AVANT ce correctif n'en porte pas —
   * `hydrateReactions` traite son absence comme « aucune réaction connue »,
   * jamais comme une erreur.
   */
  readonly reactions?: Readonly<Record<string, readonly string[]>>;
};

function isPersistedCache(value: unknown): value is PersistedCache {
  return typeof value === 'object' && value !== null && typeof (value as { buster?: unknown }).buster === 'string';
}

/**
 * **LE PREMIER CURSEUR D'UNE REQUÊTE INFINIE SURVIT AU DISQUE** (#18819).
 *
 * `JSON.stringify` écrit `null` à la place d'un `undefined` dans un tableau :
 * `pageParams: [undefined]` (toute requête à `initialPageParam: undefined`,
 * dont la liste et le fil) revenait `[null]`, TanStack rejouait ce `null` au
 * rafraîchissement, et l'URL partait en `?before=null` — refusée en 400 en
 * production le 2026-11-16, la liste et le fil restant figés sur le cache.
 *
 * Remplacer `null` par `undefined` à la relecture n'est pas permis : d'autres
 * requêtes ont `initialPageParam: null` et leurs chargeurs testent
 * `cursor !== null`. L'absence s'écrit donc par un MARQUEUR, que la relecture
 * rend `undefined` : chaque absence revient telle qu'elle est partie.
 */
const ABSENT_PAGE_PARAM = '\u0000absent-page-param';

const mapPageParams = (key: string, value: unknown, from: unknown, to: unknown): unknown =>
  key === 'pageParams' && Array.isArray(value) ? value.map((param: unknown) => (param === from ? to : param)) : value;

const keepAbsentPageParams = (key: string, value: unknown): unknown => mapPageParams(key, withoutMemoryOnlyDetail(value), undefined, ABSENT_PAGE_PARAM);

const reviveAbsentPageParams = (key: string, value: unknown): unknown => mapPageParams(key, value, ABSENT_PAGE_PARAM, undefined);

export type AppQueryClient = QueryClient & {
  /**
   * RANGER LE CACHE MAINTENANT. Une mise à jour l'appelle juste avant de
   * recharger (#18923, qui révise #6936) : la version neuve relit ce cache au
   * premier pixel, sauf si `CACHE_SCHEMA` a changé — c'est lui seul qui purge.
   */
  persist: () => void;
};

/**
 * **CE QUI A LE DROIT D'ÊTRE ÉCRIT SUR LE DISQUE** (#6862) — le prédicat de
 * déshydratation, NOMMÉ et EXPORTÉ plutôt qu'écrit en ligne dans `persist`.
 *
 * `dehydrate` écrivait TOUTE requête réussie. Le contenu d'une conversation
 * privée, lu par un BIGBOSS sous motif écrit et geste tracé, y atterrissait
 * donc comme le reste — et **survivait à la session**, sur le poste de
 * l'administrateur. `AdminAuditLog` dit « il a lu » ; il ne dit pas « il en
 * garde une copie depuis six jours », et personne ne peut révoquer celle-là.
 *
 * Le prédicat de reconnaissance vient de `souverain.ts` — un module sans
 * dépendance — précisément pour que ce fichier, qui est dans le SOCLE de la
 * première peinture, n'ait pas à importer les décodeurs d'administration et à
 * les faire payer à tous les lecteurs (`budgets.json`).
 *
 * **Il est EXPORTÉ pour qu'un témoin puisse le jouer.** Écrit en ligne, la
 * seule façon de le mesurer était de relire `localStorage` après un
 * `persist()` — c'est-à-dire de mesurer aussi le STOCKAGE, qui sous `bun test`
 * n'existe pas encore au moment où ce module est chargé : le `try/catch` de
 * `persist` avalait alors l'écriture, et le témoin verdissait que la garde
 * soit posée ou RETIRÉE. Un témoin vert des deux côtés d'une mutation ne
 * mesure pas la règle, il mesure la machine.
 *
 * Ce prédicat ne couvre que le cache de REQUÊTES. Le service worker écrivait la
 * même charge par un autre chemin — `caches.open('api')`, la réponse HTTP
 * entière, sept jours sur le disque — et ce doc-comment l'AVOUAIT sans que rien
 * ne le ferme. C'est fait : `API_RESPONSE_CACHE_PATTERN`
 * (`lib/net/api-runtime-cache.ts`) sort tout le groupe `admin` du catalogue du
 * `runtimeCaching`. Deux seaux, deux gardes, la même règle — et une VALEUR
 * plutôt qu'un prédicat, parce que Workbox stringifie ce champ dans
 * `dist/sw.js` : un prédicat importé s'y serait perdu, comme il l'a fait.
 */
export function persistableQuery(query: {
  readonly state: { readonly status: string };
  readonly queryKey: readonly unknown[];
}): boolean {
  return query.state.status === 'success' && !estClefNonPersistable(query.queryKey) && !estFenetreAncree(query.queryKey) && !estFilScelle(query.queryKey);
}

/**
 * Le fil d'une conversation FERMÉE AU CLAIR (#18991) — il portera un jour le
 * clair déchiffré sur l'appareil : il vit en mémoire, jamais dans
 * `localStorage` ni dans l'étagère des comptes (liste noire,
 * `lib/e2ee/durable-plaintext-sinks.ts`).
 */
const estFilScelle = (key: readonly unknown[]): boolean =>
  key[0] === 'conversations' && typeof key[1] === 'string' && key[2] === 'messages' && !mayPersistConversationContent(key[1]);

/** La fenêtre autour d'un message (#7420, `messages-window.ts`) — un moment de
 * navigation, jamais rouvert au rechargement : seul le présent du fil se persiste. */
const estFenetreAncree = (key: readonly unknown[]): boolean => key[2] === 'messages' && key.length > 3;

export type CreateAppQueryClientOptions = {
  readonly storage?: StorageLike;
  /** Le `buster` de l'identité COURANTE à la création. */
  readonly buster: string;
  /**
   * Le `buster` d'un compte (`null` = aucun compte) — relu à chaque
   * changement d'identité (#8674) : c'est lui qui scelle le cache RANGÉ d'un
   * compte quitté et qui le revérifie à son retour. Défaut : le `buster`
   * initial suffixé du compte.
   */
  readonly busterOf?: (userId: string | null) => string;
  /** Le magasin de session — sa souscription VIDE le cache en mémoire dès
   * que l'identité change (D-6), RANGE celui du compte quitté et REPREND
   * celui du compte qui revient (#8674). Optionnel : un témoin qui ne teste
   * que la persistance n'en a pas besoin. */
  readonly session?: SessionStoreApi;
  /** L'horloge qui juge les éphémères partis à l'écriture et à la relecture
   * (#8900). Défaut : `Date.now` — un témoin l'injecte. */
  readonly now?: () => number;
  /** Le plafond du cache rangé, en caractères. Défaut : {@link MAX_PERSISTED_CHARS}. */
  readonly maxPersistedChars?: number;
};

export { purgeReaderCaches, type CacheStorageLike } from './account-caches';

/** Le compte d'une session — `null` pour un invité ou personne : seul un
 * COMPTE a un cache rangé (un invité quitté est oublié, comme avant). */
const accountOf = (session: SessionState): string | null =>
  session.status === 'authenticated' ? session.user.id : null;

/**
 * `createAppQueryClient` — FABRIQUE testable (motif `createSessionStore`) :
 * `storage` INJECTABLE, `buster` EXPLICITE (jamais recalculé en cachette).
 */
export function createAppQueryClient(options: CreateAppQueryClientOptions): AppQueryClient {
  const storage = options.storage ?? browserStorage();
  const busterOf = options.busterOf ?? ((userId: string | null) => `${options.buster}|${userId ?? 'anonymous'}`);
  const shelf = createAccountCacheShelf(storage);
  const now = options.now ?? Date.now;
  let buster = options.buster;

  const client: AppQueryClient = new QueryClient({
    /* Une LECTURE aboutie, jamais une écriture locale ni une copie restaurée (#26652). */
    queryCache: new QueryCache({ onSuccess: (_data, query) => noteOwnRead(client, query) }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 24 * 60 * 60 * 1000,
        retry: shouldRetry,
        retryDelay,
        refetchOnWindowFocus: rereadsOnReturn,
        refetchOnReconnect: rereadsOnReturn,
        /* Dit ici, parce qu'une lecture emballée (`persister` : le fil, les stories, les commentaires, une fiche) passe
           sinon à `offlineFirst` : hors ligne elle partait et rendait une erreur, au lieu d'attendre le réseau. */
        networkMode: 'online',
      },
    },
  }) as AppQueryClient;
  spareBackgroundRetries(client);
  /* L'état du jeu ne recule jamais (#10898, #10900) : une écriture plus ancienne que celle en cache est ignorée. */
  client.setQueryDefaults(ENGAGEMENT_PROGRESS_QUERY_KEY, { structuralSharing: keepNewerGameState });

  /** Hydrate depuis une entrée SÉRIALISÉE si elle porte le `buster` attendu —
   * `false` sinon (absente, périmée, corrompue) : rien n'est alors restauré. */
  const restoreFrom = (raw: string | null, expected: string): boolean => {
    if (raw === null) return false;
    try {
      const parsed: unknown = JSON.parse(raw, reviveAbsentPageParams);
      if (!isPersistedCache(parsed) || parsed.buster !== expected) return false;
      // UN ÉPHÉMÈRE PARTI NE RESSUSCITE PAS (#8900) : le cache a pu être
      // écrit avant son échéance — il est jugé à l'instant de la relecture.
      hydrate(client, pruneGoneEphemerals(parsed.state, now()));
      // « MES RÉACTIONS », SUR LA MÊME HORLOGE (revue #5814, défaut
      // majeur 5) — restaurée dans le MÊME bloc, sous la MÊME garde de
      // `buster`, pour que les deux moitiés d'un même fait naissent et
      // meurent ensemble. `?? {}` : un cache antérieur à ce correctif
      // n'a pas ce champ.
      reactionStore.setState({ mine: parsed.reactions ?? {} });
      return true;
    } catch {
      return false;
    }
  };

  const stringify = (value: unknown): string | undefined => JSON.stringify(value, keepAbsentPageParams);
  const dataJson = createDataSerializer(stringify);
  const maxChars = options.maxPersistedChars ?? MAX_PERSISTED_CHARS;

  /** Le cache rangé, borné (#5790) : `shrunkTo` resserre encore quand le navigateur, lui, est plein. */
  const serialize = (sealedWith: string, shrunkTo = maxChars): { readonly payload: string; readonly queries: number } => {
    const { queries, ...state } = pruneGoneEphemerals(dehydrate(client, { shouldDehydrateQuery: persistableQuery }), now());
    const head = `{"buster":${stringify(sealedWith)},"reactions":${stringify(reactionStore.getState().mine)},"state":${stringify(state)?.slice(0, -1)},"queries":[`;
    const kept = boundedQueries(queries, Math.min(shrunkTo, maxChars - head.length - 3), stringify, dataJson);
    return { payload: `${head}${kept}]}}`, queries: kept.length };
  };

  const removeActive = (): void => {
    try {
      storage.removeItem(CACHE_KEY);
    } catch {
      /* rien de plus à faire */
    }
  };

  // RESTAURATION SYNCHRONE — avant que le premier composant ne s'abonne.
  // JSON corrompu, `buster` étranger ou storage qui lance : on repart d'un
  // cache vide plutôt que de faire échouer le démarrage de l'application.
  const initial = ((): string | null => {
    try {
      return storage.getItem(CACHE_KEY);
    } catch {
      return null;
    }
  })();
  if (initial !== null && !restoreFrom(initial, buster)) removeActive();

  /* UN STOCKAGE PLEIN RESSERRE LE CACHE, IL NE COUPE PLUS SA MÉMOIRE (#5790) — l'erreur était avalée : le démarrage suivant
     repartait d'un état ancien ou vide. On réécrit les trois quarts les plus récents, puis encore, jusqu'à ce que cela tienne. Un
     refus d'une autre nature (navigation privée) ne se retente pas : le cache tient pour l'onglet, comme `session.ts`. */
  const persist = (shrunkTo?: number): void => {
    let queries = 0;
    try {
      const written = serialize(buster, shrunkTo);
      queries = written.queries;
      storage.setItem(CACHE_KEY, written.payload);
    } catch (error) {
      if (queries > 0 && isStorageQuotaError(error)) persist(Math.floor(queries * 0.75));
    }
  };
  const persistNow = (): void => persist();
  client.persist = persistNow;

  // AUTO-PERSISTANCE, DÉBOUNCÉE — chaque écriture réussie du cache déclenche
  // une écriture différée, jamais synchrone (un défilement qui met à jour
  // vingt rangées ne doit pas écrire vingt fois `localStorage`).
  let debounceHandle: ReturnType<typeof setTimeout> | undefined;
  const schedulePersist = () => {
    if (debounceHandle !== undefined) clearTimeout(debounceHandle);
    debounceHandle = setTimeout(persistNow, DEBOUNCE_MS);
  };
  client.getQueryCache().subscribe(schedulePersist);
  // `reactionStore` DÉCLENCHE AUSSI (revue #5814, défaut majeur 5) — chaque
  // écriture de `performReaction` pose déjà un delta sur le cache des
  // messages DANS LE MÊME GESTE (`applyDelta`), ce qui suffirait à planifier
  // une écriture ; cette ligne rend le couplage EXPLICITE plutôt que de
  // reposer sur une coïncidence d'ordonnancement entre deux fichiers.
  reactionStore.subscribe(schedulePersist);

  if (typeof document !== 'undefined') {
    // FORCÉ à la fermeture / mise en arrière-plan — le débounce ci-dessus ne
    // doit jamais faire perdre la dernière minute d'activité.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') persist();
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', persistNow);
  }

  if (options.session !== undefined) {
    const session = options.session;
    let lastIdentity = sessionIdentityKey(session.getState().session);
    let lastAccount = accountOf(session.getState().session);
    /*
     * LE CHANGEMENT D'IDENTITÉ (D-6, #8674) — SYNCHRONE : `establish(B)`
     * notifie ici avant de rendre la main, donc avant que le moindre écran de
     * B ne lise le cache. Dans l'ordre :
     *  1. le cache d'A (encore seul en mémoire) est RANGÉ sous la clé d'A —
     *     jamais sous celle de B ; un invité quitté n'est pas rangé ;
     *  2. la mémoire est VIDÉE (cache, « mes réactions », médias absents) ;
     *  3. le cache rangé de B, s'il existe et porte son `buster`, est REPRIS
     *     et redevient le cache actif — périmé, donc relu au montage : B voit
     *     sa liste à l'instant, le réseau ne resynchronise que l'écart.
     * Une requête d'A encore en vol ne peut plus rien y écrire : le transport
     * ne la résout jamais (`http.ts`, `identity`). Les seaux du service worker
     * ne sont plus purgés ici : le seau `api` range chaque réponse sous
     * l'identité qui l'a demandée (`net/api-cache-identity.ts`), et ce qui les
     * vide est la FIN d'un compte (`account-caches.ts#forgetAccountCaches`).
     */
    session.subscribe((state) => {
      const identity = sessionIdentityKey(state.session);
      if (identity === lastIdentity) return;
      const leaving = lastAccount;
      const arriving = accountOf(state.session);
      lastIdentity = identity;
      lastAccount = arriving;

      if (debounceHandle !== undefined) clearTimeout(debounceHandle);
      if (leaving !== null) {
        try {
          shelf.put(leaving, serialize(busterOf(leaving)).payload);
        } catch {
          /* Déshydratation impossible : le compte quitté repartira du réseau. */
        }
      }
      removeActive();

      client.clear();
      // « MES RÉACTIONS » DE L'IDENTITÉ PRÉCÉDENTE (revue #5814, défaut
      // majeur 5, D-6) — `reactionStore` vit en MÉMOIRE (module-level,
      // jamais démonté) au-delà du cache : sans cette ligne, le compte
      // SUIVANT hériterait des emojis « miens » du compte PRÉCÉDENT.
      reactionStore.setState({ mine: {} });
      // LE REGISTRE DES MÉDIAS ABSENTS DE L'IDENTITÉ PRÉCÉDENTE (#7022 suivi)
      // — un média REFUSÉ (403) à A ne doit pas rester gravé absent pour B,
      // qui a peut-être le droit de le voir.
      resetAbsentMedia();

      buster = busterOf(arriving);
      if (arriving === null) return;
      if (restoreFrom(shelf.take(arriving), buster)) persist();
    });
  }

  return client;
}

/**
 * `CACHE_SCHEMA` — INCRÉMENTÉ À TOUT CHANGEMENT DE FORME D'UNE CLÉ PERSISTÉE,
 * et c'est la SEULE purge du cache du lecteur hors changement de compte
 * (#18923) : le cache survit aux versions de l'application. La règle est tenue
 * par une garde — `persisted-shapes.test.ts` compare la forme que chaque
 * fabrique du registre `PersistedShapes` range à l'empreinte enregistrée sous
 * ce schéma (`persisted-shapes.lock.json`), et rougit dès qu'elle change :
 * incompatible ⇒ incrémenter ici, puis `node scripts/record-persisted-shapes.mjs` ;
 * compatible (champ optionnel ajouté) ⇒ réenregistrer seulement.
 *
 *  - **2** (#6195) — `['conversations']` : `readonly Conversation[]` →
 *    `InfiniteData`.
 *  - **3** (#6972) — `['conversations', <id>, 'messages']` :
 *    `{ messages, hasOlder }` → `InfiniteData<MessagesPage>`.
 *  - **4** (#26651) — la forme n'a pas changé, le CONTENU ne peut plus être cru :
 *    les lignes complétées depuis le cache de personnes ont pu recevoir un nom
 *    inventé (`people/person-positions.ts`), et le delta ne ressert pas une
 *    conversation que rien n'a touchée. Purgé une fois, avec le cache de
 *    personnes (`LEARNING_LAW`) : l'un réapprendrait le faux à l'autre.
 *
 * Un cache écrit AVANT un des deux premiers lots et restauré APRÈS ferait lever `select`
 * (`flattenConversationPages`, `flattenMessagePages`) sur un `.pages` que la
 * donnée ne porte pas — le buster par IDENTITÉ (`currentBuster`) ne protège
 * pas de ÇA, il protège du compte SUIVANT sur le même navigateur (D-6). Les
 * deux causes de purge sont INDÉPENDANTES : celle-ci n'a pas besoin d'un
 * changement d'identité pour se déclencher, une seule fois, au premier
 * chargement qui suit le lot.
 *
 * **C'est un défaut qui ne se voit pas en développement** : un cache vide n'a
 * pas d'ancienne forme à restaurer. Il ne serait apparu que chez les
 * utilisateurs EXISTANTS, au premier chargement, sur l'écran le plus visité.
 */
export const CACHE_SCHEMA = 4;

/**
 * Le `buster` d'un cache — le SCHÉMA, l'ORIGINE de l'API (#8674 : un même
 * identifiant sur une autre passerelle n'est pas le même compte) et le compte.
 * JAMAIS la version de l'application (#18923) : chaque mise en ligne jetait le
 * cache, et le premier démarrage qui suivait peignait des squelettes partout.
 * Scelle le cache actif ET le cache rangé d'un compte quitté.
 */
export function cacheBuster(parts: { readonly schema: number; readonly apiBase: string; readonly userId: string | null }): string {
  return `${parts.schema}:${parts.apiBase}:${parts.userId ?? 'anonymous'}`;
}

/** Le `buster` d'un compte sous le schéma et la passerelle de cette construction. */
export function cacheBusterFor(userId: string | null): string {
  return cacheBuster({ schema: CACHE_SCHEMA, apiBase: apiConfig.base, userId });
}

/**
 * L'INSTANCE UNIQUE — `buster` de l'identité courante, résolu UNE FOIS ici
 * plutôt que relu à chaque composant : c'est la garde D-6 contre une liste lue
 * par le compte SUIVANT sur le même navigateur (une session restaurée AVANT la
 * construction de ce client change déjà `sessionStore` par `restoreSession()`,
 * appelée avant ce module dans `main.tsx`).
 */
function currentBuster(): string {
  const session = sessionStore.getState().session;
  return cacheBusterFor(session.status === 'authenticated' ? session.user.id : null);
}

/**
 * ORDRE CRITIQUE — restaurer la session AVANT de composer le `buster` :
 * les imports ES sont évalués AVANT le corps du module qui les demande
 * (`main.tsx`), donc écrire `restoreSession()` dans `main.tsx` seul
 * n'aurait aucun effet ici — cette ligne s'exécuterait déjà, sur une
 * session encore `anonymous`. Sans elle, un lecteur AUTHENTIFIÉ rechargeant
 * la page verrait son cache persisté rejeté (buster `…:anonymous` construit
 * ici ≠ buster `…:<son id>` du cache écrit à la session précédente) — la
 * garde D-6 se déclencherait à tort. `restoreSession()` est IDEMPOTENTE :
 * l'appel explicite de `main.tsx` (§ « LA SESSION EST TENUE ») reste, sans
 * effet de bord supplémentaire.
 */
sessionStore.getState().restoreSession();
/* #12949 — le registre du bout en bout se lie au compte restauré DÈS ICI,
   avant la première peinture : un envoi au démarrage (lien profond, partage
   entrant à froid) lit déjà ce que ce compte a vu chiffré de bout en bout.
   #12986 — et il suit chaque changement de compte AVANT le client ci-dessous,
   qui remet en place le cache du compte qui arrive. */
endToEndRegimeLedger.getState().bind(sessionIdentityKey(sessionStore.getState().session));
sessionStore.subscribe((state) => endToEndRegimeLedger.getState().bind(sessionIdentityKey(state.session)));

export const appQueryClient: AppQueryClient = createAppQueryClient({
  buster: currentBuster(),
  busterOf: cacheBusterFor,
  session: sessionStore,
});

/* LES CROCHETS DU CACHE, demandés AVEC le client dans UN seul petit morceau
   (le socle est à son plafond, `app-cache-hooks.ts`) :
    - ce que le cache a servi chiffré de bout en bout — conversation ou fil —, le
      compte l'a vu : il ne se rouvre plus au clair (#12949, #12986). Posée avec
      le client et non plus avec le temps réel chargé après la première peinture,
      la surveillance relit à sa pose tout le cache déjà là ; ce qu'un compte a vu
      reste de toute façon retenu d'une session à l'autre par le registre ;
    - une écriture temps réel survit à une relecture partie avant elle (#18914) :
      le journal la rejoue sur sa réponse. Aucune requête de la liste, d'une fiche
      ou d'un fil ne le précède : elles naissent dans des modules chargés à la
      demande, après cette demande. */
export const appCacheHooks: Promise<void> = import('./app-cache-hooks').then(
  ({ installAppCacheHooks }) => installAppCacheHooks(appQueryClient, endToEndRegimeLedger),
  () => undefined,
);
