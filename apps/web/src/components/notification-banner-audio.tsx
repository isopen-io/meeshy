import '@/styles/banner-audio.css';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import { translateNotificationRow } from '@/lib/i18n-notification-row-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { BannerAudio } from '@/lib/notifications/content-detail';
import { useMediaFrames } from '@/lib/view/frame-progress';
import { formatMediaTime, keyboardSeekTarget, seekFraction } from '@/lib/view/seek-track';
import { useMediaPlayback } from '@/lib/view/use-media-playback';

import { MEESHY_AUDIO_PLAY_RING, MeeshyAudioPlayRing, meeshyAudioClockOf } from './kit/meeshy-audio-play-ring';

/**
 * **LE VOCAL S'ÉCOUTE DEPUIS LA BANNIÈRE** (#8860, jumeau web de la
 * notification déployée iOS, #8859). Directive porteur : un lecteur ÉLÉGANT et
 * ALIGNÉ — lecture et vitesse ont le MÊME gabarit et partagent l'axe de la
 * ligne de progression ; la ligne porte un bouton et sa partie jouée à la
 * couleur d'accent. L'anneau du bouton lecture et son pourcentage disent
 * l'avancement (#21529) ; la ligne, écrite à chaque image en `transform`, se
 * parcourt au doigt et dit « position / durée » au lecteur d'écran.
 *
 * Le fichier ne se charge qu'au premier « Écouter » (`preload="none"`) : une
 * bannière qui passe ne télécharge rien. Pendant la lecture, la bannière ne
 * part pas (`onPlayingChange`). Aucun geste ici ne remonte à la carte : le
 * tirage vertical qui la ferme ne doit pas naître d'un réglage de la ligne.
 */

const CONTROL = 30;
const RING = MEESHY_AUDIO_PLAY_RING.compact.ring;
const TOGGLE_DATA = { 'data-banner-audio-toggle': '' } as const;
const LINE = 3;
const KNOB = 12;

const stop = (event: PointerEvent<HTMLElement>) => event.stopPropagation();

/**
 * Trois vitesses, pas cinq : un vocal écouté depuis une bannière se survole.
 * `lib/view/media-transport.ts` (les cinq de la visionneuse) n'est pas importé :
 * son chunk ne se charge qu'à la demande (`budgets.json` › `media_transport`).
 */
const BANNER_SPEEDS = [1, 1.5, 2] as const;

function nextSpeed(rate: number): number {
  const index = BANNER_SPEEDS.findIndex((speed) => speed === rate);
  return BANNER_SPEEDS[(index + 1) % BANNER_SPEEDS.length] ?? 1;
}

const speedLabel = (rate: number, language: string): string => `${new Intl.NumberFormat(language).format(rate)}×`;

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
  const duration = playback.duration > 0 ? playback.duration : (audio.durationMs ?? 0) / 1000;
  const fraction = duration > 0 ? Math.min(1, playback.position / duration) : playback.progress;
  const track = useRef<HTMLSpanElement | null>(null);
  const playedRef = useRef<HTMLSpanElement | null>(null);
  const knobRef = useRef<HTMLSpanElement | null>(null);
  const [media, setMedia] = useState<HTMLMediaElement | null>(null);
  const { bind } = playback;
  const bindAudio = useCallback(
    (element: HTMLAudioElement | null) => {
      bind(element);
      setMedia(element);
    },
    [bind],
  );
  const clock = useMemo(() => meeshyAudioClockOf(media, duration), [media, duration]);
  useMediaFrames({
    media: clock,
    playing,
    revision: fraction,
    write: (live) => {
      const shown = playing || live > 0 ? live : fraction;
      const rtl = track.current !== null && getComputedStyle(track.current).direction === 'rtl';
      if (playedRef.current !== null) playedRef.current.style.transform = `scaleX(${shown})`;
      if (knobRef.current !== null) knobRef.current.style.transform = `translateX(${(rtl ? -shown : shown) * 100}%)`;
    },
  });
  const seeking = useRef(false);

  useEffect(() => onPlayingChange?.(playing), [playing, onPlayingChange]);

  const seekAt = (clientX: number) => {
    const element = track.current;
    if (element === null || duration <= 0) return;
    const box = element.getBoundingClientRect();
    const raw = seekFraction({ clientX, left: box.left, width: box.width });
    const rtl = getComputedStyle(element).direction === 'rtl';
    playback.seek((rtl ? 1 - raw : raw) * duration);
  };

  const onTrackDown = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    seeking.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Pointeur synthétique sans capture : le geste reste suivi tant qu'il survole la ligne. */
    }
    seekAt(event.clientX);
  };
  const onTrackMove = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    if (seeking.current) seekAt(event.clientX);
  };
  const onTrackUp = (event: PointerEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    seeking.current = false;
  };
  const onTrackKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    const target = keyboardSeekTarget({ key: event.key, position: playback.position, duration, step: 5 });
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    playback.seek(target);
  };

  const control = { width: CONTROL, height: RING, borderRadius: CONTROL / 2, flexShrink: 0 } as const;

  return (
    <div data-banner-audio className="flex min-w-0 items-end gap-2.5" onPointerDown={stop}>
      <audio ref={bindAudio} preload="none" src={attachmentSrc(audio.url)} className="hidden" />
      <MeeshyAudioPlayRing
        media={media}
        isPlaying={playing}
        progress={fraction}
        fallbackDuration={duration}
        phase={playback.buffering && playing ? 'buffering' : 'ready'}
        size="compact"
        tint={accent}
        toggleLabel={playing ? words.pause : words.play}
        progressLabel={words.position}
        onToggle={playback.toggle}
        toggleData={TOGGLE_DATA}
      />
      <span className="flex min-w-0 flex-1 flex-col justify-end self-stretch">
        <span
          ref={track}
          role="slider"
          tabIndex={0}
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
          className="relative block cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ height: RING, touchAction: 'none', outlineColor: accent }}
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 rounded-full"
            style={{ top: (RING - LINE) / 2, height: LINE, backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-2) 26%, transparent)' }}
          />
          <span
            ref={playedRef}
            aria-hidden="true"
            data-banner-audio-played
            className="banner-audio-played absolute inset-x-0 rounded-full"
            style={{ top: (RING - LINE) / 2, height: LINE, transform: 'scaleX(0)', backgroundColor: accent }}
          />
          <span ref={knobRef} aria-hidden="true" data-banner-audio-knob className="absolute inset-0" style={{ transform: 'translateX(0%)' }}>
            <span
              className="absolute rounded-full"
              style={{
                top: (RING - KNOB) / 2,
                width: KNOB,
                height: KNOB,
                insetInlineStart: -KNOB / 2,
                backgroundColor: accent,
                boxShadow: '0 0 0 2px var(--color-ios-surface), 0 1px 3px var(--color-scrim-soft)',
              }}
            />
          </span>
        </span>
      </span>
      <button
        type="button"
        data-banner-audio-speed
        onClick={() => playback.setRate(nextSpeed(playback.rate))}
        aria-label={`${words.speed}, ${speedLabel(playback.rate, language)}`}
        className="btn-press grid place-items-center self-end text-mini font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ ...control, outlineColor: accent, color: accent, backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)` }}
      >
        {speedLabel(playback.rate, language)}
      </button>
    </div>
  );
}
