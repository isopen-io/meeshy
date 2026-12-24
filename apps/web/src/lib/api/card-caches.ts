import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { dropCardPost, mapCardPosts, type CardPages } from '@/lib/feed/interactions';
import { servedOverHeld } from '@/lib/feed/viewer-points';

import { BOOKMARKS_QUERY_KEY } from './bookmarked-posts';
import { FEED_QUERY_KEY } from './feed';
import type { FeedPost } from './feed-pages';
import { postQueryKey } from './publication-detail';
/* `./reels-query-key`, jamais `./reels` : ce module est atteint par le chunk
 * `realtime` (via `feed-realtime.ts` et `publication-comments.ts`) — voir le
 * doc-comment de `reels-query-key.ts`. */
import { REELS_QUERY_ROOT } from './reels-query-key';

/**
 * **LE REGISTRE DES CAISSES QUI PEIGNENT UNE CARTE DE PUBLICATION** (#7341).
 *
 * Sept écrans montent la MÊME carte (`FeedPostCard`), et chacun la peint depuis
 * SA caisse : le Flux, les Réels, les enregistrées, la page d'un hashtag, les
 * publications d'un profil, celles d'une communauté, et la fiche `/post/$post`. Tout ce qui change une
 * carte — un cœur, un signet, un compteur, une modification, une suppression,
 * une traduction livrée en direct — doit atteindre CHACUNE de ces caisses, sans quoi l'écran qui lit la caisse
 * oubliée montre un contrôle inerte : la requête part, la carte ne bouge pas.
 *
 * La liste vivait RECOPIÉE à trois sites (`feed-gestures.ts#setOn`,
 * `feed-realtime.ts#applyToPostCaches`, `publication-comments.ts`), et chaque
 * recopie avait sa propre longueur : le hashtag et le profil n'étaient dans
 * aucune, les enregistrées manquaient aux compteurs de commentaires. Elle vit
 * ICI, et ces sites la LISENT — un écran qui peint une carte depuis une caisse
 * absente de cette liste est un défaut de CE fichier, pas de ses appelants.
 *
 * **HASHTAG ET PROFIL DÉCLARENT LEUR RACINE ICI**, pas dans leur port : ce
 * registre est atteint par le chunk `realtime` et par le geste, et y tirer
 * `hashtag-posts.ts` ou `author-posts.ts` y porterait leur code réseau. Les
 * ports construisent leur clé DEPUIS ces racines, donc elles ne peuvent pas
 * diverger (même raison de poids que `reels-query-key.ts`).
 */
export const HASHTAG_QUERY_ROOT = ['hashtag'] as const;
export const AUTHOR_POSTS_QUERY_ROOT = ['author-posts'] as const;

type CardList = {
  readonly queryKey: QueryKey;
  /**
   * `exact` quand la racine est PARTAGÉE avec une requête qui ne tient pas de
   * cartes : `['feed', 'new-count']` est un ENTIER (`feed-new-count.ts`), et
   * TanStack compare les clés par préfixe. Sans cette borne, la première
   * écriture lèverait sur `data.pages`.
   */
  readonly exact: boolean;
  /**
   * **LE FIL DES RÉELS EST COMPOSÉ À L'OUVERTURE** (D-66) : son ordre est
   * gelé, il ne se relit ni au focus ni à la reconnexion. Il reçoit donc
   * l'état du LECTEUR, les compteurs et les retraits — exactement ce qu'iOS y
   * câble (`ReelsViewModel.swift:95-183` : `postLiked`, `postUnliked`,
   * `postBookmarked`, `postDeleted`) —, jamais une relecture ni un contenu
   * neuf (`postUpdated` n'y est pas câblé).
   *
   * Une TRADUCTION livrée en direct (#7383, #7382) n'est pas un contenu
   * neuf : elle sert au lecteur le MÊME texte dans sa langue, et ne touche
   * pas l'ordre du fil. Elle passe donc par `updateCardPost` (iOS la pose
   * dans toutes ses caisses, pager des Réels compris —
   * `FeedViewModel.swift`, `feedCache.patchEverywhere`).
   */
  readonly frozen: boolean;
};

