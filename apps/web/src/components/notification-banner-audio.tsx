import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import { translate } from '@/lib/i18n-catalog';
import { translateNotificationRow } from '@/lib/i18n-notification-row-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { BannerAudio } from '@/lib/notifications/content-detail';
import { formatMediaTime, keyboardSeekTargetIn, seekFractionIn } from '@/lib/view/seek-track';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { waveformOf } from '@/lib/view/voice-wave';

import { AudioSpeedSlot, audioSpeedShown } from './audio-speed-slot';
import { AudioWaveCounter, MEESHY_AUDIO_PLAY_RING, MeeshyAudioPlayRing, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';

/**
 * **LE VOCAL S'ÉCOUTE DEPUIS LA BANNIÈRE** (#8860, jumeau web de la
 * notification déployée iOS, #8859) — le lecteur des autres surfaces, en
 * petit (#21529) : l'anneau du bouton lecture et son pourcentage disent
 * l'avancement, une seule fois ; l'onde, teintée à l'accent, se parcourt au
 * doigt et au clavier, porte le temps écoulé à contour en son centre et dit
 * « position / durée » au lecteur d'écran ; la vitesse n'arrive qu'avec
 * l'écoute, à une place gardée.
 *
 * Le fichier ne se charge qu'au premier « Écouter » (`preload="none"`) : une
 * bannière qui passe ne télécharge rien. Pendant la lecture, la bannière ne
 * part pas (`onPlayingChange`). Aucun geste ici ne remonte à la carte : le
 * tirage vertical qui la ferme ne doit pas naître d'un parcours de l'onde.
 */

const RING = MEESHY_AUDIO_PLAY_RING.compact.ring;
const WAVE_BARS = 28;
const TOGGLE_DATA = { 'data-banner-audio-toggle': '' } as const;
const SPEED_DATA = { 'data-banner-audio-speed': '' } as const;

const stop = (event: PointerEvent<HTMLElement>) => event.stopPropagation();

/** Trois vitesses, pas cinq : un vocal écouté depuis une bannière se survole. */
const BANNER_SPEEDS = [1, 1.5, 2] as const;

/** Les mots du lecteur — ceux de la bannière par défaut ; un autre hôte (la carte d'un contenu, #20234) passe les siens. */
export type BannerAudioLabels = { readonly play: string; readonly pause: string; readonly speed: string; readonly position: string };

export function BannerAudioPlayer({
  audio,
  audioKey,
  accent,
  language,
  onPlayingChange,
  labels,
}: {
  readonly audio: BannerAudio;
  readonly audioKey: string;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly labels?: BannerAudioLabels;
}) {
  const words = labels ?? {
    play: translateNotificationRow(language, 'notifications.banner.play'),
    pause: translateNotificationRow(language, 'notifications.banner.pause'),
    speed: translateNotificationRow(language, 'notifications.banner.speed'),
    position: translateNotificationRow(language, 'notifications.banner.position'),
  };
  const playback = useMediaPlayback({ attachmentId: `notification:${audioKey}`, tracksTime: true });
  const playing = playback.status === 'playing';
  const failed = playback.status === 'error';
  const duration = playback.duration > 0 ? playback.duration : (audio.durationMs ?? 0) / 1000;
  const fraction = duration > 0 ? Math.min(1, playback.position / duration) : playback.progress;
  const [media, setMedia] = useState<HTMLMediaElement | null>(null);
  const { bind } = playback;
  const bindAudio = useCallback(
    (element: HTMLAudioElement | null) => {
      bind(element);
      setMedia(element);
    },
    [bind],
  );
  const waves = useMemo(() => waveformOf({ id: audioKey }, WAVE_BARS), [audioKey]);
  const seeking = useRef(false);

  useEffect(() => onPlayingChange?.(playing), [playing, onPlayingChange]);

  const seekAt = (event: PointerEvent<HTMLSpanElement>) => {
    if (duration > 0) playback.seek(seekFractionIn(event.currentTarget, event.clientX) * duration);
  };

  const onTrackDown = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    seeking.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Pointeur synthétique sans capture : le geste reste suivi tant qu'il survole la ligne. */
    }
    seekAt(event);
  };
  const onTrackMove = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    if (seeking.current) seekAt(event);
  };
  const onTrackUp = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    seeking.current = false;
  };
  const onTrackKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    const target = keyboardSeekTargetIn(event.currentTarget, { key: event.key, position: playback.position, duration, step: 5 });
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    playback.seek(target);
  };

  return (
    <div data-banner-audio className="flex min-w-0 items-end gap-2.5" style={{ '--accent': accent } as CSSProperties} onPointerDown={stop}>
      <audio ref={bindAudio} preload="none" src={attachmentSrc(audio.url)} className="hidden" />
      <MeeshyAudioPlayRing
        media={media}
        isPlaying={playing}
        progress={fraction}
        fallbackDuration={duration}
        phase={meeshyAudioPlayRingPhaseOf({ failed, waiting: playback.buffering, isPlaying: playing })}
        size="compact"
        tint={accent}
        toggleLabel={failed ? translate(language, 'media.playback.failed') : playing ? words.pause : words.play}
        progressLabel={words.position}
        onToggle={playback.toggle}
        toggleData={TOGGLE_DATA}
      />
      <span
        role="slider"
        tabIndex={0}
        data-banner-audio-wave=""
        aria-label={words.position}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(playback.position)}
        aria-valuetext={`${formatMediaTime(playback.position)} / ${formatMediaTime(duration)}`}
        onPointerDown={onTrackDown}
        onPointerMove={onTrackMove}
        onPointerUp={onTrackUp}
        onPointerCancel={onTrackUp}
        onKeyDown={onTrackKey}
        className="relative flex min-w-0 flex-1 cursor-pointer items-center gap-px rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ height: RING, touchAction: 'none', outlineColor: accent, color: accent }}
      >
        {waves.map((height, index) => (
          <span key={index} aria-hidden="true" className="flex-1 rounded-full" style={{ height: `${Math.max(14, height * 3.4)}%`, backgroundColor: 'currentColor', opacity: index / waves.length < fraction ? 1 : 0.4 }} />
        ))}
        <AudioWaveCounter media={media} isPlaying={playing} restingSeconds={duration} seconds={playback.position} stroke="var(--color-ios-surface)" />
      </span>
      <AudioSpeedSlot
        shown={audioSpeedShown({ isPlaying: playing, position: playback.position, rate: playback.rate })}
        height={RING}
        rate={playback.rate}
        onRate={playback.setRate}
        language={language}
        speeds={BANNER_SPEEDS}
        speedName={words.speed}
        data={SPEED_DATA}
      />
    </div>
  );
}
