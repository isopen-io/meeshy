import '@/styles/profile-send-content.css';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

import type { FeedPost } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { contentCardModelOf, type ContentCardMedia, type ContentCardModel, type ContentCardPage } from '@/lib/feed/content-card';
import { useIsActiveScene, type FeedAutoplayStoreApi } from '@/lib/feed/use-feed-autoplay';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import {
  SEND_CONTENT_COLUMNS,
  SEND_CONTENT_GAP_PX,
  inlineVideoOf,
  sendContentCardRatio,
  sendContentRowHeight,
  sendContentWindow,
  type SendContentKind,
  type SendContentWindow,
} from '@/lib/profile/send-content';

import { FeedCarouselChrome } from './feed-carousel-chrome';
import { FeedSceneSurface } from './feed-scene-surface';
import { Glyph } from './glyph';
import { useSnapPager } from './use-snap-pager';

/**
 * **LA GRILLE DE « LUI ENVOYER UN CONTENU »** (#20245, référence `ProfileSendContentGrid.swift`) — trois
 * cartes larges par ligne, défilement vertical. Chaque carte peint ce que la carte d'un contenu élit
 * (`contentCardModelOf`, #20234) : l'image, la scène arrêtée, le son, ou le texte seul. Une vidéo seule
 * se joue sur place, MUETTE, et une seule à la fois : celle que l'élection du fil désigne (la plus
 * centrée, `useFeedAutoplayRoot`). Un diaporama se fait glisser ; chacune de ses pages choisit.
 *
 * Le lecteur vit dans la carte : quand la feuille se ferme, la carte se démonte et la vidéo s'arrête avec
 * elle — aucun moteur partagé à libérer.
 *
 * **Virtualisée par rangées** : la hauteur d'une rangée se calcule de la
 * largeur mesurée et du rapport du genre, donc seules les rangées dans le
 * cadre (plus la réserve) se montent ; le reste n'est qu'une cale de hauteur.
 * Sans mise en page mesurable (happy-dom), tout est monté — le navigateur
 * mesure dès la première pose.
 */

const SELECTED_RING = 'var(--color-ios-brand)';
const CARD_FILL = 'var(--color-ios-fill)';
const ON_MEDIA = 'color-mix(in srgb, var(--color-media-backdrop) 55%, transparent)';

const cardStyle = (ratio: number): CSSProperties => ({
  aspectRatio: String(ratio),
  backgroundColor: CARD_FILL,
});

function SelectedCheck({ selected }: { readonly selected: boolean }) {
  const shown = useLayerPresence(selected ? true : null);
  if (shown.value === null) return null;
  return (
    <span
      aria-hidden="true"
      data-send-content-check=""
      className="pointer-events-none absolute top-1.5 end-1.5 z-10 grid size-[22px] place-items-center rounded-full text-ios-on-brand"
      {...layerMotion(shown.leaving, { backgroundColor: SELECTED_RING })}
    >
      <Glyph name="check" size={12} />
    </span>
  );
}

const cardLabelOf = (model: ContentCardModel, fallback: string): string => {
  const text = model.text?.full ?? '';
  return text === '' ? fallback : text.length > 80 ? `${text.slice(0, 80)}…` : text;
};

function MediaFace({ media }: { readonly media: ContentCardMedia }) {
  return (
    <span
      className="absolute inset-0 block"
      style={media.placeholder === undefined ? undefined : { backgroundImage: `url("${media.placeholder}")`, backgroundSize: 'cover' }}
    >
      {media.src === undefined ? null : (
        <img src={media.src} alt="" loading="lazy" decoding="async" draggable={false} crossOrigin={mediaImageCrossOrigin(media.src)} className="absolute inset-0 size-full object-cover" />
      )}
      {media.kind === 'video' ? (
        <span data-send-content-play="" className="absolute inset-0 grid place-items-center">
          <span className="grid size-8 place-items-center rounded-full text-on-media" style={{ backgroundColor: ON_MEDIA }}>
            <Glyph name="fillPlay" size={14} />
          </span>
        </span>
      ) : null}
    </span>
  );
}

