import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LiveAnnouncement } from '@/components/live-announcement';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ModelPostMenu, type PostMenuHost } from '@/components/feed-post-menu';
import { imagerReel } from '@/lib/reels/reel-imager';
import { GlyphSvg, Glyph } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { CommentsSheetPortal } from '@/components/publication-comments-sheet-lazy';
import { ReelPage } from '@/components/reel-page';
import { isContentRefusal, useVisitorInvitation } from '@/components/visitor-invitation';
import { BUTTON, GLYPH_SIZE } from '@/components/ui-chrome';
import { CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { ViewerDisc, ViewerTopBar } from '@/components/viewer-chrome';
import { cachedCardSeed } from '@/lib/api/card-caches';
import { apiDeps } from '@/lib/api/deps';
import { feedQuery } from '@/lib/api/feed';
import { bookmarkedPostsQuery } from '@/lib/api/bookmarked-posts';
import { OPENED_FROM_PARAM } from '@/lib/view/content-open';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { PostToggleKind } from '@/lib/feed/interactions';
import { postQueryOptions } from '@/lib/api/publication-detail';
import { reelsQuery } from '@/lib/api/reels';
import { resolveFeedCardModel, type FeedCardModel } from '@/lib/feed/card-model';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { currentHistory, reelsExitOf } from '@/lib/reels/exit';
import { createReelMediaUnlocker, currentReelUnlockScope } from '@/lib/reels/media-unlock';
import { reelPrimeSourceOf } from '@/lib/reels/scene';
import { createPagerSettle } from '@/lib/reels/settle';
import { useReelPreload } from '@/lib/reels/use-reel-preload';
import { activeIndexOf, composeReelThread, entryReelIds, holdReelThread, neighborIndex, pageModeOf, reelSeedOf, reelVisitorState, shouldLoadMoreReels, withoutHiddenReels } from '@/lib/reels/thread';
import { useRoute } from '@/lib/router';
import { chromeYields } from '@/lib/view/chrome-yields';
import { modalLayersOpen } from '@/lib/view/modal-layers';
import { sceneYieldOf, writingSceneScale, yieldingScene } from '@/lib/view/scene-yields';
import { REEL_COLUMN_STYLE } from '@/lib/view/reading-column';
import { SWIPED_REEL, entryAttribution } from '@/lib/view/content-open';
import { useViewAttribution } from '@/lib/view/reading-telemetry';
import { screenGestureYields, shortcutYieldsToTarget } from '@/lib/view/shortcut-scope';
import { useCommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { useMinute } from '@/lib/view/use-minute';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { usePublicationRoom } from '@/lib/view/use-publication-room';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useSettled } from '@/lib/view/use-settled';
import { useViewer } from '@/lib/view/use-viewer';
import { href, navigate } from '@/routes/route-table';

/**
 * LES RÉELS (#6457) — miroir de `ReelsPlayerView` et `ReelsViewModel` (iOS) :
 * un pager VERTICAL plein écran, un réel à la fois.
 *
 * - **Ouverture instantanée** : les réels déjà reçus par le Flux, et la graine
 *   dès qu'une caisse du registre la porte (`card-caches.ts` : hashtag, profil,
 *   enregistrées, fiche — #7384), se peignent au premier rendu ; le fil de la
 *   passerelle (`scope=reels`, affinité à la graine) s'ajoute DERRIÈRE. Un
 *   squelette n'apparaît qu'à cache vide, ou le temps de lire une graine
 *   inconnue (lien profond) — la poser après coup en tête déplacerait le réel
 *   regardé.
 * - **Le défilement est celui du navigateur** : `scroll-snap` obligatoire, un
 *   arrêt par réel (`snap-always`). Le geste reste sur le compositeur — aucun
 *   suivi du doigt réécrit en JavaScript, aucune transition qui l'amortit. Le
 *   réel visible se lit sur la position (`activeIndexOf`), une fois le geste
 *   FINI (`lib/reels/settle.ts`) : jamais à mi-balayage.
 * - **Au clavier**, flèches et Page haut/bas valent le balayage ; le défilement
 *   est instantané sous `prefers-reduced-motion`. Échap referme.
 * - **La sortie est l'historique** : `/reels` est une adresse, le retour du
 *   navigateur comme le retour matériel d'Android (qui recule l'historique de la
 *   WebView) la quittent. Le bouton recule seulement vers une entrée de Meeshy
 *   et remplace l'adresse par le Flux sinon (`lib/reels/exit.ts`, #6498) :
 *   `history.length` compte aussi les pages des autres sites.
 * - **Les disques flottants n'y sont pas** (`floating-gate.ts`, liste fermée) :
 *   iOS présente les Réels par-dessus toute la navigation.
 * - **Hors ligne avec des réels, la coquille le dit** : la pastille de
 *   synchronisation (`components/sync-pill.tsx`) est le signal de coupure de
 *   TOUTE l'application, posée en haut au centre. Une seconde annonce propre à
 *   cet écran s'y superposait (mesuré à la capture, 320 × 568) : un même état
 *   ne se dit qu'une fois, au même endroit que partout ailleurs. Seul le cache
 *   FROID a son état dessiné ici, parce qu'il n'y a alors rien d'autre à voir.
 * - **UNE salle de publication, celle du réel où le lecteur S'ARRÊTE** (#7395,
 *   #6485) — miroir de `ReelsViewModel.currentId` (iOS : quitter l'ancienne,
 *   rejoindre la nouvelle, aucune pour les voisins préchargés). C'est elle qui
 *   apporte au lecteur non ami de l'auteur la traduction du texte et les
 *   comptes en direct. Un défilement d'un trait traverse plusieurs pages sans
 *   s'y poser (`scroll-snap`, une image par page lue) : la salle attend que le
 *   réel visible soit POSÉ (`REEL_ROOM_SETTLE_MS`). Chaque `post:join` et
 *   `post:leave` puise dans le seau par utilisateur de la passerelle
 *   (`PostReactionHandler`, 30 par minute, partagé avec les réactions) —
 *   rejoindre les réels traversés le viderait pour rien.
 */
const EMPTY_POSTS: readonly FeedPost[] = [];

/** Assez long pour qu'un défilement d'un trait ne se pose sur aucune des pages
 * qu'il traverse, assez court pour que la salle soit tenue bien avant la fin
 * d'un réel. */
const REEL_ROOM_SETTLE_MS = 400;

const KEY_DIRECTION: Readonly<Record<string, 'next' | 'previous'>> = {
  ArrowDown: 'next',
  PageDown: 'next',
  ArrowUp: 'previous',
  PageUp: 'previous',
};

/** Le son d'abord COUPÉ tant que la page n'a reçu aucune activation : un
 * navigateur refuse une lecture sonore sans geste préalable (lien profond),
 * jamais une lecture muette. Venu d'un tap dans le Flux, le son est ouvert. */
function hasUserActivation(): boolean {
  if (typeof navigator === 'undefined') return false;
  const activation = (navigator as Navigator & { readonly userActivation?: { readonly hasBeenActive?: boolean } }).userActivation;
  return activation?.hasBeenActive === true;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * **« RETOUR » DU LECTEUR** — la barre haute COMMUNE des plein écrans
 * (`ViewerTopBar`, #8879), sans identité : ici l'auteur reste en BAS avec la
 * légende, dans la page (divergence admise — un pager VERTICAL porte son
 * identité dans le contenu de la page, qui défile avec lui ; la barre fixe ne
 * tient que la sortie). Le réel se QUITTE par ‹ (`kind: 'back'`, en TÊTE de
 * barre, retournée en RTL) — Échap ou le retour matériel —, jamais d'un
 * glissé vers le bas, qui passe au réel suivant.
 */
export function ReelsBackButton({
  language,
  onBack,
  hidden = false,
  trailing,
}: {
  readonly language: InterfaceLanguage;
  readonly onBack: () => void;
  /** La feuille de commentaires est ouverte (`chromeYields`, #8601). */
  readonly hidden?: boolean;
  /** Le menu « … » du réel regardé, au bord de FIN (#11156). */
  readonly trailing?: React.ReactNode;
}) {
  return (
    <ViewerTopBar
      placement="overlay"
      hidden={hidden}
      {...(trailing === undefined ? {} : { trailing })}
      exit={{ kind: 'back', label: translate(language, 'reels.back'), onExit: onBack, probe: { 'data-reels-back': '' } }}
    />
  );
}

/**
 * **LE MENU « … » DU RÉEL REGARDÉ** (#11156) — miroir `ReelMoreOptionsMenu`
 * (`ReelsPlayerView+ActionRail.swift`), monté par la barre haute au bord de
 * FIN : les MÊMES entrées que la carte du fil (`postMenuEntries`, via
 * `ModelPostMenu`) — Ouvrir, Copier, puis Épingler ·
 * Modifier · Supprimer pour l'auteur, Retirer (modération) · Signaler pour
 * les autres.
 */
export function ReelsMoreMenu({
  model,
  menu,
  onShare,
  onGesture,
}: {
  readonly model: FeedCardModel;
  readonly menu: PostMenuHost;
  readonly onShare: (postId: string) => void;
  readonly onGesture: (postId: string, kind: PostToggleKind) => void;
}) {
  return <ModelPostMenu model={model} isDetail={false} tone="overlay" menu={menu} onShare={onShare} onGesture={onGesture} shareInRail bookmarkInRail imagerInRail face={REELS_MENU_FACE} />;
}

/** Le « ⋯ » de la barre a le disque de son voisin « Retour » (#21863, `ReelFeedCard.swift:297`) : même cible, même verre. */
const REELS_MENU_FACE = { className: `${CHROME_ACTION_HIT_CLASS} pointer-events-auto`, disc: <ViewerDisc glyph={<GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={20} />} /> } as const;

/** Le démarrage à froid SEUL — jamais sur un rafraîchissement de fond. */
export function ReelsSkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div role="status" aria-busy="true" data-reels-skeleton className="absolute inset-0 bg-media-backdrop">
      <span className="sr-only">{translate(language, 'reels.loading')}</span>
      <div aria-hidden="true" className="absolute inset-x-4 flex flex-col gap-2.5" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 28px)' }}>
        <div className="rounded-chip" style={{ width: 150, height: 14, backgroundColor: 'var(--color-media-hairline)' }} />
        <div className="rounded-chip" style={{ width: 230, height: 12, backgroundColor: 'var(--color-media-fill)' }} />
      </div>
    </div>
  );
}

