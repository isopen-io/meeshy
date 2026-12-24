import { useCallback, useMemo, useRef } from 'react';
import { LiveAnnouncement } from '@/components/live-announcement';
import { createPortal } from 'react-dom';

import { usePost } from '@/lib/api/query';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { useFeedAutoplayRoot } from '@/lib/feed/use-feed-autoplay';
import { useSceneGallery } from '@/lib/feed/use-scene-gallery';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useScrollDepthTelemetry } from '@/lib/telemetry/scroll-depth';
import { COMMENTS_ANCHOR, revealComments } from '@/lib/view/comments-anchor';
import { viewProvenanceOf } from '@/lib/view/content-open';
import { detailImpressionSourceOf, dwellContentTypeOf, useReadingSession } from '@/lib/view/reading-telemetry';
import { useMinute } from '@/lib/view/use-minute';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { usePublicationRoom } from '@/lib/view/use-publication-room';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { FeedSkeleton } from '@/routes/feed';
import { PostDetailError, postDetailBodyOf } from '@/routes/post';

import { CommentThread } from './comment-thread';
import { FeedPostCard } from './feed-post-card';
import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';
import { SceneFullscreenGallery } from './scene-fullscreen-gallery';
import { Sheet } from './sheet';
import { isContentRefusal } from './visitor-invitation';

/**
 * **LA FEUILLE DE DÉTAIL D'UNE PUBLICATION** (#21167, planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 1 et 7.2) —
 * toucher la carte d'un contenu dans une conversation ouvre la publication
 * AU-DESSUS d'elle, comme iOS (sheet) et Android (bottom sheet) : la
 * conversation reste derrière, et l'adresse `/post/<id>` directe garde sa page.
 *
 * Ce qu'elle montre est ce que montre la page (`routes/post.tsx`), par les
 * mêmes pièces : la carte du fil entière (`FeedPostCard`, `isDetail`) avec ses
 * gestes (`usePostGesture`), la vidéo qu'elle lit, la scène en plein écran, et
 * le fil de commentaires (`CommentThread`). Le Prisme, l'accent et la
 * géométrie ne se recalculent pas ici (`resolveFeedCardModel`).
 *
 * **SA VUE** se compte une fois, à l'ouverture, avec la provenance qu'aurait
 * portée l'adresse de la carte (`search`, `detailSheetSearchOf`) : la page
 * n'est pas montée, elle ne la recompte pas.
 *
 * **ELLE VIT HORS DE LA BULLE** (portail sur `<body>`) : les gestes de la bulle
 * (appui long, double toucher) écoutent le DOM, et un toucher dans la feuille
 * ne doit pas les atteindre. `Sheet` tient le reste : `<dialog>` modal, Échap,
 * le retour du navigateur et celui d'Android, le focus rendu à la carte.
 *
 * Refusée (supprimée, expirée, hors audience — D-6), elle dit la ligne de la
 * carte, « Ce contenu n'est plus disponible », sans fil ; une panne garde
 * « Réessayer ».
 */
export type PublicationDetailSheetProps = {
  readonly postId: string;
  /** La requête que la navigation aurait portée (`detailSheetSearchOf`). */
  readonly search: URLSearchParams;
  /** L'élément à qui rendre le focus : la carte touchée. */
  readonly returnFocus: HTMLElement | null;
  readonly onClose: () => void;
};

export function PublicationDetailSheet({ postId, search, returnFocus, onClose }: PublicationDetailSheetProps) {
  const language = currentInterfaceLanguage();
  return createPortal(
    <Sheet
      title={translate(language, 'post.detail.title')}
      bodyAs="div"
      restoreFocusTo={returnFocus}
      dialogData={{ 'data-publication-detail': postId }}
      onClose={onClose}
    >
      <PublicationDetailBody postId={postId} search={search} onClose={onClose} />
    </Sheet>,
    document.body,
  );
}

function PublicationDetailBody({ postId, search, onClose }: Omit<PublicationDetailSheetProps, 'returnFocus'>) {
  const language = currentInterfaceLanguage();
  const post = usePost(postId);
  usePublicationRoom(postId);
  const online = useOnline();
  const displayLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  const minute = useMinute();
  const { announcement, tone, onGesture, onShare, onRepost, repostConfirm, menu } = usePostGesture({ onDeleted: onClose });
  const frame = useRef<HTMLDivElement | null>(null);
  const { registerScene } = useFeedAutoplayRoot(frame);
  const sceneGallery = useSceneGallery();
  const commentsAnchor = useRef<HTMLDivElement | null>(null);
  const onComment = useCallback(() => revealComments(commentsAnchor.current), []);

  const model = useMemo(
    () => (post.data === undefined ? undefined : resolveFeedCardModel(post.data, { preferredLanguages: displayLanguages, chosen, now: new Date(minute * 60_000) })),
    [post.data, displayLanguages, chosen, minute],
  );
  const body = postDetailBodyOf({ served: model !== undefined, visitor: false, refused: isContentRefusal(post.error), failed: post.isError });

  const attribution = useMemo(() => viewProvenanceOf(search, '', []), [search]);
  useScrollDepthTelemetry({ frame, target: model === undefined ? null : { kind: 'post', id: model.id }, contentKind: 'thread', surface: 'detail' });
  useReadingSession({
    postId: model?.id,
    active: model !== undefined,
    contentType: dwellContentTypeOf(post.data?.type),
    surface: 'detail',
    impressionSource: detailImpressionSourceOf(search),
    openView: true,
    attribution: () => attribution,
  });

  return (
    <>
      <LiveAnnouncement text={announcement} tone={tone} marker="feed" />
      <div ref={frame} className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3">
        {model !== undefined ? (
          <>
            <FeedPostCard
              model={model}
              isDetail
              onGesture={onGesture}
              onShare={onShare}
              onComment={onComment}
              onRepost={onRepost}
              menu={menu}
              preferredLanguages={displayLanguages}
              onOpenScene={sceneGallery.onOpenScene}
              registerScene={registerScene}
            />
            <div id={COMMENTS_ANCHOR} ref={commentsAnchor} className="flex flex-col pt-2">
              <h3 className="text-body font-semibold px-1 pb-1" style={{ color: 'var(--color-ios-ink)' }}>
                {translate(language, 'comments.title')}
              </h3>
              <CommentThread postId={postId} />
            </div>
          </>
        ) : body === 'refused' || body === 'visitor-refused' ? (
          <p
            data-publication-detail-unavailable=""
            className="m-0 grid flex-1 content-center justify-items-center gap-3 px-6 text-center text-body"
            style={{ color: 'var(--color-ios-ink-2)' }}
          >
            <GlyphSvg glyph={GLYPHS.linkSimple} size={28} />
            <span>{translate(language, 'content.card.unavailable')}</span>
          </p>
        ) : body === 'error' ? (
          <PostDetailError online={online} onRetry={() => void post.refetch()} isPending={post.isFetching} />
        ) : (
          <div aria-busy="true" aria-label={translate(language, 'post.detail.loading')}>
            <FeedSkeleton count={1} />
          </div>
        )}
      </div>
      {model !== undefined ? (
        <SceneFullscreenGallery request={sceneGallery.open} models={[model]} preferredLanguages={displayLanguages} onClose={sceneGallery.close} />
      ) : null}
      {repostConfirm}
    </>
  );
}