/* Les publications d'une communauté (#6379) : la racine est RECOPIÉE de
   `communityPostsQueryKey` (`communities.ts`) au lieu d'être importée — importer
   `communities.ts` ici le faisait précharger, avec `zod`, par chaque écran qui
   tient une carte, au prix du premier affichage. Le témoin « la caisse d'une
   communauté est au registre des cartes » (`community-posts.test.ts`) lie les
   deux : une racine qui diverge le fait tomber. */
const COMMUNITY_POSTS_QUERY_ROOT = ['community-posts'] as const;

const CARD_LISTS: readonly CardList[] = [
  { queryKey: FEED_QUERY_KEY, exact: true, frozen: false },
  { queryKey: REELS_QUERY_ROOT, exact: false, frozen: true },
  { queryKey: BOOKMARKS_QUERY_KEY, exact: true, frozen: false },
  { queryKey: HASHTAG_QUERY_ROOT, exact: false, frozen: false },
  { queryKey: AUTHOR_POSTS_QUERY_ROOT, exact: false, frozen: false },
  { queryKey: COMMUNITY_POSTS_QUERY_ROOT, exact: false, frozen: false },
];

const UNFROZEN_LISTS = CARD_LISTS.filter((list) => !list.frozen);

const filtersOf = (list: CardList) => ({ queryKey: list.queryKey, exact: list.exact });

/**
 * **UNE CAISSE QUE LA LOI NE CHANGE PAS N'EST PAS RÉÉCRITE.** Réécrire une
 * donnée IDENTIQUE n'est pas neutre chez TanStack : `setQueryData` pose
 * `isInvalidated: false` et une date neuve (`successState`, query-core). Une
 * caisse qu'un écho venait de rendre PÉRIMÉE — les enregistrées après un
 * `post:bookmarked` — redevenait fraîche au premier geste posé sur une AUTRE
 * publication, et son écran s'ouvrait sans relire. Rendre `undefined` à
 * l'updater est le « rien à écrire » de TanStack.
 */
const unlessSame =
  <T>(update: (data: T | undefined) => T | undefined) =>
  (data: T | undefined): T | undefined => {
    const next = update(data);
    return next === data ? undefined : next;
  };

export function writeCardCache<T>(queryClient: QueryClient, queryKey: QueryKey, update: (data: T | undefined) => T | undefined): void {
  queryClient.setQueryData<T>(queryKey, unlessSame(update));
}

const writeLists = (queryClient: QueryClient, lists: readonly CardList[], update: (data: CardPages | undefined) => CardPages | undefined): void => {
  lists.forEach((list) => queryClient.setQueriesData<CardPages>(filtersOf(list), unlessSame(update)));
};

const cardsOf = (queryClient: QueryClient, lists: readonly CardList[]) =>
  lists.flatMap((list) => queryClient.getQueriesData<CardPages>(filtersOf(list)));

const cardIn = (data: CardPages | undefined, postId: string): FeedPost | undefined =>
  data?.pages.flatMap((page) => page.posts).find((post) => post.id === postId);

const holds = (data: CardPages | undefined, postId: string): boolean => cardIn(data, postId) !== undefined;

/** Une carte TROUVÉE, et la date à laquelle sa caisse l'a reçue. */
export type CachedCard = { readonly post: FeedPost; readonly updatedAt: number };

const datedIn = (queryClient: QueryClient, queryKey: QueryKey, post: FeedPost | undefined): readonly CachedCard[] =>
  post === undefined ? [] : [{ post, updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0 }];

