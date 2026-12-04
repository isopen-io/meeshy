import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatAudioTime } from '@/lib/view/audio-kind-presentation';
import type { MediaCoordinator } from '@/lib/view/media-coordinator';
import { waveformOf } from '@/lib/view/message';
import { coordinateNativeMedia } from '@/lib/view/native-media-coordination';
import { keyboardSeekTarget, seekFraction } from '@/lib/view/seek-track';
import { useElementPlayback } from '@/lib/view/use-element-playback';

import { AudioSpeedPill } from './audio-speed-pill';
import { AudioWaveCounter, MEESHY_AUDIO_PLAY_RING, MeeshyAudioPlayRing } from './kit/meeshy-audio-play-ring';

const WAVE_BARS = 32;
const KEY_STEP_SECONDS = 5;
const DIAL = MEESHY_AUDIO_PLAY_RING.row.ring;

export type CompactAudioPlayerProps = {
  readonly src: string;
  readonly label: string;
  readonly waveId: string;
  readonly language: InterfaceLanguage;
  readonly durationSeconds?: number | undefined;
  readonly preload?: 'none' | 'metadata' | 'auto' | undefined;
  readonly autoPlay?: boolean | undefined;
  readonly showsSpeed?: boolean | undefined;
  readonly tint?: string | undefined;
  readonly counterStroke?: string | undefined;
  readonly onExpand?: (() => void) | undefined;
  readonly onElement?: ((element: HTMLAudioElement | null) => void) | undefined;
  readonly coordinator?: MediaCoordinator | undefined;
  readonly className?: string | undefined;
  readonly data?: Readonly<Record<`data-${string}`, string>> | undefined;
  readonly audioData?: Readonly<Record<`data-${string}`, string>> | undefined;
};

/**
 * LE LECTEUR D'UN SON HORS CONVERSATION (#21529) — commentaire, fil, plateau du composeur,
 * fiche de coupe, écoute à plusieurs : plus de chrome natif. Un `<audio>` caché, le bouton
 * lecture dans son anneau, l'onde qui se parcourt et porte le temps écoulé à contour, la
 * vitesse. L'élément reste la source : ses événements natifs font l'état, et il entre au
 * coordinateur (un seul média joue à la fois).
 */
export function CompactAudioPlayer({ src, label, waveId, language, durationSeconds = 0, preload = 'none', autoPlay = false, showsSpeed = true, tint, counterStroke, onExpand, onElement, coordinator, className, data, audioData }: CompactAudioPlayerProps) {
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const latest = useRef({ coordinator, onElement });
  latest.current = { coordinator, onElement };
  const bind = useCallback((next: HTMLAudioElement | null) => {
    const host = latest.current;
    if (host.coordinator === undefined) coordinateNativeMedia(next);
    else coordinateNativeMedia(next, host.coordinator);
    setElement(next);
    host.onElement?.(next);
  }, []);
  const { isPlaying, waiting, progress, position, duration, rate, toggle, seek, setRate } = useElementPlayback(element, durationSeconds);
  const total = duration > 0 ? duration : durationSeconds;
  const waves = useMemo(() => waveformOf({ id: waveId }, WAVE_BARS), [waveId]);

  const seekAt = (event: PointerEvent<HTMLElement>): void => {
    if (total <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const raw = seekFraction({ clientX: event.clientX, left: box.left, width: box.width });
    seek((getComputedStyle(event.currentTarget).direction === 'rtl' ? 1 - raw : raw) * total);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = keyboardSeekTarget({ key: event.key, position: element?.currentTime ?? position, duration: total, step: KEY_STEP_SECONDS });
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    seek(target);
  };

  return (
    <div
      data-compact-audio=""
      role="group"
      aria-label={label}
      className={`flex w-full min-w-0 items-end gap-2.5${className === undefined ? '' : ` ${className}`}`}
      style={tint === undefined ? undefined : { color: tint }}
      {...data}
    >
      <audio ref={bind} src={src} preload={preload} autoPlay={autoPlay} className="hidden" {...audioData} />
      <MeeshyAudioPlayRing
        media={element}
        isPlaying={isPlaying}
        progress={progress}
        fallbackDuration={durationSeconds}
        phase={waiting && isPlaying ? 'buffering' : 'ready'}
        toggleLabel={translate(language, isPlaying ? 'media.audio.pause' : 'media.audio.play')}
        progressLabel={translate(language, 'media.audio.position')}
        onToggle={toggle}
        {...(tint === undefined ? {} : { tint })}
        {...(onExpand === undefined ? {} : { onExpand, expandLabel: translate(language, 'media.viewer.open_fullscreen') })}
      />
      <span
        role="slider"
        tabIndex={0}
        data-compact-audio-wave=""
        aria-label={translate(language, 'media.audio.position')}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(total))}
        aria-valuenow={Math.round(element?.currentTime ?? position)}
        aria-valuetext={`${formatAudioTime(position)} / ${formatAudioTime(total)}`}
        className="relative flex min-w-0 flex-1 cursor-pointer items-center gap-px rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ height: DIAL, touchAction: 'pan-y' }}
        onPointerDown={(event) => {
          event.stopPropagation();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          seekAt(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture?.(event.pointerId) === true) seekAt(event);
        }}
        onKeyDown={onKeyDown}
      >
        {waves.map((height, index) => (
          <span key={index} className="flex-1 rounded-full" style={{ height: `${Math.max(12, height * 2.6)}%`, backgroundColor: 'currentColor', opacity: index / waves.length < progress ? 1 : 0.4 }} />
        ))}
        <AudioWaveCounter media={element} isPlaying={isPlaying} restingSeconds={total} seconds={position} {...(counterStroke === undefined ? {} : { stroke: counterStroke })} />
      </span>
      {showsSpeed && (isPlaying || position > 0 || rate !== 1) ? (
        <span className="grid shrink-0 place-items-center" style={{ height: DIAL }}>
          <AudioSpeedPill rate={rate} onRate={setRate} language={language} />
        </span>
      ) : null}
    </div>
  );
}