/** La vidéo seule : son image de garde, et la vidéo muette quand l'élection la désigne. */
function InlineVideo({ id, src, media, store }: { readonly id: string; readonly src: string; readonly media: ContentCardMedia; readonly store: FeedAutoplayStoreApi }) {
  const active = useIsActiveScene(id, store);
  const video = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const element = video.current;
    if (element === null) return undefined;
    if (active) void element.play?.()?.catch?.(() => undefined);
    return () => element.pause?.();
  }, [active]);
  return (
    <>
      <MediaFace media={media} />
      {active ? (
        <video
          ref={video}
          data-send-content-video=""
          src={src}
          muted
          playsInline
          loop
          autoPlay
          preload="metadata"
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </>
  );
}

function TextFace({ model, kindLabel, soundLabel }: { readonly model: ContentCardModel; readonly kindLabel: string; readonly soundLabel: string }) {
  const sound = model.visual.kind === 'sound';
  return (
    <span className="absolute inset-0 flex flex-col justify-center gap-1 p-2 text-start">
      {sound ? (
        <span className="text-caption font-semibold" data-send-content-sound="">
          <span aria-hidden="true">🎵 </span>
          {soundLabel}
        </span>
      ) : null}
      <span className="line-clamp-5 text-caption" style={{ color: 'var(--color-ios-ink, inherit)' }}>
        {model.text?.full ?? (sound ? '' : kindLabel)}
      </span>
    </span>
  );
}

function Slideshow({
  pages,
  model,
  readerLanguages,
  language,
  select,
}: {
  readonly pages: readonly ContentCardPage[];
  readonly model: ContentCardModel;
  readonly readerLanguages: readonly string[];
  readonly language: InterfaceLanguage;
  readonly select: (face: ReactNode) => ReactNode;
}) {
  const { trackRef, current, scrollTo, trackHandlers } = useSnapPager(pages.length);
  return (
    <div data-send-content-slideshow="" className="absolute inset-0">
      <div
        ref={trackRef}
        role="group"
        aria-roledescription={translate(language, 'content.card.slideshow')}
        aria-label={translate(language, 'content.card.slideshow.page', { index: String(current + 1), count: String(pages.length) })}
        {...trackHandlers}
        className="scrollbar-none flex size-full overflow-x-auto overscroll-x-contain"
        style={{ scrollSnapType: 'x mandatory' }}
      >
        {pages.map((page, index) => (
          <div
            key={page.kind === 'scene' ? `scene-${page.index}` : page.media.id}
            className="relative size-full shrink-0"
            style={{ scrollSnapAlign: 'start' }}
            {...(index === current ? { 'aria-current': 'true' } : { inert: true })}
          >
            {select(
              page.kind === 'media' ? (
                <MediaFace media={page.media} />
              ) : model.scene === undefined ? null : (
                <SceneFace model={model} index={page.index} readerLanguages={readerLanguages} />
              ),
            )}
          </div>
        ))}
      </div>
      <FeedCarouselChrome
        page={current}
        count={pages.length}
        labels={{ previous: translate(language, 'feed.post.media.previous'), next: translate(language, 'feed.post.media.next') }}
        onPrevious={() => scrollTo(current - 1)}
        onNext={() => scrollTo(current + 1)}
      />
    </div>
  );
}

function SceneFace({ model, index, readerLanguages }: { readonly model: ContentCardModel; readonly index: number; readonly readerLanguages: readonly string[] }) {
  if (model.scene === undefined) return null;
  return (
    <span className="absolute inset-0 block">
      <FeedSceneSurface
        document={model.scene.document}
        sceneIndex={index}
        carrier={model.scene.carrier}
        preferredLanguages={readerLanguages}
        active={false}
        frame="page"
        showCaption={false}
        authorName={model.author.name}
      />
    </span>
  );
}

type CardProps = {
  readonly post: FeedPost;
  readonly kind: SendContentKind;
  readonly selected: boolean;
  readonly language: InterfaceLanguage;
  readonly readerLanguages: readonly string[];
  readonly now: Date;
  readonly store: FeedAutoplayStoreApi;
  readonly registerScene: (id: string, node: Element | null) => void;
  readonly onSelect: (id: string) => void;
  /** La place dans la grille complète, annoncée au lecteur d'écran (virtualisation comprise). */
  readonly index?: number;
  readonly total?: number;
};

const SendContentCard = memo(function SendContentCard({ post, kind, selected, language, readerLanguages, now, store, registerScene, onSelect, index, total }: CardProps) {
  const model = contentCardModelOf(post, { preferredLanguages: readerLanguages, now, linkType: null, language });
  const video = inlineVideoOf(post, model.visual);
  const register = useCallback((node: Element | null) => registerScene(post.id, node), [registerScene, post.id]);
  const kindLabel = translateCircles(language, `sendContent.kind.${kind}`);
  const label = `${translateCircles(language, 'sendContent.card')} : ${cardLabelOf(model, kindLabel)}`;
  const select = (face: ReactNode): ReactNode => (
    <button
      type="button"
      data-send-content-pick={post.id}
      aria-pressed={selected}
      aria-label={label}
      {...(index === undefined || total === undefined ? {} : { 'aria-posinset': index + 1, 'aria-setsize': total })}
      onClick={() => onSelect(post.id)}
      className="btn-press absolute inset-0 block size-full overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2"
      style={{ outlineColor: SELECTED_RING }}
    >
      {face}
    </button>
  );
  const visual = model.visual;
  return (
    <li
      ref={video === null ? undefined : register}
      data-send-content-card={post.id}
      data-send-content-visual={visual.kind}
      data-selected={selected ? '' : undefined}
      className="send-content-card relative overflow-hidden rounded-card"
      style={cardStyle(sendContentCardRatio(kind))}
    >
      {visual.kind === 'slideshow' ? (
        <Slideshow pages={visual.pages} model={model} readerLanguages={readerLanguages} language={language} select={select} />
      ) : (
        select(
          video !== null && visual.kind === 'media' ? (
            <InlineVideo id={post.id} src={attachmentSrc(video.fileUrl)} media={visual.media} store={store} />
          ) : visual.kind === 'media' ? (
            <MediaFace media={visual.media} />
          ) : visual.kind === 'scene' ? (
            <SceneFace model={model} index={visual.index} readerLanguages={readerLanguages} />
          ) : (
            <TextFace model={model} kindLabel={kindLabel} soundLabel={translateCircles(language, 'sendContent.sound')} />
          ),
        )
      )}
      <SelectedCheck selected={selected} />
    </li>
  );
});

/** Les rangées de réserve montées au-delà du cadre, de chaque côté. */
const OVERSCAN_ROWS = 2;

export function ProfileSendContentGrid({
  posts,
  kind,
  selectedId,
  language,
  readerLanguages,
  now,
  store,
  registerScene,
  onSelect,
  scrollContainer,
}: Omit<CardProps, 'post' | 'selected' | 'index' | 'total'> & {
  readonly posts: readonly FeedPost[];
  readonly selectedId: string | null;
  /** Le défileur qui porte la grille (le corps de la feuille) : la fenêtre se lit sur lui. */
  readonly scrollContainer: RefObject<HTMLElement | null>;
}) {
  const rows = useMemo(
    () => Array.from({ length: Math.ceil(posts.length / SEND_CONTENT_COLUMNS) }, (_, row) => posts.slice(row * SEND_CONTENT_COLUMNS, (row + 1) * SEND_CONTENT_COLUMNS)),
    [posts],
  );
  const frame = useRef<HTMLDivElement | null>(null);
  /* La place du cadre dans le contenu défilant : constante, lue une fois à la
     mesure — jamais relue au défilement, où happy-dom ne bouge pas les
     rectangles et où la formule re-donnerait `scrollTop` lui-même. */
  const frameOffset = useRef(0);
  const [width, setWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [range, setRange] = useState<SendContentWindow>({ first: 0, last: Number.MAX_SAFE_INTEGER });
  const rowHeight = sendContentRowHeight(width, kind);
  const measurable = width > 0 && viewportHeight > 0 && rowHeight > 0;

  /* La largeur du cadre et la hauteur du défileur : une seule mesure, relue
     quand l'un des deux change — jamais par trame. */
  useEffect(() => {
    const scroller = scrollContainer.current;
    const node = frame.current;
    if (scroller === null || node === null) return undefined;
    const measure = (): void => {
      setWidth(node.clientWidth);
      setViewportHeight(scroller.clientHeight);
      frameOffset.current = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scrollContainer]);

  const updateRange = useCallback(() => {
    const scroller = scrollContainer.current;
    const node = frame.current;
    if (!measurable || scroller === null || node === null) return;
    /* Le défilement se lit depuis le HAUT DU CADRE, pas depuis le défileur :
       la grille suit les onglets dans le même corps. */
    const next = sendContentWindow({ rowCount: rows.length, scrollTop: scroller.scrollTop - frameOffset.current, viewportHeight, rowHeight, overscan: OVERSCAN_ROWS });
    setRange((previous) => (previous.first === next.first && previous.last === next.last ? previous : next));
  }, [measurable, scrollContainer, rows.length, viewportHeight, rowHeight]);

  useEffect(() => {
    updateRange();
  }, [updateRange]);

  useEffect(() => {
    const scroller = scrollContainer.current;
    if (scroller === null) return undefined;
    scroller.addEventListener('scroll', updateRange, { passive: true });
    return () => scroller.removeEventListener('scroll', updateRange);
  }, [scrollContainer, updateRange]);

  const renderRow = (rowPosts: readonly FeedPost[], rowIndex: number): ReactNode => (
    <ul
      key={rowIndex}
      data-send-content-row={rowIndex}
      className="grid gap-2"
      style={
        measurable
          ? { gridTemplateColumns: `repeat(${SEND_CONTENT_COLUMNS}, minmax(0, 1fr))`, position: 'absolute', top: rowIndex * (rowHeight + SEND_CONTENT_GAP_PX), left: 0, right: 0 }
          : { gridTemplateColumns: `repeat(${SEND_CONTENT_COLUMNS}, minmax(0, 1fr))` }
      }
    >
      {rowPosts.map((post, column) => (
        <SendContentCard
          key={post.id}
          post={post}
          kind={kind}
          selected={post.id === selectedId}
          language={language}
          readerLanguages={readerLanguages}
          now={now}
          store={store}
          registerScene={registerScene}
          onSelect={onSelect}
          index={rowIndex * SEND_CONTENT_COLUMNS + column}
          total={posts.length}
        />
      ))}
    </ul>
  );

  if (!measurable) {
    return (
      <div ref={frame} data-send-content-grid={kind} data-send-content-count={posts.length} className="grid content-start gap-2">
        {rows.map((rowPosts, rowIndex) => renderRow(rowPosts, rowIndex))}
      </div>
    );
  }
  return (
    <div
      ref={frame}
      data-send-content-grid={kind}
      data-send-content-count={posts.length}
      style={{ position: 'relative', height: rows.length * rowHeight + Math.max(0, rows.length - 1) * SEND_CONTENT_GAP_PX }}
    >
      {rows.slice(range.first, range.last + 1).map((rowPosts, offset) => renderRow(rowPosts, range.first + offset))}
    </div>
  );
}