/**
 * LA CARTE TELLE QU'UN ÉCRAN LA MONTRE, ET SA DATE — la SEULE recherche d'une
 * carte à travers les caisses. Une publication peut n'être peinte QUE par un
 * écran : enregistrée il y a trois jours (#7286), trouvée sous un hashtag,
 * ouverte sur un profil. N'y lire qu'une caisse déduisait « pas aimée » et
 * envoyait `POST` sur le geste qui voulait RETIRER (#7341), et ouvrait la
 * fiche sur un squelette alors que l'écran précédent AFFICHAIT la carte
 * (#7384). La fiche vient en dernier : un lien DIRECT n'a rempli qu'elle.
 *
 * La DATE est celle de la caisse qui a FOURNI la carte : un écran qui s'en
 * amorce la déclare comme la sienne (`initialDataUpdatedAt`), et sa règle de
 * fraîcheur juge alors l'âge réel de la donnée, pas l'instant de l'ouverture.
 */
const findIn = (queryClient: QueryClient, lists: readonly CardList[], postId: string): CachedCard | undefined => {
  const detailKey = postQueryKey(postId);
  const [listed] = cardsOf(queryClient, lists).flatMap(([queryKey, data]) => datedIn(queryClient, queryKey, cardIn(data, postId)));
  return listed ?? datedIn(queryClient, detailKey, queryClient.getQueryData<FeedPost>(detailKey))[0];
};

export function findCachedCard(queryClient: QueryClient, postId: string): CachedCard | undefined {
  return findIn(queryClient, CARD_LISTS, postId);
}

/** L'état « AVANT » d'un geste — la carte seule, sans sa date. */
export function findCardPost(queryClient: QueryClient, postId: string): FeedPost | undefined {
  return findCachedCard(queryClient, postId)?.post;
}

/**
 * **LE TEXTE TEL QUE L'AUTEUR L'A ÉCRIT EN DERNIER** (revue-correction #7534)
 * — la carte d'une caisse VIVANTE, celles que `replaceCardContent` écrit,
 * jamais le fil GELÉ des Réels : il ne reçoit pas les modifications (D-66,
 * `frozen`) et peut tenir un texte que toutes les autres caisses ont déjà
 * remplacé. Un geste sur le CONTENU qui y lirait son « avant » comparerait à
 * un texte périmé et, sur un refus, le recopierait partout.
 */
export function findLiveCardPost(queryClient: QueryClient, postId: string): FeedPost | undefined {
  return findIn(queryClient, UNFROZEN_LISTS, postId)?.post;
}

/**
 * **OUVRIR UNE PUBLICATION DÉJÀ PEINTE LA PEINT TOUT DE SUITE** (#7384) — ce
 * qu'un écran qui OUVRE une publication (la fiche `usePost`, la graine du
 * lecteur des Réels) répand dans sa requête `postQueryKey` : la carte de
 * N'IMPORTE QUELLE caisse du registre, datée de cette caisse. Sa requête naît
 * alors RÉUSSIE — jamais de squelette sur une carte que l'écran précédent
 * montrait — et sa règle de fraîcheur décide seule de la relecture en fond.
 *
 * Aucune caisse ne la porte (lien direct, notification d'une publication
 * jamais vue) : `undefined`, la requête naît en attente et le squelette est
 * juste. Rien n'est inventé.
 *
 * Les deux fonctions sont appelées par TanStack dans le MÊME tour synchrone
 * (`getDefaultState`), sur le même cache : elles trouvent la même carte.
 */
export function cachedCardSeed(queryClient: QueryClient, postId: string) {
  return {
    initialData: (): FeedPost | undefined => findCachedCard(queryClient, postId)?.post,
    initialDataUpdatedAt: (): number | undefined => findCachedCard(queryClient, postId)?.updatedAt,
  };
}

const writeCard = (queryClient: QueryClient, lists: readonly CardList[], postId: string, apply: (post: FeedPost) => FeedPost): void => {
  const update = (post: FeedPost) => (post.id === postId ? apply(post) : post);
  writeLists(queryClient, lists, (data) => mapCardPosts(data, update));
  writeCardCache<FeedPost>(queryClient, postQueryKey(postId), (post) => (post === undefined ? post : apply(post)));
};

