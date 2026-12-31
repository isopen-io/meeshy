import { useListingSessionId } from '@/lib/telemetry/listing-session';
import { listingAt } from '@/lib/telemetry/served-listing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { FeedPostCard } from '@/components/feed-post-card';
import { authorPostsInfiniteOptions, flattenAuthorPosts } from '@/lib/api/author-posts';
import { apiDeps } from '@/lib/api/deps';
import type { PublicProfileStats } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { filterPosts, showsEmptyState, toggledFilter, type ProfilePostsFilter, type ProfilePostsFilterTap } from '@/lib/profile/posts-filter';
import { advancePosts, POSTS_BATCH } from '@/lib/profile/posts-window';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useMinute } from '@/lib/view/use-minute';
import type { usePostGesture } from '@/lib/view/use-post-gesture';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { ProfileStatsBand } from '@/routes/user-profile-sections';
import { ProfilePostsEmpty, ProfilePostsError, ProfilePostsMore } from '@/routes/user-profile-states';

export type ProfilePostGestures = Pick<ReturnType<typeof usePostGesture>, 'onGesture' | 'onShare' | 'onComment' | 'onRepost' | 'menu'>;

/**
 * **LES PUBLICATIONS D'UN AUTEUR** (#7083, #6330) — le panneau « Publications »
 * des deux profils, le sien et celui d'autrui. Extrait de `user-profile.tsx`
 * quand `/me` a reçu le même onglet : deux listings auraient été deux lois du
 * filtre, du « charger plus » et de son focus.
 *
 * **PAR SIX** (#20539, `posts-window.ts`) : six cartes d'abord, puis la suite à mesure que la colonne DÉFILE — la page
 * suivante part avant le bas. « Charger plus » reste sous la liste, pour le clavier, la voix, et une page échouée.
 *
 * La liste ne part que pour un `User.id` connu (`authorId` non vide) : jamais
 * sur un identifiant fabriqué depuis l'adresse (`PostFeedService.ts:869`).
 */
