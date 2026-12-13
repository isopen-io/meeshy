import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

import { mediaCropStyle, readMediaCrop } from '@meeshy/shared/utils/media-crop';

import { Glyph } from '@/components/glyph';
import { BUTTON } from '@/components/ui-chrome';
import { objectMediaIdentity, objectMediaSrc, type SceneCarrier } from '@/lib/canvas/carrier';
import type { CanvasObject } from '@/lib/canvas/document';
import { mediaFilterCss } from '@/lib/canvas/media-filter';
import { placedMediaDesignSize } from '@/lib/canvas/media-size';
import { stickerRenditions } from '@/lib/canvas/sticker-rendition';
import { translate } from '@/lib/i18n-catalog';
import { storyCarrier } from '@/lib/stories/carrier';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import type { InterfaceLanguage } from '@/lib/interface-language';
import {
  clampObjectZoomPan,
  pinchedObjectZoom,
  toggledObjectZoom,
  wheeledObjectZoom,
  type ZoomPan,
} from '@/lib/stories/object-zoom';
import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import { SceneStickerArt } from './scene-sticker-art';

/**
 * **LA LOUPE DU LECTEUR** (#23000) — l'objet posé ouvert en grand, la story en
 * pause derrière : le sticker s'anime à la taille de l'écran, l'image se zoome
 * au doigt (pincer, déplacer, double toucher) ou à la molette, la vidéo joue.
 *
 * `<dialog>` ouvert par `showModal()`, comme `ReelOfferDialog` : piège de
 * focus, Échap et inertie de l'arrière-plan NATIFS. Échap, ✕, un toucher sur le
 * voile et le retour matériel passent par le MÊME chemin, `onClose`, qui rend
 * la lecture. Elle entre en rebond et sort par le fantôme de `useDialogExit`,
 * comme toute modale faite main (#18362). Le média garde son recadrage et son
 * filtre : la loupe montre ce que l'auteur a posé, plus grand, jamais ce qu'il
 * a coupé.
 */
export default function ReaderLoupe({
  object,
  story,
  language,
  muted,
  onClose,
}: {
  readonly object: CanvasObject;
  /** La story qui PORTE les médias de la scène — celle de la source pour un repartage. */
  readonly story: Pick<StoryPlaybackStory, 'id' | 'media'>;
  readonly language: InterfaceLanguage;
  readonly muted: boolean;
  readonly onClose: () => void;
}) {
  const carrier = storyCarrier(story);
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useBackDismiss(onClose);
  useDialogExit(ref, { kind: 'centered' });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    closeRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      data-story-object-zoom={object.kind}
      data-dialog-fade=""
      aria-label={translate(language, 'story.viewer.objectZoom.label')}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-0 size-full max-h-none max-w-none border-0 bg-transparent p-0 backdrop:bg-scrim-strong"
      style={DIALOG_MOTION_STYLE}
    >
      {/* Le cadre laisse passer le toucher : un toucher hors de l'objet atteint le
          dialogue lui-même, c'est-à-dire le voile, qui ferme. */}
      <div className="pointer-events-none relative grid size-full place-items-center [&>*]:pointer-events-auto">
        {object.kind === 'sticker' ? <ZoomedSticker object={object} carrier={carrier} /> : <ZoomedMedia object={object} carrier={carrier} muted={muted} />}
        <button
          ref={closeRef}
          type="button"
          data-story-object-zoom-close
          aria-label={translate(language, 'common.close')}
          onClick={onClose}
          className={`${BUTTON.onMedia} absolute end-3`}
          style={{ top: 'calc(var(--safe-top, 0px) + 12px)' }}
        >
          <Glyph name="x" size={20} />
        </button>
      </div>
    </dialog>
  );
}

function ZoomedSticker({ object, carrier }: { readonly object: CanvasObject; readonly carrier: SceneCarrier }) {
  const renditions = stickerRenditions(object.payload, objectMediaSrc(object, carrier));
  return (
    <span data-story-object-zoom-art className="block">
      <SceneStickerArt renditions={renditions} size="min(72vw, 72dvh)" uid={`zoom-${object.id}`} />
    </span>
  );
}