/**
 * L'ÉTAT DU LECTEUR ET LES COMPTEURS — un cœur, un signet, un compte servi, un
 * commentaire, un partage. La loi ne reçoit que la carte VISÉE ; chaque caisse
 * qui la montre bascule UNE fois (la même publication ne peut pas porter deux
 * cœurs selon l'écran qui la montre), et celles qui ne la montrent pas restent
 * intactes.
 */
export function updateCardPost(queryClient: QueryClient, postId: string, apply: (post: FeedPost) => FeedPost): void {
  writeCard(queryClient, CARD_LISTS, postId, apply);
}

/** Les champs de TEXTE qu'une publication et la carte qui la cite portent tous deux. */
export type CardText = Pick<FeedPost, 'content' | 'originalLanguage' | 'translations' | 'media'>;

/**
 * LES TRADUCTIONS D'UNE PUBLICATION, PARTOUT OÙ SON TEXTE SE LIT (#26315) — sa
 * carte, et la carte de chaque republication qui la CITE.
 */
export function updateCardText(queryClient: QueryClient, postId: string, apply: (text: CardText) => CardText): void {
  const update = (post: FeedPost): FeedPost => {
    if (post.id === postId) {
      const next = apply(post);
      return next === post ? post : { ...post, ...next };
    }
    const cited = post.repostOf;
    if (cited == null || cited.id !== postId) return post;
    const text = { content: cited.content ?? '', originalLanguage: cited.originalLanguage, translations: cited.translations, media: cited.media } as CardText;
    const next = apply(text);
    return next === text ? post : { ...post, repostOf: { ...cited, ...next } };
  };
  writeLists(queryClient, CARD_LISTS, (data) => mapCardPosts(data, update));
  queryClient.setQueriesData<FeedPost>(
    { queryKey: ['posts'], predicate: ({ queryKey }) => queryKey.length === postQueryKey(postId).length },
    unlessSame((post) => (post === undefined ? post : update(post))),
  );
}

/** LE CONTENU que l'auteur a écrit (`post:updated`) — partout, sauf le fil
 * GELÉ des Réels (voir `frozen`). */
export function replaceCardContent(queryClient: QueryClient, postId: string, apply: (post: FeedPost) => FeedPost): void {
  writeCard(queryClient, UNFROZEN_LISTS, postId, apply);
}

/** LA CARTE QUITTE TOUS LES ÉCRANS (`post:deleted`), les Réels compris. */
type CardPlace = { readonly queryKey: QueryKey; readonly page: number; readonly index: number; readonly post: FeedPost };

const placesIn = (queryKey: QueryKey, data: CardPages | undefined, postId: string): readonly CardPlace[] =>
  (data?.pages ?? []).flatMap((page, pageAt) => {
    const index = page.posts.findIndex((post) => post.id === postId);
    const post = page.posts[index];
    return post === undefined ? [] : [{ queryKey, page: pageAt, index, post }];
  });

const reinsert = (data: CardPages | undefined, place: CardPlace): CardPages | undefined => {
  if (data === undefined || holds(data, place.post.id) || data.pages[place.page] === undefined) return data;
  const pages = data.pages.map((page, pageAt) =>
    pageAt === place.page ? { ...page, posts: [...page.posts.slice(0, place.index), place.post, ...page.posts.slice(place.index)] } : page,
  );
  return { ...data, pages };
};

/**
 * **CE QU'UN RETRAIT OPTIMISTE A ÔTÉ, ET DE QUOI LE RENDRE** (#11156) — la
 * carte retrouve sa PLACE dans chaque caisse qui la tenait, et sa fiche. Le
 * fil GELÉ des Réels ne se relit jamais (D-66) : sans ce retour, un retrait
 * refusé y laissait un trou jusqu'à la réouverture de l'écran.
 */
