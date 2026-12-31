import '@/styles/kit-audio-play-ring.css';
import '@/styles/kit-motion.css';
import { memo, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';

import { formatAudioTime } from '@/lib/view/audio-kind-presentation';
import { useMediaFrames } from '@/lib/view/frame-progress';
import { impact } from '@/lib/view/haptics';

import {
  MEESHY_AUDIO_PLAY_RING,
  meeshyAudioPlayRingDashOffset,
  meeshyAudioPlayRingRecipe,
  meeshyAudioPlayRingStyle,
  percentIsInteractive,
  type MeeshyAudioPlayRingPhase,
  type MeeshyAudioPlayRingSize,
  type MeeshyAudioPlayRingSurface,
} from './meeshy-audio-play-ring-recipe';
import { MeeshyGlassButton } from './meeshy-glass-button';
import { meeshyProgressRingPercentText } from './meeshy-progress-ring-recipe';

export * from './meeshy-audio-play-ring-recipe';

export type MeeshyAudioClock = { readonly currentTime: number; readonly duration: number };
type HostData = Readonly<Record<`data-${string}`, string>>;

export type MeeshyAudioPlayRingProps = {
  readonly media: MeeshyAudioClock | null;
  readonly isPlaying: boolean;
  readonly progress: number;
  readonly toggleLabel: string;
  readonly progressLabel: string;
  readonly onToggle?: (() => void) | undefined;
  readonly onExpand?: (() => void) | undefined;
  readonly expandLabel?: string | undefined;
  readonly inFullscreen?: boolean | undefined;
  readonly restingFraction?: number | undefined;
  readonly fallbackDuration?: number | undefined;
  readonly size?: MeeshyAudioPlayRingSize | undefined;
  readonly surface?: MeeshyAudioPlayRingSurface | undefined;
  readonly tint?: string | undefined;
  readonly phase?: MeeshyAudioPlayRingPhase | undefined;
  readonly toggleData?: HostData | undefined;
  readonly percentData?: HostData | undefined;
  readonly data?: HostData | undefined;
  readonly className?: string | undefined;
};

const PLAY = 'M8 5.5v13a1 1 0 0 0 1.5.9l10-6.5a1 1 0 0 0 0-1.8l-10-6.5A1 1 0 0 0 8 5.5Z';
const PAUSE = 'M8 5h2.5v14H8zM13.5 5H16v14h-2.5z';
const RETRY = 'M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z';
const GLYPH_PATH = { play: PLAY, pause: PAUSE, retry: RETRY } as const;

const pageLocale = (): string | undefined => (typeof document === 'undefined' || document.documentElement.lang === '' ? undefined : document.documentElement.lang);

const known = (value: number): boolean => Number.isFinite(value) && value > 0;

export const meeshyAudioClockOf = (media: MeeshyAudioClock | null, fallbackDuration: number | undefined): MeeshyAudioClock | null => {
  if (media === null) return null;
  if (fallbackDuration === undefined || !known(fallbackDuration)) return media;
  const clock = {
    get currentTime(): number {
      return media.currentTime;
    },
    get duration(): number {
      return known(media.duration) ? media.duration : fallbackDuration;
    },
  };
  const target = media as Partial<EventTarget>;
  if (typeof target.addEventListener !== 'function') return clock;
  return Object.assign(clock, {
    addEventListener: (type: string, listener: EventListener) => (media as unknown as EventTarget).addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener) => (media as unknown as EventTarget).removeEventListener(type, listener),
  });
};

function Glyph({ isPlaying, failed, morphs }: { readonly isPlaying: boolean; readonly failed: boolean; readonly morphs: boolean }) {
  const name = failed ? 'retry' : isPlaying ? 'pause' : 'play';
  return (
    <span key={name} className="kit-play-ring__glyph" data-kit-play-ring-glyph={name} data-morphs={morphs || failed ? '' : undefined} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d={GLYPH_PATH[name]} />
      </svg>
    </span>
  );
}

function useMorphs(isPlaying: boolean): boolean {
  const first = useRef(isPlaying);
  const morphs = useRef(false);
  if (first.current !== isPlaying) morphs.current = true;
  return morphs.current;
}

