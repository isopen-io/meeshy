import { noteListingRefresh } from '@/lib/telemetry/listing-registry';
import { LiveAnnouncement } from '@/components/live-announcement';
import { useListingScrollTelemetry } from '@/lib/telemetry/listing-scroll';
import { useListingSessionId } from '@/lib/telemetry/listing-session';
import { listingAt } from '@/lib/telemetry/served-listing';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useStore } from 'zustand/react';

import { FeedCreateDoor } from '@/components/feed-create-door';
import { FeedPostCard } from '@/components/feed-post-card';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { PullIndicator } from '@/components/pull-indicator';
import { FriendsDoor } from '@/components/friends-door';
import { LargeTitle } from '@/components/large-title';
import { PinnedRailBand } from '@/components/pinned-rail-band';
import { SceneFullscreenGallery } from '@/components/scene-fullscreen-gallery';
import { StoryRail, type StoryRailProps } from '@/components/story-rail';
import { apiDeps } from '@/lib/api/deps';
import { FEED_PAGE_SIZE } from '@/lib/api/feed';
import type { FeedPost } from '@/lib/api/feed-pages';
import { refreshFeedAction, useFeed } from '@/lib/api/query';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { contentPostQueryOptions } from '@/lib/api/content-card';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { FEED_FOCUS_PARAM, focusedFeedOrder } from '@/lib/feed/feed-focus';
import { useOptionalRoute } from '@/lib/router';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { useFeedAutoplayRoot } from '@/lib/feed/use-feed-autoplay';
import { useSceneGallery } from '@/lib/feed/use-scene-gallery';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { loadMoreRootMargin, paginationStateOf, showsAllLoadedHint } from '@/lib/lens/pagination';
import { PINNED_BAND_INSET, PINNED_RAIL_RELEASE_RATIO, PINNED_RAIL_REVEAL_RATIO } from '@/lib/lens/pinned-rail';
import { usePinnedBandInset } from '@/lib/view/use-pinned-band-inset';
import { READING_COLUMN_STYLE } from '@/lib/view/reading-column';
import { useOnline } from '@/lib/net/online';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { FeedNewPostsBanner } from '@/components/feed-new-posts-banner';
import { authorMoodEmoji, authorStoryRing } from '@/lib/view/author-story-ring';
import { FEED_NEW_COUNT_KEY, clearNewPostCount } from '@/lib/api/feed-new-count';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { useCommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { CommentsSheetPortal } from '@/components/publication-comments-sheet-lazy';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useMinute } from '@/lib/view/use-minute';
import { useOutOfView } from '@/lib/view/use-out-of-view';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { useStoryRailProps } from '@/lib/view/use-story-rail';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { Link } from '@/routes/route-table';
import { MAP_FOCUS_PARAM } from '@/lib/shared-locations/map-person';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';

