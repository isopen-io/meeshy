import { memo, useEffect, useRef } from 'react';

import { TALKIE_WAVE_FRAME_MS, talkieWaveBarCount, talkieWaveMirroredBarHeights, talkieWaveSmoothed, type TalkieLevelReading } from '@/lib/talkie/talkie-header-law';

type HostData = Readonly<Record<`data-${string}`, string>>;

export type MeeshySpectrumBar = { readonly width: number; readonly gap: number };

export const MEESHY_SPECTRUM_BAR: MeeshySpectrumBar = { width: 3.5, gap: 3 };

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const REDUCED_PERIOD_MS = 100;
const SETTLED = 0.01;
const MAX_STEP_MS = 250;

const prefersReducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;

export function canvasInk(canvas: HTMLCanvasElement): string {
  if (typeof getComputedStyle !== 'function') return 'currentColor';
  const color = getComputedStyle(canvas).color;
  return color === '' ? 'currentColor' : color;
}

export function drawMeeshySpectrumBars(
  context: CanvasRenderingContext2D,
  { heights, bar, originX, height, strength, ink }: {
    readonly heights: readonly number[];
    readonly bar: MeeshySpectrumBar;
    readonly originX: number;
    readonly height: number;
    readonly strength: boolean;
    readonly ink: string;
  },
): void {
  context.fillStyle = ink;
  heights.forEach((barHeight, index) => {
    const x = originX + index * (bar.width + bar.gap);
    const fill = strength && height > bar.width ? (barHeight - bar.width) / (height - bar.width) : 1;
    context.globalAlpha = strength ? 0.6 + 0.4 * fill : 1;
    const y = (height - barHeight) / 2;
    if (typeof context.roundRect !== 'function') return context.fillRect(x, y, bar.width, barHeight);
    context.beginPath();
    context.roundRect(x, y, bar.width, barHeight, bar.width / 2);
    context.fill();
    return undefined;
  });
  context.globalAlpha = 1;
}

export function fitCanvas(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): { readonly width: number; readonly height: number } {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { width, height };
}

export function startSpectrumLoop(params: {
  readonly reading: TalkieLevelReading;
  readonly playing: boolean;
  readonly rest: number;
  readonly reduced: boolean;
  readonly state: { smoothed: number; heard?: boolean };
  readonly draw: (smoothed: number, timeS: number) => void;
  readonly schedule: (callback: (time: number) => void) => number;
  readonly cancel: (handle: number) => void;
}): () => void {
  const { reading, playing, rest, reduced, state, draw, schedule, cancel } = params;
  state.heard = state.heard === true || playing;
  const pose = state.heard ? Math.min(rest, state.smoothed) : rest;
  let handle = 0;
  let last: number | null = null;
  const frame = (nowMs: number | null): void => {
    const dtMs = last === null || nowMs === null ? TALKIE_WAVE_FRAME_MS : Math.min(Math.max(nowMs - last, 0), MAX_STEP_MS);
    last = nowMs;
    const next = talkieWaveSmoothed(state.smoothed, playing ? reading.level() : pose, dtMs);
    const settled = !playing && Math.abs(next - pose) <= SETTLED;
    state.smoothed = settled ? pose : next;
    draw(state.smoothed, playing && !reduced && nowMs !== null ? nowMs / 1_000 : 0);
    if (!settled) handle = schedule(frame);
  };
  frame(null);
  return () => cancel(handle);
}

const frameScheduler = (reduced: boolean) =>
  reduced || typeof requestAnimationFrame !== 'function'
    ? { schedule: (callback: (time: number) => void): number => Number(setTimeout(() => callback(performance.now()), REDUCED_PERIOD_MS)), cancel: (handle: number): void => clearTimeout(handle) }
    : { schedule: (callback: (time: number) => void): number => requestAnimationFrame(callback), cancel: (handle: number): void => cancelAnimationFrame(handle) };

export type MeeshyTalkieSpectrumProps = {
  readonly reading: TalkieLevelReading;
  readonly playing: boolean;
  readonly restLevel: number;
  readonly bar?: MeeshySpectrumBar | undefined;
  readonly className?: string | undefined;
  readonly data?: HostData | undefined;
};

/**
 * LE SPECTRE DU TALKIE (#21693) — des barres miroir qui suivent le niveau du son joué à
 * l'instant, peintes sur un canevas à chaque image sans rien re-rendre. À la pause, elles
 * retombent au niveau de pose puis la boucle s'arrête ; avec le mouvement réduit, elles
 * suivent le niveau à 10 Hz sans houle. L'encre est la couleur CSS de l'hôte, relue quand
 * le schéma peint change.
 */
export const MeeshyTalkieSpectrum = memo(function MeeshyTalkieSpectrum({ reading, playing, restLevel, bar = MEESHY_SPECTRUM_BAR, className, data }: MeeshyTalkieSpectrumProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const state = useRef<{ smoothed: number; heard?: boolean }>({ smoothed: restLevel });
  const rest = playing ? null : restLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d') ?? null;
    if (canvas === null || context === null) return undefined;
    const reduced = prefersReducedMotion();
    const ink = { value: canvasInk(canvas) };
    const draw = (smoothed: number, timeS: number): void => {
      const { width, height } = fitCanvas(canvas, context);
      const count = talkieWaveBarCount({ width, barWidth: bar.width, gap: bar.gap });
      const span = count * bar.width + Math.max(count - 1, 0) * bar.gap;
      const heights = talkieWaveMirroredBarHeights({ level: smoothed, barCount: count, timeS, minHeight: bar.width, maxHeight: height });
      drawMeeshySpectrumBars(context, { heights, bar, originX: Math.max((width - span) / 2, 0), height, strength: true, ink: ink.value });
    };
    const repaint = (): void => {
      ink.value = canvasInk(canvas);
      draw(state.current.smoothed, 0);
    };
    const scheme = typeof MutationObserver === 'function' ? new MutationObserver(repaint) : null;
    scheme?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const observer = typeof ResizeObserver === 'function' && !playing ? new ResizeObserver(repaint) : null;
    observer?.observe(canvas);
    const stop = startSpectrumLoop({ reading, playing, rest: rest ?? 0, reduced, state: state.current, draw, ...frameScheduler(reduced) });
    return () => {
      stop();
      observer?.disconnect();
      scheme?.disconnect();
    };
  }, [reading, playing, rest, bar]);

  return <canvas ref={canvasRef} aria-hidden="true" data-spectrum={playing ? 'live' : 'rest'} className={className === undefined ? 'block size-full' : `block size-full ${className}`} {...data} />;
});