function ZoomedMedia({ object, carrier, muted }: { readonly object: CanvasObject; readonly carrier: SceneCarrier; readonly muted: boolean }) {
  const src = objectMediaSrc(object, carrier);
  if (src === undefined) return null;
  const { payload } = object;
  const identity = objectMediaIdentity(object);
  const carried = identity === null ? undefined : carrier.media.find((m) => m.id === identity);
  const declaredAspect = typeof payload.aspectRatio === 'number' && payload.aspectRatio > 0 ? payload.aspectRatio : undefined;
  const sourceAspect = carried?.width !== undefined && carried?.height !== undefined && carried.height > 0 ? carried.width / carried.height : 1;
  const crop = readMediaCrop(payload);
  const shown = placedMediaDesignSize({ aspectRatio: declaredAspect ?? sourceAspect, crop });
  const filter = mediaFilterCss(payload);
  const mediaStyle: CSSProperties = {
    ...(crop !== null ? { ...mediaCropStyle(crop), position: 'absolute', objectFit: 'fill' } : {}),
    ...(filter !== undefined ? { filter } : {}),
  };
  const isVideo = typeof payload.mediaType === 'string' && payload.mediaType.startsWith('video');
  const frame: CSSProperties = {
    aspectRatio: `${shown.width} / ${shown.height}`,
    width: `min(94vw, calc(84dvh * ${shown.width / shown.height}))`,
  };

  if (isVideo) {
    return (
      <span className="relative block overflow-hidden rounded-card" style={frame}>
        <video
          data-story-object-zoom-video
          src={src}
          autoPlay
          playsInline
          loop
          controls
          muted={muted}
          {...(carried?.poster !== undefined ? { poster: carried.poster } : {})}
          className="size-full object-cover"
          style={mediaStyle}
        />
      </span>
    );
  }
  return <ZoomableImage src={src} alt={carried?.caption ?? ''} frame={frame} mediaStyle={mediaStyle} />;
}

type Pointer = { readonly x: number; readonly y: number };
type Pinch = { readonly startScale: number; readonly startDistance: number };

/** Au-delà, le doigt a déplacé l'image : ce n'est plus un toucher. */
const TAP_SLOP_PX = 10;
/** La fenêtre du double toucher, celle du lecteur (`DOUBLE_TAP_WINDOW_MS`). */
const DOUBLE_TAP_MS = 300;

const distanceOf = (points: readonly Pointer[]): number => {
  const [a, b] = points;
  return a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y);
};

function ZoomableImage({
  src,
  alt,
  frame,
  mediaStyle,
}: {
  readonly src: string;
  readonly alt: string;
  readonly frame: CSSProperties;
  readonly mediaStyle: CSSProperties;
}) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<ZoomPan>({ x: 0, y: 0 });
  const boxRef = useRef<HTMLSpanElement>(null);
  const pointers = useRef(new Map<number, Pointer>());
  const pinch = useRef<Pinch | null>(null);
  const tapFrom = useRef<Pointer | null>(null);
  const lastTap = useRef(-Infinity);

  const box = () => {
    const rect = boxRef.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  };
  const apply = (nextScale: number, nextPan: ZoomPan) => {
    setScale(nextScale);
    setPan(clampObjectZoomPan(nextPan, nextScale, box()));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    tapFrom.current = pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null;
    if (pointers.current.size === 2) pinch.current = { startScale: scale, startDistance: distanceOf([...pointers.current.values()]) };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (before === undefined) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = pinch.current;
    if (current !== null && pointers.current.size >= 2) {
      apply(pinchedObjectZoom({ ...current, distance: distanceOf([...pointers.current.values()]) }), pan);
      return;
    }
    if (scale > 1) apply(scale, { x: pan.x + event.clientX - before.x, y: pan.y + event.clientY - before.y });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLSpanElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size > 0) return;
    const from = tapFrom.current;
    tapFrom.current = null;
    if (from === null || Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_SLOP_PX) return;
    const now = performance.now();
    if (now - lastTap.current > DOUBLE_TAP_MS) {
      lastTap.current = now;
      return;
    }
    lastTap.current = -Infinity;
    apply(toggledObjectZoom(scale), { x: 0, y: 0 });
  };

  return (
    <span
      ref={boxRef}
      data-story-object-zoom-image
      data-zoom-scale={scale.toFixed(2)}
      className="relative block touch-none overflow-hidden rounded-card"
      style={frame}
      onWheel={(event) => apply(wheeledObjectZoom(scale, event.deltaY), pan)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <span className="absolute inset-0 block" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}>
        <img src={src} alt={alt} draggable={false} className="size-full object-cover" style={mediaStyle} />
      </span>
    </span>
  );
}