/**
 * LE FIL DES PUBLICATIONS (#5893, #6104, #6277) — destination du bouton
 * flottant de GAUCHE, miroir réduit de `FeedView.swift` (D-1) : le plateau des
 * stories en tête du contenu défilant, un en-tête qui RESTE (#24573), puis les
 * cartes — auteur + heure relative sur la même ligne, corps via le Prisme
 * (`resolveFeedCardModel`, `lib/feed/card-model.ts` — JAMAIS de descente
 * réécrite ici, D-14), média avec placeholder ThumbHash puis chargement
 * paresseux, pagination par curseur. LES GESTES (#6278, D-47, D-48) : aimer,
 * enregistrer et partager écrivent — commenter et repartager restent des
 * statistiques tant qu'ils n'ont pas d'effet (loi 4).
 *
 * LE PLATEAU, LE TITRE ET LA BANDE ÉPINGLÉE SONT CEUX DE LA LISTE (#6277) —
 * iOS monte le même `StoryTrayView` et la même `PinnedStoryTrailBand` sur les
 * deux écrans (`FeedView.swift`). Ici aussi : `StoryRail`, `LargeTitle`,
 * `PinnedRailBand` et `useStoryRailProps`, les MÊMES composants avec la MÊME
 * cote (#6133) — jamais une seconde tuile ni une seconde révélation.
 *
 * LA RANGÉE D'EN-TÊTE NE CÈDE RIEN (#24573, directive porteur du 2026-12-18) :
 * « Feed » et ses portes restent peints, lus et atteignables à toute position
 * de défilement ; c'est le rail qui se réduit, en une bande révélée SOUS eux.
 * Ce qui flotte sous l'en-tête (la bannière des nouveautés) et ce que le
 * scrollport ramène en vue (`scroll-padding-top`) comptent la bande par
 * `--pinned-band-inset`, publiée à la racine du document
 * (`usePinnedBandInset`) pour que la couche des disques la lise aussi.
 *
 * CE QUI N'EST PAS REPRIS, ASSUMÉ (§ 1.5 de la spécification) : le bouton rond
 * « À proximité » de l'en-tête (celui des Réels l'a rejoint avec son lecteur,
 * #6457), le panneau de traduction secondaire et la
 * bannière temps réel « N nouveaux posts » — chacun un contrôle qui ouvrirait
 * une route ou un geste absent (loi 4), ou un compagnon de temps réel hors
 * périmètre lecture seule. Le bouton retour, lui, reste : iOS ferme le fil par
 * le disque qui l'a ouvert, le web a une adresse et doit pouvoir la quitter.
 *
 * LE MENU « PLUS D'OPTIONS » A SES GESTES (#7533) — il figurait dans la
 * liste ci-dessus faute d'actions à servir. Supprimer, épingler et signaler
 * une publication ont désormais leur port (`lib/api/publication-actions.ts`,
 * `reportPost`) : le « ⋯ » se pose en haut à droite de chaque carte
 * (`feed-post-menu.tsx`), servi par `usePostGesture().menu`.
 *
 * LE PLACEHOLDER DE COMPOSEUR A UNE PORTE (#7449) — il figurait dans la liste
 * ci-dessus tant qu'aucune adresse ne créait de `Post.type = 'POST'` ni
 * `'REEL'` : c'était un contrôle sans effet, donc un contrôle à ne pas
 * dessiner. `FeedCreateDoor` le remplace dans l'EN-TÊTE plutôt qu'en tête de
 * liste — la rangée d'iOS coûterait le plateau des stories, qui occupe déjà
 * cette place ici, et une porte d'en-tête reste atteignable une fois le fil
 * défilé.
 *
 * LE CHROME PREND LA FENÊTRE, LE CONTENU PREND LA COLONNE (#7449, directive
 * porteur du 2026-09-22) — `READING_COLUMN_STYLE` (`lib/view/reading-column.ts`)
 * est posée sur les CARTES, le squelette et les états vide/erreur ; l'en-tête,
 * le plateau des stories et le scrollport (donc la barre de défilement)
 * gardent toute la largeur de la fenêtre.
 *
 * La première écriture de ce lot bornait le SCROLLPORT : plus simple d'un
 * `style`, et faux — elle emportait avec elle le titre « Meeshy Feed » et le
 * plateau, qui sont du CHROME et n'ont aucune raison de rétrécir. C'est la
 * mesure de LECTURE qu'on borne (une ligne trop longue se relit mal), jamais
 * l'application.
 *
 * La borne ne mord qu'au-delà d'elle-même : aux deux gabarits que les gates
 * mesurent (390 × 844, 320 × 568), le rendu est au pixel près celui d'avant.
 */
const EMPTY_POSTS: readonly FeedPost[] = [];

/** L'estimation de hauteur d'une carte — une carte texte+média occupe bien
 * plus que la rangée de 88 px de la Lentille ; la marge de chargement du
 * défilement infini (`loadMoreRootMargin`) suit cette échelle. */