function StateFrame({ children, ...rest }: { readonly children: React.ReactNode } & Readonly<Record<`data-${string}`, string>> & { readonly role?: string }) {
  return (
    <div {...rest} className="absolute inset-0 grid content-center justify-items-center gap-3 bg-media-backdrop px-8 text-center">
      {children}
    </div>
  );
}

export function ReelsEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <StateFrame data-reels-empty="">
      <GlyphSvg glyph={FEED_GLYPHS.monitorPlay} size={44} style={{ color: 'var(--color-on-media-3)' }} />
      <p className="text-body font-semibold text-on-media">{translate(language, 'reels.empty')}</p>
    </StateFrame>
  );
}

/** `online` faux ⇒ la coupure, sans promettre des réels déjà chargés : cet état
 * n'existe qu'à cache vide. */
export function ReelsFailure({ language, online, onRetry }: { readonly language: InterfaceLanguage; readonly online: boolean; readonly onRetry: () => void }) {
  return (
    <StateFrame role="alert" data-reels-failure={online ? 'error' : 'offline'}>
      <span style={{ color: online ? 'var(--color-error)' : 'var(--color-on-media-3)' }}>
        <Glyph name="warningCircle" size={GLYPH_SIZE.xl} />
      </span>
      <p className="text-body font-semibold text-on-media">{translate(language, online ? 'reels.error' : 'reels.offline')}</p>
      <p className="text-caption" style={{ color: 'var(--color-on-media-3)' }}>
        {translate(language, online ? 'reels.error.hint' : 'reels.offline.cold')}
      </p>
      <button type="button" onClick={onRetry} className={BUTTON.primary}>
        {translate(language, 'reels.retry')}
      </button>
    </StateFrame>
  );
}

