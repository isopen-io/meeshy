import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode, type RefObject } from 'react';

import { FeedPostCard } from '@/components/feed-post-card';
import { Glyph } from '@/components/glyph';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { LiveAnnouncement } from '@/components/live-announcement';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { communityPostsInfiniteOptions, flattenCommunityPosts } from '@/lib/api/community-posts';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useListingSessionId } from '@/lib/telemetry/listing-session';
import { listingAt } from '@/lib/telemetry/served-listing';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useMinute } from '@/lib/view/use-minute';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { Link } from '@/routes/route-table';

/**
 * **LES PUBLICATIONS D'UNE COMMUNAUTÉ** (#6379) — l'onglet « Publications » du
 * détail, miroir de `postsSection` (`CommunityDetailScreen.swift`), servi par
 * le port `community-posts.ts`. Chargé à la demande : ouvrir le détail ne tire
 * ni le fil ni ses cartes tant que l'onglet n'est pas choisi.
 *
 * **Cache d'abord.** La caisse est au registre des cartes ; revenir sur
 * l'onglet repeint ce qu'elle tient et se revalide en fond. Le squelette n'est
 * dessiné que sur un cache vide.
 *
 * **La même carte que le Flux** (`FeedPostCard`), les mêmes gestes
 * (`usePostGesture` : cœur, signet, partage, commentaire, republication, menu)
 * et le même Prisme : chaque carte descend les langues du lecteur
 * (`resolveFeedCardModel`).
 *
 * **Le panneau d'onglet** (`role="tabpanel"`) est posé par l'hôte
 * (`community.tsx`) : importer `community-tabs.tsx` d'ici faisait du chunk du
 * détail un chunk partagé, au prix du premier affichage.
 *
 * **États dessinés** : chargement, vide (« Aucune publication pour
 * l'instant »), échec avec « Réessayer », hors ligne sur un cache vide, et la
 * suite chargée à l'approche du bas, comme les conversations.
 */
export default function CommunityPostsPanel({
  language,
  communityId,
  online,
  scroller,
  canPublish = false,
}: {
  readonly language: InterfaceLanguage;
  readonly communityId: string;
  readonly online: boolean;
  readonly scroller: RefObject<HTMLElement | null>;
  /** Le lecteur peut publier ici (#21454, `canPublishIn`) : « Créer une publication » s'offre. */
  readonly canPublish?: boolean;
}) {
  const minute = useMinute();
  const listingSessionId = useListingSessionId();
  const { languages: readerLanguages } = useReaderLanguages();
  const { announcement, onGesture, onShare, onComment, onRepost, repostConfirm, menu } = usePostGesture();

  const posts = useInfiniteQuery({ ...communityPostsInfiniteOptions({ ...apiDeps, communityId }) }, appQueryClient);

  const models = useMemo(
    () => flattenCommunityPosts(posts.data).map((post) => resolveFeedCardModel(post, { preferredLanguages: readerLanguages, now: new Date() })),
    // `minute` réévalue `new Date()` — même motif que `feed.tsx` et `user-profile-posts.tsx`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [posts.data, readerLanguages, minute],
  );

  const sentinel = useLoadMoreSentinel({
    root: scroller,
    rootMargin: '0px 0px 480px 0px',
    enabled: online && posts.hasNextPage && !posts.isFetchingNextPage && !posts.isFetchNextPageError,
    onReach: () => void posts.fetchNextPage(),
  });

  const body =
    posts.data === undefined ? (
      /* HORS LIGNE SUR UN CACHE VIDE, LA REQUÊTE EST EN PAUSE (`networkMode`
         par défaut), jamais en échec : sans ce cas, le squelette tournerait
         sans fin — même défaut que `user-profile-states.tsx` documente. */
      posts.isError || !online || posts.fetchStatus === 'paused' ? (
        <CommunityPostsFailure language={language} online={online} onRetry={() => void posts.refetch()} />
      ) : (
        <CommunityPostsLoading language={language} />
      )
    ) : models.length === 0 && !posts.hasNextPage ? (
      <CommunityPostsEmpty language={language}>{canPublish ? <CommunityPostsCreate language={language} communityId={communityId} /> : null}</CommunityPostsEmpty>
    ) : (
      <>
        {canPublish ? <CommunityPostsCreate language={language} communityId={communityId} /> : null}
        {models.map((model, index) => (
          <FeedPostCard
            key={model.id}
            model={model}
            listing={listingAt({ position: index, fallbackSource: 'other', listingSessionId })}
            impressionSource="feed"
            impressionSurface="community"
            onGesture={onGesture}
            onShare={onShare}
            onComment={onComment}
            onRepost={onRepost}
            menu={menu}
            preferredLanguages={readerLanguages}
          />
        ))}
        {posts.hasNextPage ? <span ref={sentinel.observe} aria-hidden="true" style={{ display: 'block', height: 1 }} /> : null}
        {posts.isFetchingNextPage ? (
          <p role="status" className="text-center text-caption" style={{ color: SECTION_INK_2 }}>
            {translateMembership(language, 'community.posts.loadingMore')}
          </p>
        ) : null}
        {posts.isFetchNextPageError ? (
          <CommunityPostsFailure language={language} online={online} onRetry={() => void posts.fetchNextPage()} />
        ) : null}
      </>
    );

  return (
    <div data-community-posts className="grid gap-3">
      {body}
      <LiveAnnouncement text={announcement} tone="neutral" marker="communityPosts" />
      {repostConfirm}
    </div>
  );
}