export function snapshotCardPost(queryClient: QueryClient, postId: string): () => void {
  const places = cardsOf(queryClient, CARD_LISTS).flatMap(([queryKey, data]) => placesIn(queryKey, data, postId));
  const detailKey = postQueryKey(postId);
  const detail = queryClient.getQueryData<FeedPost>(detailKey);
  return () => {
    places.forEach((place) => writeCardCache<CardPages>(queryClient, place.queryKey, (data) => reinsert(data, place)));
    if (detail !== undefined && queryClient.getQueryData(detailKey) === undefined) queryClient.setQueryData(detailKey, detail);
  };
}

export function removeCardPost(queryClient: QueryClient, postId: string): void {
  writeLists(queryClient, CARD_LISTS, (data) => dropCardPost(data, postId));
  queryClient.removeQueries({ queryKey: postQueryKey(postId) });
}

/**
 * CE QUI APPARTIENT AU LECTEUR NE VIENT PAS DU SERVEUR (#7182, extrait de
 * `feed-realtime.ts#merged`, AUCUN changement de règle — #7534). `isLikedByMe`
 * et `isBookmarkedByMe` se lisent PAR LECTEUR ; un événement diffusé à tous ou
 * une réponse servie à CE lecteur ne peuvent pas les porter justes pour
 * chacun. Sans cette préservation, un auteur corrigeant une faute de frappe
 * dé-remplirait le cœur de tous ceux qui avaient aimé — miroir explicite
 * d'iOS, « Preserve local-only state (isLiked) across the update »
 * (`FeedViewModel.swift:1495`).
 *
 * **SITE UNIQUE** — le port du menu « ⋯ » (`publication-actions.ts#editPost`)
 * a besoin de la MÊME loi pour hydrater son optimiste avec la réponse
 * servie, et il vit dans le chunk SYNCHRONE (un geste de carte, jamais
 * différé) alors que `feed-realtime.ts` n'est atteint qu'en `import()` par
 * `socket.ts` (le chunk `realtime`, chargé APRÈS la première peinture) : un
 * port de geste ne peut PAS l'importer sans y traîner tout le temps réel.
 * Elle vit donc ICI, dans le registre que les deux appelants lisent déjà.
 *
 * Un spread CONDITIONNEL, et non `a ?? b` : sous `exactOptionalPropertyTypes`,
 * poser explicitement `undefined` sur une propriété optionnelle est un défaut
 * de type — une propriété ABSENTE et une propriété qui VAUT `undefined` ne sont
 * pas la même chose. La comparaison est `== null` pour couvrir les deux formes
 * d'absence ; un `false` TENU est une réponse du lecteur (« je n'aime pas »),
 * pas une absence, et il survit. Les COMPTEURS ne sont pas préservés —
 * `likeCount` est un agrégat que le serveur tient mieux que nous.
 *
 * `viewerPoints` (#9570) appartient au lecteur lui aussi : une réponse
 * d'écriture et une diffusion ne le portent jamais (contrat #9569) — la carte
 * garde alors la sienne et l'instant de sa dernière annonce (`servedOverHeld`).
 */
export function mergeServedPost(incoming: FeedPost, held: FeedPost): FeedPost {
  return servedOverHeld(
    {
      ...incoming,
      ...(held.isLikedByMe == null ? {} : { isLikedByMe: held.isLikedByMe }),
      ...(held.isBookmarkedByMe == null ? {} : { isBookmarkedByMe: held.isBookmarkedByMe }),
    },
    held,
  );
}

/**
 * LES CAISSES QUI MONTRENT LA CARTE SONT PÉRIMÉES (un 409 sur « aimer » : le
 * lecteur avait déjà réagi ailleurs) — celles-là seulement, et jamais le fil
 * GELÉ des Réels, que le retour en arrière a déjà remis.
 */
export function invalidateCardPost(queryClient: QueryClient, postId: string): void {
  cardsOf(queryClient, UNFROZEN_LISTS)
    .filter(([, data]) => holds(data, postId))
    .forEach(([queryKey]) => void queryClient.invalidateQueries({ queryKey, exact: true }));
  void queryClient.invalidateQueries({ queryKey: postQueryKey(postId) });
}