export default function ReelsScreen() {
  const language = currentInterfaceLanguage();
  /* DEUX ADRESSES, UNE GRAINE (#7298) — `/reels?seed=<id>` (le Flux) et
     `/reel/<id>` (le lien que la passerelle grave à chaque partage) ouvrent le
     MÊME écran ; `reelSeedOf` est le seul endroit qui décide laquelle nomme le
     réel d'entrée. */
  const { params, search } = useRoute();
  const seed = reelSeedOf({ params, search });
  /* LE PREMIER RÉEL porte la provenance d'entrée (tap d'un listing, lien,
     notification…), les réels atteints par balayage `listing` / `reels` (#10483). */
  const entry = useViewAttribution();
  const [viewAttribution] = useState(() => entryAttribution(entry, SWIPED_REEL));
  const online = useOnline();
  const displayLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  const minute = useMinute();
  /* LE RÉEL RETIRÉ QUITTE LA PILE AVANT LA RÉPONSE (#11156), et y revient
     si la passerelle refuse — le registre des caisses le rend aussi
     (`snapshotCardPost`), mais la graine se relit pendant le vol. */
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const onDeleting = useCallback((postId: string) => {
    setHiddenIds((ids) => new Set([...ids, postId]));
    return () => setHiddenIds((ids) => new Set([...ids].filter((id) => id !== postId)));
  }, []);
  const { announcement, tone, onGesture, onShare, onRepost, repostConfirm, menu } = usePostGesture({ onDeleting });
  const [soundOn, setSoundOn] = useState(hasUserActivation);
  const toggleSound = useCallback(() => setSoundOn((on) => !on), []);
  const soundBlocked = useCallback(() => setSoundOn(false), []);

  /* UN VISITEUR ANONYME N'A NI L'UN NI L'AUTRE (#6484) — les deux routes
     exigent un `registeredUser`, même garde que `CommentThread.canWrite`.
     `useViewer` est PARTAGÉ avec `comment-thread.tsx` (#6484,
     `lib/view/use-viewer.ts`) : aucun des deux ne le paie deux fois. */
  const viewer = useViewer();
  const canWrite = viewer.id !== null && !viewer.isAnonymous;
  /* LE VISITEUR D'UN LIEN PARTAGÉ (#9149) — sans compte, il lit le réel
     NOMMÉ (`GET /posts/:id` le sert s'il est public), jamais le fil des réels
     (`scope=reels` exige une session) : le pager ne porte que la graine, et
     l'invitation se pose par-dessus. */
  const visitor = !canWrite;

  /* Le Flux est OBSERVÉ, jamais rechargé d'ici : ses réels ouvrent le lecteur,
     et ses bascules (aimer, enregistrer) s'y reflètent. */
  const queryClient = useQueryClient();
  const fromBookmarks = search.get(OPENED_FROM_PARAM) === 'bookmarks';
  const feed = useInfiniteQuery({ ...feedQuery(apiDeps), enabled: false });
  const bookmarks = useInfiniteQuery({ ...bookmarkedPostsQuery(apiDeps), enabled: fromBookmarks && !visitor });
  const feedPosts = (fromBookmarks ? bookmarks.data : feed.data) ?? EMPTY_POSTS;
  const [entryIds] = useState(() => entryReelIds({ ...(seed !== undefined ? { seedId: seed } : {}), feedPosts }));
  /* LA GRAINE EST CONNUE DE TOUTE CAISSE QUI LA PEINT (#7384) — le Flux, un
     hashtag, un profil, les enregistrées, la fiche : la MÊME recherche que la
     fiche (`cachedCardSeed`), datée de sa caisse. La requête naît alors
     réussie, et sa fraîcheur (`PUBLICATION_STALE_TIME`) juge l'âge RÉEL de la
     carte : récente, aucune relecture ; ancienne, une relecture en fond, sous
     le réel déjà peint. Une graine qu'aucune caisse ne porte (lien profond) se
     lit, et le squelette tient le temps de la lire. */
  const seedPost = useQuery({
    ...postQueryOptions({ ...apiDeps, postId: seed ?? '' }),
    ...cachedCardSeed(queryClient, seed ?? ''),
    enabled: seed !== undefined,
    retry: false,
  });
  const reelsFeed = useInfiniteQuery({ ...reelsQuery(apiDeps, seed), enabled: !visitor && !fromBookmarks });
  const reels = fromBookmarks ? bookmarks : reelsFeed;
  const served = useMemo(() => (fromBookmarks ? reels.data?.filter((post) => post.type === 'REEL') : reels.data), [fromBookmarks, reels.data]);

  const known = useMemo(
    () => new Map([...feedPosts, ...(seedPost.data !== undefined ? [seedPost.data] : [])].map((post) => [post.id, post] as const)),
    [feedPosts, seedPost.data],
  );
  /* LE RÉEL REGARDÉ NE CHANGE PAS DE PLACE (#9702) : le fil rouvert depuis sa
     caisse se relit en fond, et la passerelle reclasse sa page à chaque
     lecture. Ce qui est tenu — l'ordre peint et le réel visible — est relu au
     moment de composer, jamais une dépendance : une relecture réordonne la
     suite, pas ce qu'on regarde. */
  const held = useRef<{ readonly ids: readonly string[]; readonly activeId: string }>({ ids: [], activeId: '' });
  const thread = useMemo(
    () =>
      withoutHiddenReels(
        holdReelThread({
          heldIds: held.current.ids,
          activeId: held.current.activeId,
          composed: composeReelThread({ entryIds, known, served: served ?? EMPTY_POSTS }),
          ...(seed !== undefined ? { entryId: seed } : {}),
        }),
        hiddenIds,
      ),
    [entryIds, known, served, seed, hiddenIds],
  );
  /* UN MODÈLE PAR PUBLICATION, GARDÉ tant que la publication, la langue et la
     minute ne changent pas (#9277) : une page de réels de plus ne recompose
     pas les modèles déjà peints — `ReelPage` (mémoïsée) ne se re-rend donc pas.
     `minute` rafraîchit l'heure relative (motif `feed.tsx`). */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const modelCache = useMemo(() => new WeakMap<FeedPost, FeedCardModel>(), [displayLanguages, chosen, minute]);
  const models = useMemo(
    () =>
      thread.map((post) => {
        const cached = modelCache.get(post);
        if (cached !== undefined) return cached;
        const model = resolveFeedCardModel(post, { preferredLanguages: displayLanguages, chosen, now: new Date() });
        modelCache.set(post, model);
        return model;
      }),
    [thread, displayLanguages, chosen, modelCache],
  );
  const count = models.length;

  const scroller = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const active = Math.min(activeIndex, Math.max(0, count - 1));
  const activeId = models[active]?.id ?? '';
  useLayoutEffect(() => {
    held.current = { ids: thread.map((post) => post.id), activeId };
  }, [thread, activeId]);
  /* LA FENÊTRE ÉLARGIE (#9702) : au-delà de N±2, les têtes des réels se
     téléchargent selon la cadence du lecteur, jusqu'à N±10. */
  const primeSources = useMemo(() => models.map(reelPrimeSourceOf), [models]);
  useReelPreload({ urls: primeSources, activeIndex: active });
  usePublicationRoom(useSettled(activeId, REEL_ROOM_SETTLE_MS));
  /* LA FEUILLE DE COMMENTAIRES, PARTAGÉE avec le lecteur de stories (D-89,
     #6484) — la loi d'hôte (focus, fermeture au changement de réel) vit dans
     `use-comments-sheet-host.ts`, extraite de `routes/story.tsx`. */
  const comments = useCommentsSheetHost(activeId);
  const sheetOpen = comments.postId !== null;
  /* Commenter fait céder le chrome — retour, identité, légende, rail —
     par la loi unique du lecteur (#8601, `lib/view/chrome-yields.ts`). */
  const chromeYielded = chromeYields({ sheetOpen });
  /* Et le réel lui-même cède (#8643, même loi que la story) : net et réduit
     au-dessus de la barre quand on écrit. Le FLOU de lecture n'est plus sur le
     pager (#11307) — un filtre sur la `<video>` en lecture se recalculait à
     chaque image : le réel visible se met en pause sous son affiche floutée
     (`ReelVeil`), et seul lui reçoit `sceneYield` (ses voisins mémoïsés ne se
     re-rendent pas). */
  const sceneYield = sceneYieldOf({ sheetOpen, writing: comments.writing !== null });
  const scene = yieldingScene({
    yieldTo: sceneYield,
    scale: comments.writing === null ? 1 : writingSceneScale({ ...comments.writing, anchorTop: 0 }),
    anchorTop: 0,
    reducedMotion: prefersReducedMotion(),
    blurCarrier: 'poster',
  });
  const countRef = useRef(count);
  countRef.current = count;
  const [unlocker] = useState(() => createReelMediaUnlocker({ scope: currentReelUnlockScope() }));

  const close = useCallback(() => {
    if (reelsExitOf(currentHistory()) === 'back') window.history.back();
    else navigate(href('feed'), true);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        /* Une couche ouverte (menu « … », confirmation, feuille) se ferme SEULE (#18333). */
        if (modalLayersOpen()) return;
        close();
        return;
      }
      /* LA JUMELLE DE `routes/story.tsx`, FERMÉE AVANT SON SYMPTÔME (D-91).
         Cet écran écoute lui aussi le clavier sur `window` et appelle
         `preventDefault()` ; il n'a aujourd'hui aucune zone de saisie, donc
         aucun des trois symptômes mesurés chez le lecteur de stories — mais
         c'est EXACTEMENT ce qui était vrai du lecteur avant que D-89 lui
         donne son composeur de commentaire. La cession est fine : les
         flèches ne sont jamais rendues à un bouton, le réel gardant sa
         navigation quel que soit le contrôle qui a le focus. */
      if (shortcutYieldsToTarget({ target: event.target, key: event.key })) return;
      /* LA FEUILLE OUVERTE GARDE LE CLAVIER (revue-correction #6484, D-90).
         Le pager est `inert` sous elle, mais `inert` ne retient que ce que
         l'UTILISATEUR touche : `scrollTo` le défile quand même. Mesuré au
         navigateur, une flèche dans la feuille passait au réel suivant — ce
         qui la FERMAIT (`useCommentsSheetHost`) avec le commentaire en cours.
         La loi est celle que le lecteur de stories applique déjà au doigt. */
      if (screenGestureYields({ target: event.target, layerOpen: sheetOpen })) return;
      const direction = KEY_DIRECTION[event.key];
      const el = scroller.current;
      if (direction === undefined || el === null) return;
      event.preventDefault();
      const from = activeIndexOf({ scrollTop: el.scrollTop, pageHeight: el.clientHeight, count });
      const target = neighborIndex({ index: from, direction, count });
      el.scrollTo({ top: target * el.clientHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      el.querySelector<HTMLElement>(`[data-reel-index="${target}"]`)?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, count, sheetOpen]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = reels;
  useEffect(() => {
    if (shouldLoadMoreReels({ activeIndex: active, count }) && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [active, count, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const seedPending = seed !== undefined && !known.has(seed) && seedPost.fetchStatus === 'fetching';
  const coldOffline = !visitor && count === 0 && served === undefined && reels.fetchStatus === 'paused';
  const seedRefused = isContentRefusal(seedPost.error);
  const failed = visitor ? count === 0 && seedPost.isError && !seedRefused : count === 0 && served === undefined && reels.isError;
  const loading = seedPending || (!visitor && count === 0 && served === undefined && !reels.isError && !coldOffline);
  const invitation = useVisitorInvitation({
    kind: 'reel',
    state: reelVisitorState({ count, hasSeed: seed !== undefined, seedRefused }),
  });
  const ask = invitation.ask;

  /* LE RÉEL REGARDÉ SE DÉCIDE GESTE FINI (`lib/reels/settle.ts`) — doigt levé,
     puis `scrollend` ou un court silence : aucune pause, aucune lecture, aucun
     montage de lecteur pendant les images du balayage. Le doigt qui se lève
     BÉNIT aussi les voisins montés (`lib/reels/media-unlock.ts`) : sous iOS,
     le réel suivant précharge alors vraiment, et joue avec le son. Écouteurs
     PASSIFS : un `touchstart` actif retarderait le départ du défilement. */
  const pagerShown = !loading && !failed && !coldOffline && count > 0;
  useEffect(() => {
    const el = scroller.current;
    if (!pagerShown || el === null) return undefined;
    const settle = createPagerSettle({
      onSettle: () => setActiveIndex(activeIndexOf({ scrollTop: el.scrollTop, pageHeight: el.clientHeight, count: countRef.current })),
    });
    const lifted = (): void => {
      unlocker.unlock(el);
      settle.touchEnded();
    };
    const passive = { passive: true } as const;
    el.addEventListener('scroll', settle.scrolled, passive);
    el.addEventListener('scrollend', settle.scrollEnded, passive);
    el.addEventListener('touchstart', settle.touchStarted, passive);
    el.addEventListener('touchend', lifted, passive);
    el.addEventListener('touchcancel', lifted, passive);
    return () => {
      el.removeEventListener('scroll', settle.scrolled);
      el.removeEventListener('scrollend', settle.scrollEnded);
      el.removeEventListener('touchstart', settle.touchStarted);
      el.removeEventListener('touchend', lifted);
      el.removeEventListener('touchcancel', lifted);
      settle.dispose();
    };
  }, [pagerShown, unlocker]);

  const activeModel = pagerShown ? models[active] : undefined;
  const reelMenu =
    activeModel === undefined ? undefined : (
      <ReelsMoreMenu key={activeModel.id} model={activeModel} menu={menu} onShare={visitor ? ask : onShare} onGesture={visitor ? ask : onGesture} />
    );

  const body = loading ? (
    <ReelsSkeleton language={language} />
  ) : failed || coldOffline ? (
    <ReelsFailure language={language} online={online && !coldOffline} onRetry={() => void (visitor ? seedPost.refetch() : reels.refetch())} />
  ) : count === 0 ? (
    visitor ? null : <ReelsEmpty language={language} />
  ) : (
    <>
      <div
        ref={scroller}
        id="contenu"
        role="feed"
        aria-label={translate(language, 'reels.title')}
        aria-busy={isFetchingNextPage}
        data-reels-pager
        /* LA FEUILLE RÉCLAME LE GESTE (D-90, miroir du rail `inert` de
           `routes/story.tsx`) — un sous-arbre inerte n'intercepte plus le
           doigt ni le clavier : sans elle, un balayage sous la feuille
           ferait avancer le pager derrière le fil qu'on lit. */
        inert={sheetOpen}
        {...scene}
        /* `isolate` (revue-correction #6484) : un contexte d'empilement PROPRE
           au pager. La barre de progression d'un réel est en `z-10` pour
           passer au-dessus de son voile (#6903) ; sans lui, elle passait
           AUSSI au-dessus de la feuille de commentaires (`zIndex: 3`), en
           trait clair sur sa dernière rangée. */
        className="scrollbar-none isolate h-full snap-y snap-mandatory overflow-y-auto overscroll-contain"
      >
        {models.map((model, index) => (
          <ReelPage
            key={model.id}
            model={model}
            index={index}
            count={count}
            mode={pageModeOf(index, active)}
            soundOn={soundOn}
            language={language}
            preferredLanguages={displayLanguages}
            onToggleSound={toggleSound}
            onGesture={visitor ? ask : onGesture}
            onShare={visitor ? ask : onShare}
            onSoundBlocked={soundBlocked}
            viewAttribution={viewAttribution}
            chromeHidden={chromeYielded}
            sceneYield={index === active ? sceneYield : 'full'}
            onImager={imagerReel}
            {...(canWrite ? { onComment: comments.open, onRepost } : { onComment: ask })}
          />
        ))}
      </div>
      <CommentsSheetPortal host={comments} presentation="stage" commentCount={models.find((model) => model.id === comments.postId)?.stats.commentCount} />
    </>
  );

  return (
    <ReelsFrame language={language} onBack={close} announcement={announcement} tone={tone} chromeHidden={chromeYielded} trailing={reelMenu}>
      {body}
      {repostConfirm}
      {invitation.dialog}
    </ReelsFrame>
  );
}

export function ReelsFrame({
  language,
  onBack,
  announcement,
  tone = 'neutral',
  children,
  chromeHidden = false,
  trailing,
}: {
  readonly language: InterfaceLanguage;
  readonly onBack: () => void;
  readonly announcement: string;
  readonly tone?: AnnouncementTone;
  readonly children: React.ReactNode;
  readonly chromeHidden?: boolean;
  readonly trailing?: React.ReactNode;
}) {
  return (
    <div data-reels className="relative h-dvh overflow-hidden bg-media-backdrop text-on-media">
      {/* LA COLONNE DES RÉELS (#7449) — `REEL_COLUMN_STYLE`
          (`lib/view/reading-column.ts`) : un réel est en 9:16, sa largeur utile
          est donc `hauteur × 9/16` et tout le reste n'est que du noir — du noir
          qui éloigne le rail d'actions du regard et du pouce. Elle porte le
          `relative` : le bouton « Retour » et les états plein cadre
          (`StateFrame`, `ReelsSkeleton`) s'ancrent à la COLONNE, pas à la
          fenêtre, sinon les contrôles partiraient au bord opposé.

          Aux deux gabarits que les gates mesurent, elle ne retire rien :
          844 × 9/16 = 474 (> 390) et 568 × 9/16 = 319,5 (≈ 320). */}
      <div data-reels-column className="relative h-full" style={REEL_COLUMN_STYLE}>
        {/* « Retour » EN TÊTE du document (#6498) : sa place à l'écran est
            absolue, mais le clavier et le lecteur d'écran suivent l'ordre du
            document — après le fil, il fallait traverser chaque réel monté. */}
        <ReelsBackButton language={language} onBack={onBack} hidden={chromeHidden} {...(trailing === undefined ? {} : { trailing })} />
        {children}
      </div>
      <LiveAnnouncement text={announcement} tone={tone} marker="feed" />
    </div>
  );
}