const FEED_ROW_HEIGHT_ESTIMATE = 420;

/**
 * **LA HAUTEUR DE L'EN-TÊTE, DÉCLARÉE** — `CollapsibleHeaderMetrics.
 * expandedHeight` (64). La réserve du couloir ci-dessous se calcule depuis
 * elle : mesurée, elle aurait dépendu de la hauteur de ligne d'un titre, et la
 * première écriture de ce fichier l'avait relevée à 65 au navigateur.
 */
export const FEED_HEADER_HEIGHT = 64;

/**
 * **LA RÉSERVE DU COULOIR DES DISQUES FLOTTANTS** (#6277) — la loi d'iOS, jamais
 * une cote magique.
 *
 * iOS pose les disques sous `FloatingButtonSafeZone.top` et ouvre son fil par
 * un plateau de hauteur FIXE (`StoryTrayView.frame(height: 120)`, présent même
 * sans story puisqu'il porte « Moi ») : la première carte commence toujours
 * sous le couloir. Le rail du web ne peint RIEN sans corpus (`StoryRail`) —
 * la loi se porte donc par un PLANCHER sur le chrome qui le contient : le bas du
 * couloir (`FLOATING_CORRIDOR_BOTTOM`, `lib/view/floating-corridor.ts`) moins
 * la hauteur de l'en-tête. L'encoche s'annule dans la soustraction : elle
 * décale à la fois le couloir (`env(safe-area-inset-top)`) et l'écran (`pt-safe`).
 *
 * Avec des stories, le plateau (anneau de 94 + libellé) dépasse le plancher et
 * c'est lui qui occupe le couloir — le disque du Flux survole alors sa première
 * tuile, exactement comme la cible `targets/feed.*.png`, qui y garde une cible
 * de 44 px atteignable (`check-floating-clearance.mjs`).
 */
export const FEED_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - FEED_HEADER_HEIGHT;

