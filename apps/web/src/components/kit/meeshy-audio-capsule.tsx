import { memo, useMemo, useRef, type ReactNode } from 'react';

import { formatAudioRemaining, formatAudioTime } from '@/lib/view/audio-kind-presentation';
import { useMediaFrames } from '@/lib/view/frame-progress';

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
  readonly data?: HostData | undefined;
};

const ACCENT = 'var(--accent, var(--color-ios-brand))';

const clamp01 = (value: number): number => Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), 1);

/**
 * LA CAPSULE D'UN SON ENVOYÉ (#21693) — une piste allongée, à rayon plein, qui se remplit
 * de l'accent de la conversation avec l'avancement, depuis le début de la ligne (la droite
 * en RTL). Le remplissage s'écrit à chaque image (`scaleX`) sans état ni rendu ; l'hôte la
 * pose dans son curseur, qui porte le geste, le clavier et la valeur dite.
 */
export const MeeshyAudioCapsule = memo(function MeeshyAudioCapsule({ media, isPlaying, progress, restingFraction, fallbackDuration, height = 12, tint = ACCENT, data }: MeeshyAudioCapsuleProps) {
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const clock = useMemo(() => meeshyAudioClockOf(media, fallbackDuration), [media, fallbackDuration]);
  const fractionOf = (live: number): number => clamp01(isPlaying || live > 0 ? live : progress > 0 ? progress : restingFraction);
  useMediaFrames({
    media: clock,
    playing: isPlaying,
    revision: `${restingFraction}:${progress}`,
    write: (live) => {
      const node = fillRef.current;
      if (node !== null) node.style.transform = `scaleX(${fractionOf(live)})`;
    },
  });
  return (
    <span
      data-audio-capsule=""
      aria-hidden="true"
      className="relative block w-full overflow-hidden rounded-full"
      style={{ height, backgroundColor: `color-mix(in srgb, ${tint} 22%, transparent)` }}
      {...data}
    >
      <span
        ref={fillRef}
        data-audio-capsule-fill=""
        className="absolute inset-0 origin-left rounded-full rtl:origin-right"
        style={{ backgroundColor: tint, transform: `scaleX(${fractionOf(0)})` }}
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
};

/**
 * LE TEMPS RESTANT D'UN SON ENVOYÉ (#21693) — la durée totale tant que rien n'a été
 * écouté, puis « −m:ss » qui diminue, pendant la lecture comme après une pause. Écrit à
 * chaque image sur son nœud ; décoratif, le curseur dit déjà la position.
 */
export const AudioRemainingCounter = memo(function AudioRemainingCounter({ media, isPlaying, restingSeconds, restingFraction, data, className }: AudioRemainingCounterProps): ReactNode {
  const ref = useRef<HTMLSpanElement | null>(null);
  const shown = useRef('');
  const clock = useMemo(() => meeshyAudioClockOf(media, restingSeconds), [media, restingSeconds]);
  const text = (): string => {
    const total = clock === null || !Number.isFinite(clock.duration) || clock.duration <= 0 ? restingSeconds : clock.duration;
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
    },
  });
  return (
    <span ref={ref} data-audio-remaining="" aria-hidden="true" className={className === undefined ? 'shrink-0 text-time tabular-nums' : `shrink-0 text-time tabular-nums ${className}`} {...data}>
      {text()}
    </span>
  );
});
