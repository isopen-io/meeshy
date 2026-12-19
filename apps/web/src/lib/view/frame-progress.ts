import { useEffect, useRef, type RefObject } from 'react';

/**
 * LA PROGRESSION D'UN MÉDIA ÉCRITE À CHAQUE IMAGE (#9702) — la jumelle, pour
 * un `<video>`/`<audio>` nu, de ce que `SceneScrubBar` fait déjà pour la
 * scène : la valeur se lit sur l'horloge du média à chaque image et s'écrit
 * DIRECTEMENT sur une couche composée (`transform: scaleX`), sans état ni
 * rendu. `timeupdate` (≈ 4 Hz) donnait une barre qui sautait.
 */
type MediaClock = { readonly currentTime: number; readonly duration: number };

export function mediaFraction(media: MediaClock): number {
  const { currentTime, duration } = media;
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(1, Math.max(0, currentTime / duration));
}

export function startFrameProgress(params: {
  readonly media: MediaClock;
  readonly write: (fraction: number) => void;
  readonly schedule: (callback: (time: number) => void) => number;
  readonly cancel: (handle: number) => void;
}): () => void {
  const { media, write, schedule, cancel } = params;
  let last = Number.NaN;
  let handle = 0;
  const frame = (): void => {
    const fraction = mediaFraction(media);
    if (fraction !== last) write(fraction);
    last = fraction;
    handle = schedule(frame);
  };
  frame();
  return () => cancel(handle);
}

/**
 * Pendant la lecture, une image = une écriture ; à l'arrêt, une seule
 * écriture (une pause ou un `seek` à l'arrêt se voient aussitôt). La barre
 * porte `will-change: transform` le temps de la lecture seulement : une
 * couche promue en permanence coûterait sa mémoire GPU à chaque page montée.
 */
export function useFrameProgress(params: {
  readonly media: HTMLMediaElement | null;
  readonly playing: boolean;
  readonly bar: RefObject<HTMLElement | null>;
}): void {
  const { media, playing, bar } = params;
  useEffect(() => {
    const el = bar.current;
    if (media === null || el === null) return undefined;
    const write = (fraction: number): void => {
      el.style.transform = `scaleX(${fraction})`;
    };
    if (!playing || typeof requestAnimationFrame !== 'function') {
      write(mediaFraction(media));
      el.style.willChange = '';
      return undefined;
    }
    el.style.willChange = 'transform';
    const stop = startFrameProgress({ media, write, schedule: requestAnimationFrame, cancel: cancelAnimationFrame });
    return () => {
      stop();
      el.style.willChange = '';
    };
  }, [media, playing, bar]);
}

export type FrameDrive = 'still' | 'frames' | 'events';

export const frameDrive = (params: { readonly playing: boolean; readonly reducedMotion: boolean; readonly hasFrames: boolean }): FrameDrive => {
  if (!params.playing) return 'still';
  return params.reducedMotion || !params.hasFrames ? 'events' : 'frames';
};

const listensTo = (media: MediaClock): media is MediaClock & EventTarget => typeof (media as Partial<EventTarget>).addEventListener === 'function';

export function driveMediaFrames(params: {
  readonly media: MediaClock;
  readonly drive: FrameDrive;
  readonly write: (fraction: number) => void;
  readonly schedule: (callback: (time: number) => void) => number;
  readonly cancel: (handle: number) => void;
}): () => void {
  const { media, drive, write, schedule, cancel } = params;
  if (drive === 'frames') return startFrameProgress({ media, write, schedule, cancel });
  write(mediaFraction(media));
  if (drive === 'still' || !listensTo(media)) return () => undefined;
  const onTime = (): void => write(mediaFraction(media));
  media.addEventListener('timeupdate', onTime);
  return () => media.removeEventListener('timeupdate', onTime);
}

const reducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useMediaFrames(params: {
  readonly media: MediaClock | null;
  readonly playing: boolean;
  readonly write: (fraction: number) => void;
  readonly revision?: string | number;
}): void {
  const { media, playing, revision } = params;
  const latest = useRef(params.write);
  latest.current = params.write;
  useEffect(() => {
    if (media === null) {
      latest.current(0);
      return undefined;
    }
    const hasFrames = typeof requestAnimationFrame === 'function';
    return driveMediaFrames({
      media,
      drive: frameDrive({ playing, reducedMotion: reducedMotion(), hasFrames }),
      write: (fraction) => latest.current(fraction),
      schedule: hasFrames ? requestAnimationFrame : () => 0,
      cancel: hasFrames ? cancelAnimationFrame : () => undefined,
    });
  }, [media, playing, revision]);
}