export function scrollFeedToTop(frame: HTMLElement | null): void {
  frame?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

export function FeedHeader({ pinned, railProps }: { readonly pinned: boolean; readonly railProps: StoryRailProps }) {
  const language = currentInterfaceLanguage();
  return (
    /* `relative` : le repère de la bande épinglée, DERNIÈRE enfant de l'en-tête
       — elle s'accroche à son bord bas sans rien pousser, et vient après le
       titre et les portes dans l'ordre lu (`PinnedRailBand`). */
    <header className="relative flex shrink-0 items-center gap-2 px-3" style={{ height: FEED_HEADER_HEIGHT }}>
      <LargeTitle title="Feed" />
      {/* LA CARTE (#22651) — la carte unifiée, ouverte côté publications : la
          porte du Feed d'iOS (`UnifiedMapEntry.feed`), avant celle des Amis
          comme sur Chats. */}
      <Link
        to="sharedLocations"
        search={{ [MAP_FOCUS_PARAM]: 'publications' }}
        aria-label={translate(language, 'feed.header.map')}
        draggable={false}
        data-feed-map
        className="btn-press grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <GlyphSvg glyph={FEED_GLYPHS.mapPin} size={22} />
      </Link>
      {/* AMIS (#21315) — la même porte que sur Chats, avec la pastille des
          demandes reçues. */}
      <FriendsDoor language={language} plain />
      {/* PUBLIER (#7449) — « Publication » ou « Réel », deux adresses sous une
          porte. Elle se pose À GAUCHE des Réels et ce n'est pas un goût :
          `check-reels.mjs` mesure que « Lancer les Réels » touche le bord droit
          (`innerWidth - right <= 16`) et `check-feed-disc.mjs` qu'il vit dans
          les 64 derniers pixels — la place que la cible iOS lui donne. */}
      <FeedCreateDoor language={language} />
      {/* LANCER LES RÉELS (#6457) — la première action de l'en-tête d'iOS
          (`FeedView.swift`, `reelsButton` ⇒ `ReelsPresenter.presentFresh()`),
          en haut à droite, sans graine. Le disque flottant de droite se pose
          SOUS l'en-tête (`FLOATING_TOP`) : il ne couvre pas ce bouton. */}
      <Link
        to="reels"
        aria-label={translate(language, 'feed.header.reels')}
        draggable={false}
        data-feed-reels
        className="grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <GlyphSvg glyph={FEED_GLYPHS.monitorPlay} size={22} />
      </Link>
      <PinnedRailBand pinned={pinned} railProps={railProps} />
    </header>
  );
}

/**
 * LE CHROME HAUT DU CONTENU DÉFILANT — le grand plateau, qui SORT du champ au
 * défilement comme tout contenu (#6103), posé sur la réserve du couloir.
 * `-mx-3` neutralise le `px-3` du scrollport : le plateau court de bord à bord,
 * comme sur la liste. `observe` est la réf de rappel de `useOutOfView` ; `inert`
 * retire le plateau des deux arbres pendant que la bande épinglée le relaie
 * sous l'en-tête (voir `StoryRail`).
 */
export function FeedTopChrome({
  railProps,
  inert,
  observe,
}: {
  readonly railProps: StoryRailProps;
  readonly inert: boolean;
  readonly observe?: (node: Element | null) => void;
}) {
  return (
    /* `pt-3` — l'air d'iOS au-dessus du plateau (`FeedView`, `LazyVStack
       .padding(.top, 12)`) : sans lui, le libellé de la première tuile passait
       sous le bas du disque du Flux (mesuré à la capture). `border-box` : le
       plancher COMPTE cet air, la loi du couloir reste exacte. */
    <li className="-mx-3 shrink-0 pt-3" style={{ minHeight: FEED_TOP_RESERVE }}>
      <StoryRail ref={observe} variant="grande" inert={inert} {...railProps} />
    </li>
  );
}

/** `status === 'error'`, à CACHE VIDE — miroir `ListError` (`conversations.tsx`). */
export function FeedError({ online, onRetry, isPending = false }: { readonly online: boolean; readonly onRetry: () => void; readonly isPending?: boolean }) {
  const language = currentInterfaceLanguage();
  return (
    <li role="alert" className="grid flex-1 content-center" style={READING_COLUMN_STYLE}>
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'feed.error.title' : 'feed.offline.title')}
        message={translate(language, online ? 'feed.error.body' : 'feed.offline.body')}
        primary={{ title: translate(language, 'feed.retry'), perform: onRetry, isPending }}
        announces={false}
      />
    </li>
  );
}

export function FeedEmpty() {
  const language = currentInterfaceLanguage();
  return (
    <li className="grid flex-1 content-center justify-items-center gap-3 px-6 text-center" style={READING_COLUMN_STYLE}>
      <Glyph name="image" size={40} style={{ color: 'var(--color-ios-ink-3)' }} />
      <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {translate(language, 'feed.empty.title')}
      </p>
    </li>
  );
}

const SKELETON_CARDS_COLD_START = 3;
/** Pendant que la page SUIVANTE arrive (#6987) : deux cartes — assez pour
 * couvrir ce que le défilement découvre, pas de quoi promettre une page. */
const SKELETON_CARDS_LOAD_MORE = 2;

/** Le squelette au démarrage à froid (cache vide, requête en vol) — jamais sur
 * un rafraîchissement de fond (§ Instant App Principles) — et, à `count: 2`,
 * ce qui tient la place de la page suivante sous le dernier post (#6987) :
 * la MÊME carte fantôme, jamais un indicateur sur du fond nu. */