export function CommunityPostsLoading({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <span aria-busy="true" aria-label={translateMembership(language, 'community.posts.loading')} data-community-posts-loading className="block" style={{ height: 160 }}>
      <MeeshySkeleton shape={{ kind: 'card', aspect: 2, radius: 16 }} className="h-full" />
    </span>
  );
}

export function CommunityPostsEmpty({ language, children }: { readonly language: InterfaceLanguage; readonly children?: ReactNode }) {
  return (
    <div data-community-posts-empty className="grid justify-items-center gap-2 rounded-card px-6 py-8 text-center" style={SECTION_CARD_STYLE}>
      <span aria-hidden="true" style={{ color: SECTION_INK_2 }}>
        <Glyph name="image" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {translateMembership(language, 'community.posts.empty.title')}
      </p>
      {children}
    </div>
  );
}

/**
 * « Créer une publication » (#21454, miroir de l'action de l'état vide iOS
 * `community.posts.empty.action`) — ouvre le studio au format post DANS la
 * communauté (`/posts/new?community=<id>`), qui y publie et y revient.
 */
export function CommunityPostsCreate({ language, communityId }: { readonly language: InterfaceLanguage; readonly communityId: string }) {
  return (
    <Link
      to="postCompose"
      search={{ community: communityId }}
      data-community-posts-create
      className={`${PRESS_FEEDBACK} flex items-center justify-center gap-2 justify-self-stretch rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ minHeight: 44, backgroundColor: 'var(--ios-indigo-600)', color: 'var(--color-ios-on-brand)', outlineColor: 'var(--color-ios-brand)' }}
    >
      <span aria-hidden="true">
        <Glyph name="plus" size={16} />
      </span>
      {translateMembership(language, 'community.posts.create')}
    </Link>
  );
}

export function CommunityPostsFailure({ language, online, onRetry }: { readonly language: InterfaceLanguage; readonly online: boolean; readonly onRetry: () => void }) {
  return (
    <div role="alert" data-community-posts-error className="grid justify-items-center gap-3 rounded-card px-6 py-8 text-center" style={SECTION_CARD_STYLE}>
      <span aria-hidden="true" style={{ color: online ? 'var(--color-error)' : 'var(--color-warning)' }}>
        <Glyph name="warningCircle" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {translateMembership(language, online ? 'community.posts.error.title' : 'community.posts.error.offline')}
      </p>
      <button
        type="button"
        data-community-posts-retry
        onClick={onRetry}
        className={`${PRESS_FEEDBACK} grid place-items-center rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ minHeight: 44, backgroundColor: 'var(--ios-indigo-600)', color: 'var(--color-ios-on-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        {translateMembership(language, 'community.posts.retry')}
      </button>
    </div>
  );
}
