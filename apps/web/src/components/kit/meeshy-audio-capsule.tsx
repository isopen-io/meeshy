import { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { formatAudioRemaining, formatAudioTime } from '@/lib/view/audio-kind-presentation';
import { useMediaFrames } from '@/lib/view/frame-progress';
import { readsRightToLeft } from '@/lib/view/seek-track';

import { meeshyAudioClockOf, type MeeshyAudioClock } from './meeshy-audio-play-ring';

type HostData = Readonly<Record<`data-${string}`, string>>;

export type MeeshyAudioCapsuleProps = {
  readonly media: MeeshyAudioClock | null;
  readonly isPlaying: boolean;
  readonly progress: number;
  readonly restingFraction: number;
  readonly fallbackDuration?: number | undefined;
  readonly height?: 10 | 12 | undefined;
  readonly tint?: string | undefined;
  readonly trackTint?: string | undefined;
  readonly data?: HostData | undefined;
};

const HOST_TINT = 'var(--audio-capsule-tint, var(--accent, var(--color-ios-brand)))';

const clamp01 = (value: number): number => Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), 1);

export const capsuleFillTransform = (fraction: number, rtl: boolean): string => {
  const offset = Math.round((rtl ? 1 - fraction : fraction - 1) * 100_000) / 1_000;
  return `translateX(${offset === 0 ? 0 : offset}%)`;
};

/**
 * LA CAPSULE D'UN SON ENVOYÉ (#21693) — une piste allongée, à rayon plein, qui se remplit
 * de l'accent de la conversation (ou de la teinte que pose l'hôte) avec l'avancement, depuis
 * le début de la ligne (la droite en RTL). Le remplissage GLISSE (`translateX`) au lieu de
 * s'étirer, pour que sa tête reste ronde ; il s'écrit à chaque image sans état ni rendu.
 * L'hôte la pose dans son curseur, qui porte le geste, le clavier et la valeur dite.
 */
export const MeeshyAudioCapsule = memo(function MeeshyAudioCapsule({ media, isPlaying, progress, restingFraction, fallbackDuration, height = 12, tint = HOST_TINT, trackTint, data }: MeeshyAudioCapsuleProps) {
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const rtlRef = useRef<boolean | null>(null);
  const clock = useMemo(() => meeshyAudioClockOf(media, fallbackDuration), [media, fallbackDuration]);
  const fractionOf = (live: number): number => clamp01(isPlaying || live > 0 ? live : progress > 0 ? progress : restingFraction);
  const opacityOf = (live: number): string => (isPlaying || live > 0 ? '1' : '0.4');
  const paint = (live: number): void => {
    const node = fillRef.current;
    if (node === null) return;
    rtlRef.current = rtlRef.current ?? readsRightToLeft(node);
    node.style.transform = capsuleFillTransform(fractionOf(live), rtlRef.current);
    node.style.opacity = opacityOf(live);
  };
  const firstTransform = useRef(capsuleFillTransform(fractionOf(0), false)).current;
  useLayoutEffect(() => paint(0), []);
  useMediaFrames({ media: clock, playing: isPlaying, revision: `${restingFraction}:${progress}`, write: paint });
  return (
    <span
      data-audio-capsule=""
      aria-hidden="true"
      className="relative block w-full overflow-hidden rounded-full"
      style={{ height, backgroundColor: trackTint === undefined ? `color-mix(in srgb, ${tint} 22%, transparent)` : `color-mix(in srgb, ${trackTint} 35%, transparent)` }}
      {...data}
    >
      <span
        ref={fillRef}
        data-audio-capsule-fill=""
        className="absolute inset-0 rounded-full"
        style={{ backgroundColor: tint, transform: firstTransform, opacity: opacityOf(0) }}
      />
    </span>
  );
});

export type AudioRemainingCounterProps = {
  readonly media: MeeshyAudioClock | null;
  readonly isPlaying: boolean;
  readonly restingSeconds: number;
  readonly restingFraction: number;
  readonly data?: HostData | undefined;
  readonly className?: string | undefined;
  readonly size?: 'text-time' | 'text-mini' | undefined;
};

/**
 * LE TEMPS RESTANT D'UN SON ENVOYÉ (#21693) — la durée totale tant que rien n'a été
 * écouté, puis « −m:ss » qui diminue, pendant la lecture comme après une pause. Écrit à
 * chaque image sur son nœud ; décoratif, le curseur dit déjà la position.
 */
export const AudioRemainingCounter = memo(function AudioRemainingCounter({ media, isPlaying, restingSeconds, restingFraction, data, className, size = 'text-time' }: AudioRemainingCounterProps): ReactNode {
  const ref = useRef<HTMLSpanElement | null>(null);
  const shown = useRef('');
  const clock = useMemo(() => meeshyAudioClockOf(media, restingSeconds), [media, restingSeconds]);
  const totalOf = (): number => (clock === null || !Number.isFinite(clock.duration) || clock.duration <= 0 ? restingSeconds : clock.duration);
  const reservedOf = (): string => `${formatAudioRemaining({ total: totalOf(), position: 0 }).length}ch`;
  const text = (): string => {
    const total = totalOf();
    const elapsed = clock === null ? 0 : clock.currentTime;
    const position = elapsed > 0 ? elapsed : clamp01(restingFraction) * total;
    if (!isPlaying && position <= 0) return formatAudioTime(total);
    return formatAudioRemaining({ total, position });
  };
  useMediaFrames({
    media: clock,
    playing: isPlaying,
    revision: `${restingSeconds}:${restingFraction}`,
    write: () => {
      const node = ref.current;
      const next = text();
      if (node === null || shown.current === next) return;
      shown.current = next;
      node.textContent = next;
      node.style.minWidth = reservedOf();
    },
  });
  return (
    <span
      ref={ref}
      data-audio-remaining=""
      aria-hidden="true"
      className={className === undefined ? `shrink-0 ${size} tabular-nums` : `shrink-0 ${size} tabular-nums ${className}`}
      style={{ minWidth: reservedOf(), justifyContent: 'flex-end', textAlign: 'end' }}
      {...data}
    >
      {text()}
    </span>
  );
});
