import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';

import type { StickerVideoWindow as Window } from '@meeshy/shared/utils/sticker-composition';
import { STICKER_VIDEO_WINDOW } from '@meeshy/shared/utils/sticker-composition';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { usePrefersReducedMotion } from '@/lib/lottie/use-reduced-motion';
import { draggedWindow, keyedWindow, resizedWindow, type StickerWindowHandle } from '@/lib/stickers/sticker-video-window-gesture';

/**
 * **LA FENÊTRE DE 2 À 3 S POSÉE SUR LA VIDÉO D'UNE RÉPONSE** (#22984) — la
 * partie qui entrera dans le sticker construit. Au-dessus, l'aperçu rejoue la
 * partie choisie en boucle ; en dessous, la pellicule de la vidéo porte la
 * fenêtre, qu'on glisse pour choisir où elle commence et qu'on étire par sa
 * poignée, entre 2 et 3 s. Le clavier fait la même chose (flèches, Maj, Début,
 * Fin) sur deux curseurs nommés.
 *
 * Sous « réduire les animations », l'aperçu ne joue pas : il tient l'image de
 * départ de la partie.
 */

type Drag = { readonly handle: StickerWindowHandle; readonly origin: Window; readonly x: number; readonly width: number; readonly pointerId: number };

const percent = (seconds: number, duration: number): string => `${duration > 0 ? (seconds / duration) * 100 : 0}%`;

export function StickerVideoWindow({
  src,
  mediaDuration,
  value,
  onChange,
  frames = [],
}: {
  readonly src: string;
  readonly mediaDuration: number;
  readonly value: Window;
  readonly onChange: (window: Window) => void;
  readonly frames?: readonly string[];
}) {
  const language = currentInterfaceLanguage();
  const reduceMotion = usePrefersReducedMotion();
  const strip = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const drag = useRef<Drag | null>(null);
  const seconds = new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const length = value.end - value.start;

  useEffect(() => {
    const video = preview.current;
    if (video === null) return;
    video.currentTime = value.start;
    if (reduceMotion) video.pause();
    else void video.play()?.catch(() => undefined);
  }, [value.start, value.end, reduceMotion]);

  const loopWithin = () => {
    const video = preview.current;
    if (video === null || reduceMotion) return;
    if (video.currentTime >= value.end || video.currentTime < value.start - 0.05) video.currentTime = value.start;
  };

  const begin = (handle: StickerWindowHandle) => (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const width = strip.current?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { handle, origin: value, x: event.clientX, width, pointerId: event.pointerId };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    const gesture = { origin: current.origin, dxFraction: (event.clientX - current.x) / current.width, mediaDuration };
    onChange(current.handle === 'start' ? draggedWindow(gesture) : resizedWindow(gesture));
  };

  const end = () => {
    drag.current = null;
  };

  const keyed = (handle: StickerWindowHandle) => (event: KeyboardEvent<HTMLDivElement>) => {
    const next = keyedWindow({ window: value, key: event.key, shift: event.shiftKey, handle, mediaDuration });
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(next);
  };

  return (
    <section data-sticker-window aria-label={translate(language, 'sticker.window.label')} className="flex flex-col gap-3">
      <video
        ref={preview}
        data-window-preview
        src={src}
        muted
        playsInline
        preload="auto"
        aria-label={translate(language, 'sticker.window.preview')}
        onTimeUpdate={loopWithin}
        onEnded={loopWithin}
        className="mx-auto aspect-square w-40 rounded-ios-lg object-cover"
        style={{ backgroundColor: 'var(--color-ios-card)' }}
      />
      <div
        ref={strip}
        data-window-strip
        className="relative h-12 touch-none select-none overflow-hidden rounded-ios-md"
        style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink) 8%, transparent)' }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div aria-hidden="true" className="flex h-full">
          {frames.map((frame, index) => (
            <img key={index} src={frame} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} />
          ))}
        </div>
        <div
          data-window
          role="slider"
          tabIndex={0}
          aria-label={translate(language, 'sticker.window.start')}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, mediaDuration - length)}
          aria-valuenow={value.start}
          aria-valuetext={translate(language, 'sticker.window.range', { start: seconds.format(value.start), end: seconds.format(value.end) })}
          onPointerDown={begin('start')}
          onKeyDown={keyed('start')}
          className="absolute inset-y-0 cursor-grab rounded-ios-md focus-visible:outline-2 active:cursor-grabbing"
          style={{
            insetInlineStart: percent(value.start, mediaDuration),
            width: percent(length, mediaDuration),
            border: '3px solid var(--accent, var(--color-ios-brand))',
            boxShadow: '0 0 0 9999px color-mix(in srgb, var(--color-media-backdrop) 45%, transparent)',
          }}
        >
          <div
            data-window-handle
            role="slider"
            tabIndex={0}
            aria-label={translate(language, 'sticker.window.length')}
            aria-valuemin={Math.min(mediaDuration, STICKER_VIDEO_WINDOW.minSeconds)}
            aria-valuemax={Math.min(mediaDuration, STICKER_VIDEO_WINDOW.maxSeconds)}
            aria-valuenow={Math.round(length * 1000) / 1000}
            aria-valuetext={translate(language, 'sticker.window.seconds', { value: seconds.format(length) })}
            onPointerDown={begin('length')}
            onKeyDown={keyed('length')}
            className="absolute inset-y-0 w-11 cursor-ew-resize focus-visible:outline-2"
            style={{ insetInlineEnd: -22 }}
          >
            <span aria-hidden="true" className="absolute inset-y-2 start-1/2 w-1 -translate-x-1/2 rounded-full" style={{ backgroundColor: 'var(--accent, var(--color-ios-brand))' }} />
          </div>
        </div>
      </div>
      <p aria-hidden="true" className="text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, 'sticker.window.range', { start: seconds.format(value.start), end: seconds.format(value.end) })}
      </p>
    </section>
  );
}