export function FeedSkeleton({ count = SKELETON_CARDS_COLD_START }: { readonly count?: number } = {}) {
  return (
    /* AUCUN `aria-busy` ICI — le scrollport qui PORTE ce squelette l'annonce
       déjà (`FeedScreen`) ; le poser deux fois faisait lire « Chargement du
       fil » deux fois de suite (revue-correction #5893). */
    <div aria-hidden="true" className="flex flex-col gap-3" style={READING_COLUMN_STYLE}>
      {Array.from({ length: count }, (_, i) => i).map((i) => (
        <div key={i} className="flex flex-col gap-2 p-3" style={{ backgroundColor: 'var(--color-ios-card)', borderRadius: 18 }}>
          <div className="flex items-center gap-2.5">
            <MeeshySkeleton shape={{ kind: 'circle', diameter: 40 }} />
            <div className="flex flex-1 flex-col gap-1.5">
              <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.4, height: 12 }} />
              <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.25, height: 10 }} />
            </div>
          </div>
          <MeeshySkeleton shape={{ kind: 'card', aspect: 4 / 3, radius: 12 }} />
        </div>
      ))}
    </div>
  );
}

export default function FeedScreen() {
  const frame = useRef<HTMLUListElement | null>(null);
  /** LE RETOUR RAMÈNE À LA MÊME POSITION (§ 0 de la spécification) — même
   * dispositif que la Lentille (`routes/conversations.tsx`). */
  useScrollportMemory(frame);
  const online = useOnline();
  const feed = useFeed();
  const { languages: readerLanguages } = useReaderLanguages();
  /** `minute` force le recalcul de l'heure relative à chaque minute — même
   * discipline que la Lentille (`useMinute`, `conversations.tsx`). */
  const minute = useMinute();

  const session = useStore(sessionStore, (s) => s.session);
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  const railProps = useStoryRailProps(viewer.id ?? undefined, viewer.avatar, viewer.displayName);
  /** La bande épinglée se révèle SOUS la rangée d'en-tête quand le grand
   * plateau est SORTI du scrollport — mêmes seuils que la liste
   * (`lib/lens/pinned-rail.ts`). Le titre, lui, ne bouge plus (#24573). */
  const { pinned, observe: observeGrandRail } = useOutOfView({
    root: frame,
    revealRatio: PINNED_RAIL_REVEAL_RATIO,
    releaseRatio: PINNED_RAIL_RELEASE_RATIO,
  });
  /** La hauteur que la bande ajoute au chrome collant, publiée à la racine du
   * document : la bannière, le scrollport et la couche des disques la lisent. */
  usePinnedBandInset(pinned);

  const loading = feed.data === undefined && !feed.isError;
  const paginationState = paginationStateOf(feed);
  const listingSessionId = useListingSessionId();
  const onPullRefresh = useCallback(() => {
    noteListingRefresh(listingSessionId);
    return refreshFeedAction();
  }, [listingSessionId]);
  const pull = usePullToRefresh({ root: frame, onRefresh: onPullRefresh, threshold: PULL_THRESHOLD });
  /* LE FEED POSITIONNÉ SUR UNE PUBLICATION (#21307) — `?post=<id>`, posé par
     la carte d'un contenu : la publication en tête, cache des cartes d'abord,
     et le fil dessous, sans doublon. Lu sur la route si elle existe : un
     témoin monte aussi le fil hors routeur. */
  const focusParam = useOptionalRoute()?.search.get(FEED_FOCUS_PARAM) ?? null;
  const focusId = focusParam !== null && isValidObjectId(focusParam) ? focusParam : null;
  const queryClient = useQueryClient();
  const focused = useQuery({ ...contentPostQueryOptions({ ...apiDeps, postId: focusId ?? '', queryClient }), enabled: focusId !== null });
  const focusedPost = focusId === null ? undefined : focused.data;
  const posts = useMemo(() => focusedFeedOrder(feed.data ?? EMPTY_POSTS, focusedPost), [feed.data, focusedPost]);
  useLayoutEffect(() => {
    if (focusId !== null) frame.current?.scrollTo({ top: 0 });
  }, [focusId]);
  useListingScrollTelemetry({ frame, surface: 'feed', listingSessionId, loaded: posts.length });
  /**
   * CE QUI EST ARRIVÉ PENDANT QU'ON LISAIT (#7182) — le compte que
   * `applyPostCreated` tient sur l'écoute de `post:created`. Il vit dans le
   * cache de requêtes parce que c'est le canal que la socket et cet écran
   * partagent déjà ; `enabled` reste vrai mais `staleTime: Infinity` garantit
   * que la `queryFn` ne sert QUE de valeur initiale — ce compte n'a aucune
   * source serveur, il naît et meurt avec l'onglet.
   */
  const newPosts = useQuery({ queryKey: FEED_NEW_COUNT_KEY, queryFn: () => 0, staleTime: Infinity, gcTime: Infinity });
  const onSeeNewPosts = useCallback(() => {
    scrollFeedToTop(frame.current);
    clearNewPostCount(queryClient);
  }, [queryClient]);


  const models = useMemo(
    () => posts.map((post) => resolveFeedCardModel(post, { preferredLanguages: readerLanguages, now: new Date() })),
    // `minute` n'entre dans AUCUNE expression du calcul : c'est volontaire —
    // elle y est la clé qui fait réévaluer `new Date()` (même motif que
    // `conversations.tsx`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [posts, readerLanguages, minute],
  );

  /* COMMENTER DEPUIS LE FIL — `onComment` vient du MÊME hôte que les deux
     autres gestes de la rangée (`use-post-gesture.ts`) : l'adresse du fil
     s'écrit une seule fois pour les quatre écrans qui montent la carte. Elle
     était recopiée ici, et deux de ces écrans l'avaient oubliée. */
  const comments = useCommentsSheetHost(null);
  const { announcement, tone, onGesture, onShare, onComment, onRepost, repostConfirm, menu } = usePostGesture({ openComments: comments.open });

  // L'ÉLECTION DE LA SCÈNE QUI JOUE (#6898 § 5.3) — UN SEUL
  // `IntersectionObserver`, posé ici, pour toutes les cartes du fil.
  const { registerScene } = useFeedAutoplayRoot(frame);
  // LE PLEIN ÉCRAN D'UNE SCÈNE (#6902) — EN PLACE, jamais une navigation vers
  // le détail (§ 0 de la spécification `scenes-plein-ecran`) : `useSceneGallery`
  // est le MÊME hôte que `routes/post.tsx`, `SceneFullscreenGallery` compose
  // le lot depuis les modèles déjà résolus par CE fil (jamais une seconde
  // résolution, D-14).
  const sceneGallery = useSceneGallery();

  /** LE DÉFILEMENT INFINI (miroir de la Lentille, `lib/view/use-load-more-sentinel.ts`
   * — « le fil réutilisera ce hook tel quel »). ARMÉ au seul état `idle`, et
   * seulement s'il y a déjà des cartes : une liste vide ne doit rien charger
   * en boucle (même garde que `conversations.tsx`). */
  const { observe: observeTail } = useLoadMoreSentinel({
    root: frame,
    rootMargin: loadMoreRootMargin(FEED_ROW_HEIGHT_ESTIMATE),
    enabled: paginationState === 'idle' && models.length > 0,
    onReach: () => void feed.fetchNextPage(),
  });

  const language = currentInterfaceLanguage();

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <FeedHeader pinned={pinned} railProps={railProps} />
      {/* ELLE FLOTTE — exception à D-50 arbitrée par le porteur le 2026-09-20 :
          dans le flux, elle n'aurait été visible qu'en haut du fil, là où son
          information est déjà sous les yeux et son geste sans objet.
          Sous l'en-tête ; elle descend d'elle-même sous la bande quand celle-ci
          est révélée, jamais par-dessus ses anneaux (#24573). */}
      <FeedNewPostsBanner count={newPosts.data ?? 0} topPx={FEED_HEADER_HEIGHT + 8} onTap={onSeeNewPosts} />
      <LiveAnnouncement text={announcement} tone={tone} marker="feed" />
      <PullIndicator phase={pull.phase} offsetPx={pull.offsetPx} reducedMotion={pull.reducedMotion} />
      <ul
        ref={frame}
        id="contenu"
        className="scrollbar-none overscroll-contain flex flex-1 flex-col gap-3 overflow-y-auto px-3 pb-safe"
        /* `scrollPaddingTop` : un focus ou une ancre ramenés en vue se posent
           SOUS la bande révélée, jamais derrière elle (WCAG 2.4.11). */
        style={{ scrollPaddingTop: PINNED_BAND_INSET, ...pullTransform(pull.phase, pull.offsetPx) }}
        {...(loading ? { 'aria-busy': true, 'aria-label': translate(language, 'feed.loading') } : {})}
      >
        <FeedTopChrome railProps={railProps} inert={pinned} observe={observeGrandRail} />
        {feed.data === undefined && feed.isError ? (
          <FeedError online={online} onRetry={() => void feed.refetch()} isPending={feed.isFetching} />
        ) : loading ? (
          <li>
            <FeedSkeleton />
          </li>
        ) : models.length === 0 ? (
          <FeedEmpty />
        ) : (
          <>
            {models.map((model, index) => (
              /* LA COLONNE EST SUR LA CARTE (#7449) — pas sur le scrollport,
                 et c'est la directive porteur du 2026-09-22 : le CHROME prend
                 la fenêtre (l'en-tête, le plateau des stories, la barre de
                 défilement), seul le CONTENU se borne. Bornée plus haut, la
                 colonne emportait le plateau et le titre avec elle. */
              <li key={model.id} style={READING_COLUMN_STYLE}>
                <FeedPostCard
                  model={model}
                  listing={listingAt({ position: index, served: posts[index]?.servedListing, fallbackSource: 'other', listingSessionId })}
                  /* L'ANNEAU DE STORY VIENT DU CORPUS QUE CET ÉCRAN TIENT DÉJÀ
                     (#7185) : `railProps.groups` est chargé pour le plateau, et
                     l'anneau d'une carte s'y LIT — zéro requête ajoutée, là où
                     demander « cet auteur a-t-il une story ? » par carte en
                     aurait coûté une par avatar. */
                  {...(() => {
                    const anneau = authorStoryRing(railProps.groups, model.author.id);
                    const humeur = authorMoodEmoji(railProps.groups, model.author.id);
                    return {
                      ...(anneau === null ? {} : { storyRing: anneau }),
                      ...(humeur === null ? {} : { mood: humeur }),
                    };
                  })()}
                  onGesture={onGesture}
                  onShare={onShare}
                  onComment={onComment}
                  onRepost={onRepost}
                  menu={menu}
                  preferredLanguages={readerLanguages}
                  onOpenScene={sceneGallery.onOpenScene}
                  registerScene={registerScene}
                />
              </li>
            ))}
            <LensPaginationFooter
              state={paginationState}
              showsAllLoadedHint={showsAllLoadedHint(posts.length, FEED_PAGE_SIZE)}
              exhaustedLabel={translate(language, 'feed.allLoaded')}
              loadingMoreContent={<FeedSkeleton count={SKELETON_CARDS_LOAD_MORE} />}
              onRetry={() => void feed.fetchNextPage()}
              sentinelRef={observeTail}
            />
          </>
        )}
      </ul>
      <SceneFullscreenGallery
        request={sceneGallery.open}
        models={models}
        preferredLanguages={readerLanguages}
        onClose={sceneGallery.close}
      />
      <CommentsSheetPortal host={comments} presentation="list" commentCount={models.find((model) => model.id === comments.postId)?.stats.commentCount} />
      {repostConfirm}
    </div>
  );
}
