import { useListingScrollTelemetry } from '@/lib/telemetry/listing-scroll';
import { LiveAnnouncement } from '@/components/live-announcement';
import { useListingSessionId } from '@/lib/telemetry/listing-session';
import { listingAt } from '@/lib/telemetry/served-listing';
import { useMemo, useRef } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { FeedPostCard } from '@/components/feed-post-card';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { apiDeps } from '@/lib/api/deps';
import { hashtagInfiniteOptions, normalizeHashtag, type HashtagPage } from '@/lib/api/hashtag-posts';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { leaveToOrigin, returnToOrigin } from '@/lib/view/header-back';
import { useMinute } from '@/lib/view/use-minute';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { READING_COLUMN_STYLE } from '@/lib/view/reading-column';
import { loadMoreRootMargin, paginationStateOf } from '@/lib/lens/pagination';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { useFeedAutoplayRoot } from '@/lib/feed/use-feed-autoplay';
import { useSceneGallery } from '@/lib/feed/use-scene-gallery';
import { SceneFullscreenGallery } from '@/components/scene-fullscreen-gallery';
import { useCommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { CommentsSheetPortal } from '@/components/publication-comments-sheet-lazy';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { href, Link } from '@/routes/route-table';

import { FeedSkeleton } from './feed';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';

/**
 * **LES PUBLICATIONS D'UN HASHTAG** (#7032) — `/hashtag/$tag`, l'adresse que
 * chaque `#mot` d'une publication vise, et la nomenclature du LEGACY
 * (`apps/web/app/hashtag/[tag]`, D-5).
 *
 * Elle arrive AVANT les liens qui la visent : sans elle, un hashtag cliquable
 * mènerait à « adresse inconnue ». C'est aussi pourquoi le hashtag reste du
 * TEXTE en conversation — il n'existe aucune jointure message ↔ hashtag côté
 * serveur, donc cet écran-ci n'aurait rien à servir.
 *
 * **MÊME CARTE QUE LE FIL, MÊME MODÈLE** — `resolveFeedCardModel` et
 * `FeedPostCard`, jamais une seconde peau : le Prisme, l'accent et la
 * géométrie d'une publication ne se recalculent pas par écran (D-14, D-1).
 *
 * **UN HASHTAG INCONNU N'EST PAS UNE PANNE** : le serveur rend une page vide,
 * et cet écran peint un état vide NOMMÉ. Un `role="alert"` y serait faux.
 *
 * **LA VISIBILITÉ EST PLUS ÉTROITE QU'AU FIL, ET C'EST LE SERVEUR QUI LE DIT**
 * (PUBLIC + communauté co-membre, jamais FRIENDS-only) : un lecteur peut voir
 * ici moins de publications que dans son fil. Le doc-comment de
 * `hashtag-posts.ts` porte la raison.
 */

const modelsOf = (pages: readonly HashtagPage[]) => pages.flatMap((page) => page.posts);

const HASHTAG_ROW_HEIGHT_ESTIMATE = 420;

export default function HashtagScreen() {
  const { tag } = useParams<'/hashtag/$tag'>();
  const canonical = normalizeHashtag(tag);
  const online = useOnline();
  const displayLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  const minute = useMinute();
  /* COMMENTER DEPUIS UN HASHTAG (#7113) — cet écran montait la MÊME carte que
     le Flux sans jamais porter `onComment` : son compteur de commentaires y
     retombait en `<span>` inerte, ce que la loi 4 rend correct et ce qui fait
     qu'aucun témoin ne rougissait. Le rappel vient du seul hôte des gestes
     d'une publication, comme les deux autres de la rangée. */
  const comments = useCommentsSheetHost(null);
  const sceneGallery = useSceneGallery();
  const { announcement, tone, onGesture, onShare, onComment, onRepost, repostConfirm, menu } = usePostGesture({ openComments: comments.open });

  const page = useInfiniteQuery(hashtagInfiniteOptions({ ...apiDeps, tag: canonical }));
  const listingSessionId = useListingSessionId();
  const frame = useRef<HTMLElement | null>(null);
  useListingScrollTelemetry({ frame, surface: 'hashtag', listingSessionId, loaded: page.data?.pages.length ?? 0 });
  const { registerScene } = useFeedAutoplayRoot(frame);

  const paginationState = paginationStateOf(page);
  const { observe: observeTail } = useLoadMoreSentinel({
    root: frame,
    rootMargin: loadMoreRootMargin(HASHTAG_ROW_HEIGHT_ESTIMATE),
    enabled: paginationState === 'idle' && (page.data?.pages.length ?? 0) > 0,
    onReach: () => void page.fetchNextPage(),
  });

  const models = useMemo(
    () =>
      modelsOf(page.data?.pages ?? []).map((post) =>
        resolveFeedCardModel(post, { preferredLanguages: displayLanguages, chosen, now: new Date() }),
      ),
    // `minute` réévalue `new Date()` — même motif que `feed.tsx`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.data, displayLanguages, chosen, minute],
  );

  return (
    <div data-hashtag={canonical} className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <HashtagHeader tag={canonical} />
      <LiveAnnouncement text={announcement} tone={tone} marker="feed" />
      <main ref={frame} id="contenu" className="scrollbar-none flex flex-1 flex-col gap-3 overflow-y-auto px-3 pb-safe">
        {page.isPending ? (
          <div aria-busy="true" aria-label={translate(currentInterfaceLanguage(), 'hashtag.loading')}>
            <FeedSkeleton count={2} />
          </div>
        ) : page.isError ? (
          <HashtagError online={online} onRetry={() => void page.refetch()} isPending={page.isFetching} />
        ) : models.length === 0 ? (
          <HashtagEmpty tag={canonical} />
        ) : (
          <ul className="flex flex-col gap-3">
            {models.map((model, index) => (
              <li key={model.id} style={READING_COLUMN_STYLE}>
                <FeedPostCard
                  model={model}
                  listing={listingAt({ position: index, fallbackSource: 'hashtag', listingSessionId })}
                  impressionSource="search"
                  impressionSurface="hashtag"
                  onGesture={onGesture}
                  onShare={onShare}
                  onComment={onComment}
                  onRepost={onRepost}
                  menu={menu}
                  preferredLanguages={displayLanguages}
                  onOpenScene={sceneGallery.onOpenScene}
                  registerScene={registerScene}
                />
              </li>
            ))}
            <LensPaginationFooter
              state={paginationState}
              showsAllLoadedHint={false}
              loadingMoreContent={<FeedSkeleton count={1} />}
              onRetry={() => void page.fetchNextPage()}
              sentinelRef={observeTail}
            />
          </ul>
        )}
      </main>
      <SceneFullscreenGallery request={sceneGallery.open} models={models} preferredLanguages={displayLanguages} onClose={sceneGallery.close} />
      <CommentsSheetPortal host={comments} presentation="list" commentCount={models.find((model) => model.id === comments.postId)?.stats.commentCount} />
      {repostConfirm}
    </div>
  );
}

export function HashtagError({ online, onRetry, isPending = false }: { readonly online: boolean; readonly onRetry: () => void; readonly isPending?: boolean }) {
  const language = currentInterfaceLanguage();
  return (
    <div className="grid flex-1 content-center">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'hashtag.error' : 'common.offline')}
        primary={{ title: translate(language, 'common.retry'), perform: onRetry, isPending }}
      />
    </div>
  );
}

/** Rien sous ce mot-clé : le bloc du kit, comme l'erreur et le hors-ligne (#21866) ; « Retour » en sort, un vide n'est pas un cul-de-sac. */
const leaveHashtag = (): void => leaveToOrigin(href('feed'));

export function HashtagEmpty({ tag }: { readonly tag: string }) {
  const language = currentInterfaceLanguage();
  return (
    <div className="grid flex-1 content-center">
      <MeeshyStateBlock
        kind="empty"
        title={translate(language, 'hashtag.empty.title', { tag })}
        glyph={<GlyphSvg glyph={FEED_GLYPHS.hash} size={28} />}
        secondary={{ title: translate(language, 'common.back'), perform: leaveHashtag }}
      />
    </div>
  );
}

export function HashtagHeader({ tag }: { readonly tag: string }) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
      <Link
        to="feed"
        replace
        onClick={returnToOrigin}
        aria-label={translate(currentInterfaceLanguage(), 'reels.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="truncate text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
        #{tag}
      </h1>
    </header>
  );
}