/**
 * LE BOUTON LECTURE ET SON ANNEAU (#21529) — un arc qui part de 12 h et s'y referme, dans
 * le sens horaire, autour du bouton lecture/pause ; le pourcentage au-dessus, à 12 h, qui
 * ouvre le plein écran quand l'hôte en a un. L'arc et le pourcentage s'écrivent à chaque
 * image sur leurs nœuds, sans état ni rendu ; `progress` (au pas de l'hôte) ne sert qu'à
 * la valeur dite. Sans `onToggle`, il est un décor : l'hôte reste le seul contrôle.
 */
export const MeeshyAudioPlayRing = memo(function MeeshyAudioPlayRing(props: MeeshyAudioPlayRingProps) {
  const { media, isPlaying, progress, toggleLabel, progressLabel, onToggle, onExpand, expandLabel, inFullscreen = false, restingFraction = 0, fallbackDuration, size, surface = 'tint', tint, phase = 'ready', toggleData, percentData, data, className } = props;
  const arcRef = useRef<SVGCircleElement | null>(null);
  const percentRef = useRef<HTMLElement | null>(null);
  const shownPercent = useRef(-1);
  const morphs = useMorphs(isPlaying);
  const failed = phase === 'failed';
  const isLive = isPlaying || progress > 0;
  const said = meeshyAudioPlayRingRecipe({ size, fraction: isLive ? progress : restingFraction });
  const locale = pageLocale();
  const clock = useMemo(() => meeshyAudioClockOf(media, fallbackDuration), [media, fallbackDuration]);

  useMediaFrames({
    media: clock,
    playing: isPlaying,
    revision: `${restingFraction}:${progress}`,
    write: (live) => {
      const fraction = isPlaying || live > 0 ? live : isLive ? progress : restingFraction;
      const arc = arcRef.current;
      if (arc !== null) arc.style.strokeDashoffset = String(meeshyAudioPlayRingDashOffset(fraction));
      const percent = Math.round(Math.min(Math.max(fraction, 0), 1) * 100);
      const node = percentRef.current;
      if (node === null || shownPercent.current === percent) return;
      shownPercent.current = percent;
      node.textContent = meeshyProgressRingPercentText(percent, locale);
    },
  });

  const press = (): void => {
    impact('light');
    onToggle?.();
  };
  const percentText = meeshyProgressRingPercentText(said.percent, locale);
  const setPercent = (node: HTMLElement | null): void => {
    percentRef.current = node;
    if (node === null) shownPercent.current = -1;
  };
  const toggle =
    onToggle === undefined ? (
      <span className="kit-play-ring__disc" data-kit-play-ring-toggle="" data-surface={surface} {...toggleData}>
        <Glyph isPlaying={isPlaying} failed={failed} morphs={morphs} />
      </span>
    ) : surface === 'frosted' ? (
      <MeeshyGlassButton
        label={toggleLabel}
        glyph={<Glyph isPlaying={isPlaying} failed={failed} morphs={morphs} />}
        onPress={onToggle}
        size={said.size === 'large' ? 64 : 44}
        tint="accent"
        kind="active"
        data={{ 'data-kit-play-ring-toggle': '', ...toggleData }}
      />
    ) : (
      <button type="button" className="kit-play-ring__disc btn-press" data-kit-play-ring-toggle="" data-surface={surface} aria-label={toggleLabel} onClick={press} {...toggleData}>
        <Glyph isPlaying={isPlaying} failed={failed} morphs={morphs} />
      </button>
    );
  return (
    <span className={className === undefined ? 'kit-play-ring' : `kit-play-ring ${className}`} data-kit-play-ring="" data-size={said.size} data-playing={isPlaying ? '' : undefined} data-phase={phase === 'ready' ? undefined : phase} style={meeshyAudioPlayRingStyle(said, tint)} {...data}>
      {onExpand === undefined || failed || !percentIsInteractive({ inFullscreen }) ? (
        <span ref={setPercent} className="kit-play-ring__percent" data-kit-play-ring-percent="" aria-hidden="true" {...percentData}>
          {percentText}
        </span>
      ) : (
        <button type="button" className="kit-play-ring__percent" data-kit-play-ring-percent="" aria-label={expandLabel} onClick={onExpand} {...percentData}>
          <span ref={setPercent} aria-hidden="true">
            {percentText}
          </span>
        </button>
      )}
      <span className="kit-play-ring__dial">
        <span
          className="kit-play-ring__bar"
          {...(onToggle === undefined
            ? { 'aria-hidden': 'true' as const }
            : { role: 'progressbar', 'aria-label': progressLabel, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': said.percent, ...(phase === 'buffering' ? { 'aria-busy': 'true' as const } : {}) })}
        >
          <svg className="kit-play-ring__svg" data-kit-play-ring-start="12h" viewBox={`0 0 ${said.ring} ${said.ring}`} aria-hidden="true">
            <circle className="kit-play-ring__track" cx={said.ring / 2} cy={said.ring / 2} r={said.radius} fill="none" strokeWidth={said.stroke} />
            <circle
              ref={arcRef}
              className="kit-play-ring__arc"
              data-kit-play-ring-arc=""
              data-resting={isLive && !failed ? undefined : ''}
              cx={said.ring / 2}
              cy={said.ring / 2}
              r={said.radius}
              fill="none"
              strokeWidth={said.stroke}
              strokeLinecap="round"
              pathLength={MEESHY_AUDIO_PLAY_RING.pathLength}
              strokeDasharray={MEESHY_AUDIO_PLAY_RING.pathLength}
              style={{ strokeDashoffset: said.dashOffset }}
            />
            {phase === 'buffering' ? (
              <circle
                className="kit-play-ring__sweep"
                data-kit-play-ring-sweep=""
                cx={said.ring / 2}
                cy={said.ring / 2}
                r={said.radius}
                fill="none"
                strokeWidth={said.stroke}
                strokeLinecap="round"
                pathLength={MEESHY_AUDIO_PLAY_RING.pathLength}
                strokeDasharray={`${MEESHY_AUDIO_PLAY_RING.sweepFraction * MEESHY_AUDIO_PLAY_RING.pathLength} ${MEESHY_AUDIO_PLAY_RING.pathLength}`}
              />
            ) : null}
          </svg>
        </span>
        {toggle}
      </span>
    </span>
  );
});

export type AudioWaveCounterProps = {
  readonly media: MeeshyAudioClock | null;
  readonly isPlaying: boolean;
  readonly restingSeconds: number;
  readonly restingText?: string | undefined;
  readonly seconds?: number | undefined;
  readonly stroke?: string | undefined;
  readonly data?: HostData | undefined;
  readonly className?: string | undefined;
  readonly place?: 'center' | 'inline' | undefined;
};

/**
 * LE TEMPS ÉCOULÉ, À CONTOUR, AU CENTRE DE L'ONDE (#21529) — la durée au repos, la position
 * dès que le média a avancé. Écrit à chaque image sur son nœud ; il ne se touche pas et ne
 * se dit pas (la piste porte déjà `aria-valuetext`). Le contour prend la couleur du FOND :
 * la carte par défaut ; un hôte posé ailleurs (média sombre, bulle pleine) passe `stroke`.
 */
export const AudioWaveCounter = memo(function AudioWaveCounter({ media, isPlaying, restingSeconds, restingText, seconds, stroke, data, className, place = 'center' }: AudioWaveCounterProps): ReactNode {
  const ref = useRef<HTMLSpanElement | null>(null);
  const shown = useRef('');
  const text = (): string => {
    const elapsed = media === null ? (seconds ?? 0) : media.currentTime;
    if (isPlaying || elapsed > 0) return formatAudioTime(elapsed);
    return restingText ?? formatAudioTime(restingSeconds);
  };
  useMediaFrames({
    media,
    playing: isPlaying,
    revision: `${restingSeconds}:${restingText ?? ''}:${seconds ?? ''}`,
    write: () => {
      const node = ref.current;
      const next = text();
      if (node === null || shown.current === next) return;
      shown.current = next;
      node.textContent = next;
    },
  });
  return (
    <span
      ref={ref}
      className={[place === 'inline' ? 'kit-wave-counter kit-wave-counter--inline' : 'kit-wave-counter', className].filter((part) => part !== undefined).join(' ')}
      data-kit-wave-counter=""
      data-counter-place={place}
      aria-hidden="true"
      style={stroke === undefined ? undefined : ({ '--kit-wave-counter-stroke': stroke } as CSSProperties)}
      {...data}
    >
      {text()}
    </span>
  );
});
