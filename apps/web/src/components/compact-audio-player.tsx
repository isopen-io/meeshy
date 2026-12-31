import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spectrumRestLevel } from '@/lib/talkie/talkie-spectrum';
import { useSpectrumReading } from '@/lib/talkie/use-spectrum-reading';
import { AUDIO_TRACK_MIN_WIDTH, formatAudioTime, type AudioPresentation } from '@/lib/view/audio-kind-presentation';
import type { MediaCoordinator } from '@/lib/view/media-coordinator';
import { waveformOf } from '@/lib/view/voice-wave';
import { coordinateNativeMedia } from '@/lib/view/native-media-coordination';
import { keyboardSeekTargetIn, seekFractionIn } from '@/lib/view/seek-track';
import { useElementPlayback } from '@/lib/view/use-element-playback';
import { handOffVideoPosition } from '@/lib/view/video-handoff';

import { AudioSpeedSlot, audioSpeedShown } from './audio-speed-slot';
import { AudioRemainingCounter, MeeshyAudioCapsule } from './kit/meeshy-audio-capsule';
import { AudioWaveCounter, MEESHY_AUDIO_PLAY_RING, MeeshyAudioPlayRing, type MeeshyAudioPlayRingSurface, fullscreenDoor, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';
import { MeeshyTalkieSpectrum } from './kit/meeshy-talkie-spectrum';
import { VoiceKindHeading } from './voice-bubble-parts';

const WAVE_BARS = 32;
const KEY_STEP_SECONDS = 5;
const DIAL = MEESHY_AUDIO_PLAY_RING.row.ring;
const WAVEFORM: AudioPresentation = { heading: null, track: 'waveform', fileName: null, forcesSpeed: false };

export type CompactAudioPlayerProps = {
  readonly src: string;
  readonly label: string;
  readonly waveId: string;
  readonly language: InterfaceLanguage;
  readonly presentation?: AudioPresentation | undefined;
  readonly durationSeconds?: number | undefined;
  readonly preload?: 'none' | 'metadata' | 'auto' | undefined;
  readonly autoPlay?: boolean | undefined;
  readonly showsSpeed?: boolean | undefined;
  readonly tint?: string | undefined;
  readonly surface?: MeeshyAudioPlayRingSurface | undefined;
  readonly counterStroke?: string | undefined;
  readonly onExpand?: (() => void) | undefined;
  readonly handOffId?: string | undefined;
  readonly onElement?: ((element: HTMLAudioElement | null) => void) | undefined;
  readonly coordinator?: MediaCoordinator | undefined;
  /** Joue par-dessus la vidéo en cours, qui reprend à la fin (le vocal d'un commentaire, #24200). */
  readonly playsOver?: boolean | undefined;
  readonly className?: string | undefined;
  readonly data?: Readonly<Record<`data-${string}`, string>> | undefined;
  readonly audioData?: Readonly<Record<`data-${string}`, string>> | undefined;
};

/**
 * LE LECTEUR D'UN SON HORS CONVERSATION (#21529) — commentaire, fil, plateau du composeur,
 * fiche de coupe, écoute à plusieurs : plus de chrome natif. Un `<audio>` caché, le bouton
 * lecture dans son anneau, la piste qui se parcourt — l'onde et son temps à contour, le
 * spectre d'un talkie, ou la capsule d'un son envoyé et son temps restant (#21693) — et la
 * vitesse. L'élément reste la source : ses événements natifs font l'état, et il entre au
 * coordinateur (un seul média joue à la fois).
 */
export function CompactAudioPlayer({ src, label, waveId, language, presentation = WAVEFORM, durationSeconds = 0, preload = 'none', autoPlay = false, showsSpeed = true, tint, surface, counterStroke, onExpand, handOffId, onElement, coordinator, playsOver = false, className, data, audioData }: CompactAudioPlayerProps) {
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const latest = useRef({ coordinator, onElement, playsOver });
  latest.current = { coordinator, onElement, playsOver };
  const bind = useCallback((next: HTMLAudioElement | null) => {
    const host = latest.current;
    coordinateNativeMedia(next, host.coordinator, { over: host.playsOver });
    setElement(next);
    host.onElement?.(next);
  }, []);
  const { isPlaying, waiting, failed, progress, position, duration, rate, toggle, seek, setRate } = useElementPlayback(element, durationSeconds);
  const total = duration > 0 ? duration : durationSeconds;
  const waves = useMemo(() => waveformOf({ id: waveId }, WAVE_BARS), [waveId]);
  const spectrum = useSpectrumReading({ element, samples: waves, active: presentation.track === 'spectrum' });
  const playToggle = (): void => {
    spectrum.prime();
    toggle();
  };
  const isFile = presentation.track === 'progress';

  const expand = (): void => {
    if (element !== null) {
      if (handOffId !== undefined && element.currentTime > 0) handOffVideoPosition({ attachmentId: handOffId, positionMs: Math.round(element.currentTime * 1000) });
      if (!element.paused) element.pause();
    }
    onExpand?.();
  };
  const door = fullscreenDoor({ titleCanOpen: isFile, percentIsWritten: !isFile || isPlaying || progress > 0, hasFullscreen: onExpand !== undefined, inFullscreen: false });
  const seekAt = (event: PointerEvent<HTMLElement>): void => {
    if (total <= 0) return;
    seek(seekFractionIn(event.currentTarget, event.clientX) * total);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = keyboardSeekTargetIn(event.currentTarget, { key: event.key, position: element?.currentTime ?? position, duration: total, step: KEY_STEP_SECONDS });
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
      className={`flex w-full min-w-0 flex-col gap-1${className === undefined ? '' : ` ${className}`}`}
      style={tint === undefined ? undefined : { color: tint }}
      {...data}
    >
      {presentation.heading === null ? null : <VoiceKindHeading heading={presentation.heading} fileName={presentation.fileName} originalName={label} language={language} {...(door === 'title' ? { onOpen: expand } : {})} />}
      <div className="flex w-full min-w-0 items-end gap-2.5">
        <audio ref={bind} src={src} preload={preload} autoPlay={autoPlay} className="hidden" {...audioData} />
        <MeeshyAudioPlayRing
          media={element}
          isPlaying={isPlaying}
          progress={progress}
          fallbackDuration={durationSeconds}
          phase={meeshyAudioPlayRingPhaseOf({ failed, waiting, isPlaying })}
          toggleLabel={translate(language, failed ? 'media.playback.failed' : isPlaying ? 'media.audio.pause' : 'media.audio.play')}
          progressLabel={translate(language, 'media.audio.position')}
          onToggle={playToggle}
          {...(tint === undefined ? {} : { tint })}
          {...(surface === undefined ? {} : { surface })}
          {...(door !== 'percent' ? {} : { onExpand: expand, expandLabel: translate(language, 'media.viewer.open_fullscreen') })}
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
          style={presentation.track === 'waveform' ? { height: DIAL, touchAction: 'pan-y' } : { height: DIAL, touchAction: 'pan-y', minWidth: AUDIO_TRACK_MIN_WIDTH }}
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
          {isFile ? (
            <MeeshyAudioCapsule media={element} isPlaying={isPlaying} progress={progress} restingFraction={0} fallbackDuration={durationSeconds} height={10} {...(tint === undefined ? {} : { tint })} />
          ) : presentation.track === 'spectrum' ? (
            <MeeshyTalkieSpectrum reading={spectrum} playing={isPlaying && !waiting} restLevel={spectrumRestLevel({ samples: waves, fraction: progress })} data={{ 'data-compact-audio-spectrum': '' }} className="min-w-0 flex-1" />
          ) : (
            waves.map((height, index) => (
              <span key={index} className="flex-1 rounded-full" style={{ height: `${Math.max(12, height * 2.6)}%`, backgroundColor: 'currentColor', opacity: index / waves.length < progress ? 1 : 0.4 }} />
            ))
          )}
          {isFile ? null : (
            <AudioWaveCounter
              media={element}
              isPlaying={isPlaying}
              restingSeconds={total}
              seconds={position}
              {...(presentation.track === 'spectrum' ? { place: 'inline' as const } : {})}
              {...(counterStroke === undefined ? {} : { stroke: counterStroke })}
            />
          )}
        </span>
        {isFile ? <AudioRemainingCounter media={element} isPlaying={isPlaying} restingSeconds={total} restingFraction={0} className="flex h-11 items-center" /> : null}
        {showsSpeed ? <AudioSpeedSlot shown={presentation.forcesSpeed || audioSpeedShown({ isPlaying, position, rate })} height={DIAL} rate={rate} onRate={setRate} language={language} /> : null}
      </div>
    </div>
  );
}