export function ProfilePostsPanel({
  language,
  authorId,
  stats,
  online,
  gestures,
  announce,
  own = false,
}: {
  readonly language: InterfaceLanguage;
  readonly authorId: string | null;
  readonly stats: PublicProfileStats | null;
  readonly online: boolean;
  readonly gestures: ProfilePostGestures;
  readonly announce: (text: string) => void;
  readonly own?: boolean;
}) {
  const minute = useMinute();
  const displayLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  const [filter, setFilter] = useState<ProfilePostsFilter>('all');
  const listingSessionId = useListingSessionId();

  const posts = useInfiniteQuery(
    { ...authorPostsInfiniteOptions({ ...apiDeps, authorId: authorId ?? '' }), enabled: authorId !== null && authorId !== '' },
    appQueryClient,
  );

  const [shown, setShown] = useState(POSTS_BATCH);
  const matched = useMemo(() => filterPosts(flattenAuthorPosts(posts.data), filter), [posts.data, filter]);
  const models = useMemo(
    () =>
      matched.slice(0, shown).map((post) =>
        resolveFeedCardModel(post, { preferredLanguages: displayLanguages, chosen, now: new Date() }),
      ),
    // `minute` réévalue `new Date()` — même motif que `feed.tsx` et `hashtag.tsx`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matched, shown, displayLanguages, chosen, minute],
  );

  const onFilter = useCallback((tap: ProfilePostsFilterTap) => {
    setFilter((current) => toggledFilter(current, tap));
    setShown(POSTS_BATCH);
  }, []);

  /**
   * **« CHARGER PLUS » REND LE FOCUS À LA PREMIÈRE CARTE NEUVE ET L'ANNONCE**
   * (revue #7083, défaut majeur 6). Le compte se prend sur le DOM, pas sur
   * `models` : ce qui a « bougé » pour le lecteur est ce qui est RENDU, et le
   * filtre client peut ne laisser passer aucune ligne de la page neuve. À
   * défaut de carte neuve, le focus retombe sur le bloc — jamais sur
   * `document.body`.
   */
  const postsRef = useRef<HTMLDivElement | null>(null);
  const pendingMore = useRef<number | null>(null);

  const cardsNow = useCallback(
    (): readonly HTMLElement[] => [...(postsRef.current?.querySelectorAll<HTMLElement>('[data-feed-card-id]') ?? [])],
    [],
  );

  const { fetchNextPage: fetchMorePosts } = posts;
  const held = matched.length;
  const isHiding = held > shown;
  const { hasNextPage, isFetchingNextPage } = posts;
  const advance = useCallback(() => {
    const next = advancePosts({ shown, held, hasNextPage, canFetch: online && !isFetchingNextPage });
    if (next.fetches) void fetchMorePosts();
    setShown(next.shown);
  }, [shown, held, hasNextPage, online, isFetchingNextPage, fetchMorePosts]);
  const onMore = useCallback(() => {
    pendingMore.current = cardsNow().length;
    advance();
  }, [advance, cardsNow]);

  /* LE DÉFILEMENT, PAS L'OUVERTURE : la suite ne s'arme qu'au premier défilement de la colonne. */
  const scroller = useRef<Element | null>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const column = postsRef.current?.closest('#contenu') ?? null;
    scroller.current = column;
    const arm = (): void => setScrolled(true);
    column?.addEventListener('scroll', arm, { once: true, passive: true });
    return () => column?.removeEventListener('scroll', arm);
  }, []);
  const { observe } = useLoadMoreSentinel({
    root: scroller,
    rootMargin: '0px 0px 100% 0px',
    enabled: scrolled && (isHiding || (hasNextPage && online && !isFetchingNextPage && !posts.isFetchNextPageError)),
    onReach: advance,
  });

  useEffect(() => {
    const before = pendingMore.current;
    if (before === null || posts.isFetchingNextPage) return;
    pendingMore.current = null;
    const cards = cardsNow();
    const added = cards.length - before;
    announce(
      added > 0
        ? translate(language, 'userProfile.posts.loaded', { count: String(added) })
        : translate(language, 'userProfile.posts.loadedNone'),
    );
    const landing = cards[before] ?? postsRef.current;
    if (landing === null || landing === undefined) return;
    landing.tabIndex = -1;
    landing.focus();
    /* `models` referme l'effet sur le rendu qui a POSÉ les cartes neuves. */
  }, [announce, cardsNow, language, models, posts.isFetchingNextPage]);

  return (
    /* `minmax(0, 1fr)` : la largeur d'une carte de réel naît de sa hauteur ; en piste `auto` elle élargissait la colonne (320×568, #18879). */
    <div data-profile-posts ref={postsRef} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <ProfileStatsBand language={language} stats={stats} filter={filter} onFilter={onFilter} />
      {/* UNE SUITE EN ÉCHEC NE COÛTE RIEN DE CE QUI EST LU (#20539) : l'erreur ne prend la place que d'une liste vide. */}
      {posts.isError && posts.data === undefined ? (
        <ProfilePostsError language={language} retrying={posts.isFetching} onRetry={() => void posts.refetch()} />
      ) : posts.isPending ? (
        <span
          aria-busy="true"
          aria-label={translate(language, 'userProfile.posts.loading')}
          className="block rounded-card"
          style={{ height: 140, backgroundColor: 'var(--color-ios-card)' }}
        />
      ) : /* UNE ABSENCE NE S'AFFIRME QUE QUAND PLUS RIEN N'EST À LIRE (revue
            #7083) — miroir de `ProfileUserPostsList.swift:497-510`. */
      showsEmptyState({ visible: held, filter, hasNextPage: posts.hasNextPage }) ? (
        <ProfilePostsEmpty language={language} filter={filter} own={own} onClear={() => setFilter('all')} />
      ) : models.length === 0 ? null : (
        models.map((model, index) => (
          <FeedPostCard
            key={model.id}
            model={model}
            listing={listingAt({ position: index, fallbackSource: 'profile', listingSessionId })}
            impressionSource="profile"
            impressionSurface="profile"
            onGesture={gestures.onGesture}
            onShare={gestures.onShare}
            onComment={gestures.onComment}
            onRepost={gestures.onRepost}
            menu={gestures.menu}
            preferredLanguages={displayLanguages}
          />
        ))
      )}
      {/* LA SUITE SE CHARGE SOUS UN FILTRE AUSSI (revue #7083) — iOS ne
          s'arrête pas non plus (`ProfileUserPostsList.swift:246-252`). */}
      {isHiding || hasNextPage ? (
        <>
          <span key={models.length} ref={observe} data-profile-posts-reach="" aria-hidden="true" className="block h-px" />
          <ProfilePostsMore language={language} loading={!isHiding && isFetchingNextPage} online={online || isHiding} onMore={onMore} />
        </>
      ) : null}
    </div>
  );
}
