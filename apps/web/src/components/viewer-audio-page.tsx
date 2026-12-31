import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, SyntheticEvent } from 'react';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useLoudnessLevel } from '@/lib/media/loudness-level';
import { spectrumRestLevel } from '@/lib/talkie/talkie-spectrum';
import { useSpectrumReading } from '@/lib/talkie/use-spectrum-reading';
import { audioPresentationOf } from '@/lib/view/audio-kind-presentation';
import { useRememberSeenAttachment } from '@/lib/media/recent-media-scope';
import { flag } from '@/lib/languages';
import type { CarryProvider } from '@/lib/view/audio-carry-on-close';
import { spokenLanguageName } from '@/lib/view/language-name';
import { electAudio } from '@/lib/view/media';
import { formatMediaTime, SEEK_STEP_SECONDS } from '@/lib/view/media-transport';
import { speedLabel } from '@/lib/view/playback-speeds';
import { keyboardSeekTargetIn, seekFractionIn } from '@/lib/view/seek-track';
import { waveformOf } from '@/lib/view/message';
import { KARAOKE_TONE_MS, karaokeSegments, karaokeTone, rovingSegmentIndex, segmentSeekTarget, type KaraokeTone } from '@/lib/view/transcript-karaoke';
import { useKaraokeIndex } from '@/lib/view/use-karaoke';
import { hasAnotherAudio } from '@/lib/view/audio-autoplay';
import { useAdvanceWhenEnded } from '@/lib/view/use-audio-autoplay';
import { useAudioOnDemand } from '@/lib/view/use-audio-on-demand';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { takeVideoHandoff } from '@/lib/view/video-handoff';

import { nextPlaybackSpeed } from './audio-speed-pill';
import { AudioRemainingCounter, MeeshyAudioCapsule } from './kit/meeshy-audio-capsule';
import { AudioWaveCounter, MEESHY_AUDIO_PLAY_RING, MeeshyAudioPlayRing, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';
import { MeeshyTalkieSpectrum } from './kit/meeshy-talkie-spectrum';
import { VoiceKindHeading, VoiceOriginLine } from './voice-bubble-parts';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { ViewerAudioAutoplay } from './viewer-audio-autoplay';
import { OnDemandNotice, TranscribeAction, ViewerAudioChip } from './viewer-audio-tools';

/**
 * LA PAGE AUDIO DE LA VISIONNEUSE (#8333) — miroir d'`AudioFullscreenPage`
 * (`apps/ios/Meeshy/Features/Main/Views/AudioFullscreenView.swift`) : l'onde,
 * les commandes (−10 s, lecture, +10 s), la position, la durée et la vitesse,
 * puis la transcription servie et le geste de traduction du message qui la porte :
 * la marque et la feuille du fil (#26318). Sans message, la rangée des versions
 * déjà là, à écouter.
 *
 * UNE descente : `electAudio` rend le texte ET la piste ; la langue explorée
 * entre au rang 0 du prisme (`displayLanguage`), jamais une seconde boucle.
 * La lecture passe par le coordinateur partagé (`useMediaPlayback`) : un seul
 * média joue à la fois, et la consommation remonte comme depuis la bulle.
 *
 * Les commandes coupent leurs événements : un toucher n'y bascule pas le
 * plateau, un glissement n'y pagine pas, et Espace active le bouton sous le
 * focus au lieu du raccourci lecture/pause de la couche.
 */
export type ViewerAudioPageProps = {
  readonly attachment: Attachment;
  readonly isActive: boolean;
  readonly languages: readonly string[];
  readonly displayLanguage?: string;
  readonly fallbackLanguage: string;
  readonly language: InterfaceLanguage;
  readonly pageIndex: number;
  /** La pellicule ENTIÈRE : la fin d'un vocal y cherche le suivant (#26782). */
  readonly items: readonly Attachment[];
  /** Ce vocal peut-il se lancer sans geste ? Un éphémère ou une vue unique, jamais (#26782). */
  readonly startsAloneAt: (index: number) => boolean;
  /** Passer à une autre page, demandé par la fin du vocal. */
  readonly onAdvance?: (index: number) => void;
  readonly onToggleRef: (toggle: (() => void) | null) => void;
  /**
   * LA LECTURE SURVIT À LA FERMETURE (#9256) — la page ACTIVE remet de quoi
   * reprendre son vocal (piste, seconde, vitesse) ; la visionneuse l'appelle
   * en se fermant et le confie au mini-lecteur. `null` : rien ne joue.
   */
  readonly onCarryRef?: (carry: CarryProvider | null) => void;
  /** La page ACTIVE dit si elle joue : la visionneuse efface son chrome pendant l'écoute. */
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly deps?: ConversationsDeps;
  /** « Transcrire » a un effet pour ce vocal (#10700) — absent ⇒ offert. */
  readonly transcribable?: boolean;
  /** La colonne d'actions flotte au bord de fin de la scène (#21668) : la page lui laisse sa marge. */
  readonly railClearance?: boolean;
  /** Le geste de traduction du message qui porte ce vocal ; absent, la page n'offre que les versions déjà là. */
  readonly translation?: ReactNode;
  /** L'auteur du vocal : une voix clonée se nomme par lui (#26429). */
  readonly author?: string | undefined;
};

const WAVE_BARS = 48;
const SKIP_DISC_PX = 44;
const RING_PX = MEESHY_AUDIO_PLAY_RING.large.ring;
const PLAY_DATA = { 'data-viewer-audio-play': '' } as const;
const POSITION_DATA = { 'data-viewer-audio-position': '' } as const;
const COLUMN_MAX_PX = 560;
const TRANSPORT_COLUMNS = 'minmax(0,1fr) auto auto auto minmax(0,1fr)';
const TRANSCRIPT_MAX_PX = 168;
const RAIL_CLEARANCE = 'calc(0.5rem + 2.75rem + 0.5rem)';

const KARAOKE_STYLE: Readonly<Record<KaraokeTone, CSSProperties>> = {
  idle: { opacity: 0.85 },
  upcoming: { opacity: 0.55 },
  past: { opacity: 0.85 },
  active: { opacity: 1, fontWeight: 700, color: 'var(--accent, var(--color-ios-brand))' },
};

const contain = (event: SyntheticEvent): void => event.stopPropagation();

const containKeys = (event: ReactKeyboardEvent): void => {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
};

export default function ViewerAudioPage({
  attachment: received,
  isActive,
  languages,
  displayLanguage,
  fallbackLanguage,
  language,
  pageIndex,
  items,
  startsAloneAt,
  onAdvance,
  onToggleRef,
  onCarryRef,
  onPlayingChange,
  deps,
  transcribable = true,
  railClearance = false,
  translation,
  author,
}: ViewerAudioPageProps) {
  const [explored, setExplored] = useState<string | undefined>(displayLanguage);
  const onDemand = useAudioOnDemand({ attachment: received, fallbackLanguage, transcribable, ...(deps !== undefined ? { deps } : {}) });
  const attachment = onDemand.served;
  const { versions } = onDemand;
  const { described, track } = electAudio({ attachment, readerLanguages: languages, displayLanguage: explored, fallbackLanguage });

  const [handedOffMs] = useState(() => takeVideoHandoff(attachment.id));
  const consumption = attachment.currentUserConsumption;
  const playback = useMediaPlayback({
    attachmentId: attachment.id,
    tracksTime: true,
    report: {
      kind: 'listened',
      language: track.language,
      ...(attachment.duration !== undefined ? { durationMs: attachment.duration } : {}),
      ...(handedOffMs !== null
        ? { resume: { positionMs: handedOffMs, complete: false } }
        : consumption != null
          ? { resume: { positionMs: consumption.lastPlayPositionMs, complete: consumption.listenedComplete } }
          : {}),
      ...(deps !== undefined ? { deps } : {}),
    },
  });
  const { status, progress, position, duration, toggle, bind, seek, rate, setRate, buffering: waiting } = playback;
  const isPlaying = status === 'playing';

  useEffect(() => {
    if (!isActive) return undefined;
    onPlayingChange?.(isPlaying);
    return () => onPlayingChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, isPlaying]);

  const statusRef = useRef(status);
  statusRef.current = status;
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const playOnSwitchRef = useRef(false);
  /* LA PAGE TOUCHÉE JOUE TOUJOURS ; atteinte d'un balayage, un vocal qui ne se
     lance jamais seul attend « Lire » (#26782). */
  const touchedRef = useRef(isActive);

  useEffect(() => {
    const starts = touchedRef.current || startsAloneAt(pageIndex);
    touchedRef.current = false;
    if (isActive) {
      onToggleRef(() => toggleRef.current());
      if (starts && statusRef.current !== 'playing') toggleRef.current();
    } else {
      if (statusRef.current === 'playing') toggleRef.current();
      onToggleRef(null);
    }
    return () => onToggleRef(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  /* Changer de piste remonte l'élément : l'état « playing » de l'ancienne
     piste survit un rendu, et `toggle` y mettrait en PAUSE la nouvelle. On
     attend que la lecture soit retombée pour relancer (#9256). */
  useEffect(() => {
    if (!playOnSwitchRef.current || !isActive || status === 'playing') return;
    playOnSwitchRef.current = false;
    toggleRef.current();
  }, [track.url, isActive, status]);

  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const lastElementRef = useRef<HTMLAudioElement | null>(null);
  const bindAudio = useCallback(
    (element: HTMLAudioElement | null) => {
      bind(element);
      setAudioElement(element);
      if (element !== null) lastElementRef.current = element;
    },
    [bind],
  );
  useAdvanceWhenEnded({ element: audioElement, isActive, items, index: pageIndex, startsAloneAt, onAdvance });
  const trackSrc = track.url === '' ? '' : attachmentSrc(track.url);
  useRememberSeenAttachment({ element: audioElement, attachmentId: attachment.id, src: trackSrc, active: isActive });
  const presentation = audioPresentationOf(attachment);
  const loudness = useLoudnessLevel({ element: audioElement, lufs: attachment.loudnessLufs, playsOriginal: !track.translated, src: trackSrc, wantsAnalyser: presentation.track === 'spectrum' });

  /* La reprise se lit sur ce qui jouait au DERNIER rendu : la fermeture
     démonte la page sans la re-rendre, et l'élément peut déjà être arrêté. */
  const carryRef = useRef<CarryProvider>(() => null);
  carryRef.current = () => {
    const element = lastElementRef.current;
    if (statusRef.current !== 'playing' || element === null || track.url === '') return null;
    return { attachment, trackUrl: track.url, trackLanguage: track.language, positionMs: Math.round(element.currentTime * 1000), rate: element.playbackRate };
  };
  useEffect(() => {
    onCarryRef?.(isActive ? () => carryRef.current() : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  const declaredMs = track.durationMs ?? attachment.duration ?? 0;
  const totalSeconds = duration > 0 ? duration : declaredMs / 1000;
  const fraction = totalSeconds > 0 ? Math.max(progress, Math.min(1, position / totalSeconds)) : progress;
  const hasTranscript = attachment.transcription != null && described.text !== '';
  const segments = useMemo(
    () =>
      hasTranscript
        ? karaokeSegments({
            transcription: attachment.transcription,
            translations: attachment.translations,
            servedText: described.text,
            servedLanguage: described.language,
            trackLanguage: track.language,
            durationMs: totalSeconds * 1000,
          })
        : undefined,
    [hasTranscript, attachment.transcription, attachment.translations, described.text, described.language, track.language, totalSeconds],
  );
  const activeSegment = useKaraokeIndex(audioElement, segments, isPlaying);
  const [rovingIndex, setRovingIndex] = useState<number | null>(null);
  const segmentCount = segments?.length ?? 0;
  const tabStop = Math.min(Math.max(0, segmentCount - 1), rovingIndex ?? activeSegment ?? 0);
  const onTranscriptKey = (event: ReactKeyboardEvent<HTMLParagraphElement>): void => {
    if (segments === undefined) return;
    const words = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-karaoke]')];
    const focused = words.indexOf(event.target as HTMLElement);
    const from = focused === -1 ? tabStop : focused;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      const target = segmentSeekTarget(segments, from);
      if (target !== null) seek(target);
      return;
    }
    const next = rovingSegmentIndex({ key: event.key, index: from, count: segments.length, rtl: getComputedStyle(event.currentTarget).direction === 'rtl' });
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setRovingIndex(next);
    words[next]?.focus();
  };
  const waves = useMemo(() => waveformOf(attachment, WAVE_BARS), [attachment]);
  const spectrum = useSpectrumReading({ element: audioElement, samples: waves, active: presentation.track === 'spectrum' });
  const playToggle = (): void => {
    spectrum.prime();
    toggle();
  };

  const seekAt = (event: ReactPointerEvent<HTMLElement>): void => {
    seek(seekFractionIn(event.currentTarget, event.clientX) * totalSeconds);
  };

  const listenIn = (code: string): void => {
    if (code === track.language) return;
    playOnSwitchRef.current = true;
    setExplored(code);
  };

  /* Le choix vient de la marque ou de la feuille du message : une version déjà là se joue, une version
     demandée se pose à son arrivée sans partir toute seule. */
  const followed = useRef(displayLanguage);
  useEffect(() => {
    if (followed.current === displayLanguage) return;
    followed.current = displayLanguage;
    if (displayLanguage !== undefined && versions.includes(displayLanguage)) playOnSwitchRef.current = true;
    setExplored(displayLanguage);
  }, [displayLanguage, versions]);
  /* Le bouton touché disparaît avec la demande qu'il portait (« Transcrire ») : le focus tomberait sur le document, hors du
     dialogue, et Échap ne fermerait plus rien. Il rejoint ce qui le remplace. */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const regainFocus = (selector: string): void => {
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    rootRef.current?.querySelector<HTMLElement>(selector)?.focus();
  };
  useEffect(() => {
    if (hasTranscript) regainFocus('[data-viewer-audio-play]');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTranscript]);

  return (
    <div
      ref={rootRef}
      data-viewer-audio={attachment.id}
      data-viewer-audio-status={status}
      {...(railClearance ? { 'data-viewer-audio-clears-rail': '' } : {})}
      className="flex size-full flex-col items-center overflow-y-auto bg-media-backdrop text-on-media"
      style={{ padding: '16px 16px 24px', ...(railClearance ? { paddingInlineEnd: RAIL_CLEARANCE } : {}) }}
    >
      <audio
        key={`${track.url}${loudness.remountKey}`}
        ref={bindAudio}
        preload="metadata"
        data-np-attachment={attachment.id}
        data-viewer-audio-track={track.language}
        className="hidden"
        {...loudness.attributes}
        {...(trackSrc === '' ? {} : { src: trackSrc })}
      />

      <div className="flex w-full flex-1 flex-col justify-center gap-5" style={{ maxWidth: COLUMN_MAX_PX }}>
        {items.length > 1 ? (
          <div className="flex flex-wrap items-center justify-center gap-x-4">
            <span data-viewer-audio-counter className="rounded-full bg-scrim px-3 py-1 text-mini font-semibold tabular-nums opacity-70">
              {pageIndex + 1} / {items.length}
            </span>
            {hasAnotherAudio(items, pageIndex) ? <ViewerAudioAutoplay language={language} /> : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1" onClick={contain} onKeyDown={containKeys}>
          {presentation.heading === null ? null : (
            <VoiceKindHeading heading={presentation.heading} fileName={presentation.fileName} originalName={attachment.originalName ?? ''} language={language} />
          )}
          <div
            role="slider"
            tabIndex={0}
            aria-label={translate(language, 'media.audio.position')}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, Math.round(totalSeconds))}
            aria-valuenow={Math.round(position)}
            aria-valuetext={`${formatMediaTime(position)} / ${formatMediaTime(totalSeconds)}`}
            data-viewer-audio-wave
            className="relative flex w-full cursor-pointer items-center gap-px rounded-chip focus-visible:outline-2 focus-visible:outline-offset-4"
            style={{ height: 72 }}
            onPointerDown={(event) => {
              contain(event);
              event.currentTarget.setPointerCapture?.(event.pointerId);
              seekAt(event);
            }}
            onPointerMove={(event) => {
              contain(event);
              if (event.currentTarget.hasPointerCapture?.(event.pointerId) === true) seekAt(event);
            }}
            onPointerUp={contain}
            onKeyDown={(event) => {
              const target = keyboardSeekTargetIn(event.currentTarget, { key: event.key, position, duration: totalSeconds });
              if (target === null) return;
              event.preventDefault();
              event.stopPropagation();
              seek(target);
            }}
          >
            {presentation.track === 'progress' ? (
              <MeeshyAudioCapsule media={audioElement} isPlaying={isPlaying} progress={progress} restingFraction={0} fallbackDuration={totalSeconds} height={12} trackTint="var(--color-on-media)" />
            ) : presentation.track === 'spectrum' ? (
              <MeeshyTalkieSpectrum reading={spectrum} playing={isPlaying && !waiting} restLevel={spectrumRestLevel({ samples: waves, fraction })} data={{ 'data-viewer-audio-spectrum': '' }} />
            ) : (
              waves.map((height, index) => (
                <span
                  key={index}
                  className="flex-1 rounded-full"
                  style={{
                    height: `${Math.max(10, height * 4)}%`,
                    backgroundColor: index / waves.length < fraction ? 'var(--accent, var(--color-ios-brand))' : 'var(--color-on-media)',
                    opacity: index / waves.length < fraction ? 1 : 0.35,
                  }}
                />
              ))
            )}
            {presentation.track === 'progress' ? null : (
              <AudioWaveCounter
                media={audioElement}
                isPlaying={isPlaying}
                restingSeconds={0}
                seconds={position}
                stroke="var(--color-media-backdrop)"
                data={POSITION_DATA}
                {...(presentation.track === 'spectrum' ? { place: 'inline' as const } : {})}
              />
            )}
          </div>
          {presentation.track === 'progress' ? (
            <AudioRemainingCounter media={audioElement} isPlaying={isPlaying} restingSeconds={totalSeconds} restingFraction={0} size="text-mini" className="self-end font-semibold opacity-70" />
          ) : (
            <span data-viewer-audio-duration className="self-end text-mini font-semibold tabular-nums opacity-70">
              {formatMediaTime(totalSeconds)}
            </span>
          )}
        </div>

        <div data-viewer-audio-transport="" className="grid items-end gap-2 sm:gap-6" style={{ gridTemplateColumns: TRANSPORT_COLUMNS }} onClick={contain} onPointerDown={contain} onKeyDown={containKeys}>
          <span className="flex min-w-0 items-center justify-end" style={{ height: RING_PX }}>
            <ViewerAudioChip data-viewer-audio-speed={String(rate)} selected={rate !== 1} aria-label={`${translate(language, 'media.audio.speed')}, ${speedLabel(rate, language)}`} onClick={() => setRate(nextPlaybackSpeed(rate))}>
              <span className="tabular-nums">{speedLabel(rate, language)}</span>
            </ViewerAudioChip>
          </span>
          <span className="grid place-items-center" style={{ height: RING_PX }}>
            <MeeshyGlassButton
              label={translate(language, 'media.audio.skip_back')}
              glyph={<span className="text-mini font-bold tabular-nums">−{SEEK_STEP_SECONDS}</span>}
              size={SKIP_DISC_PX}
              onPress={() => seek(Math.max(0, position - SEEK_STEP_SECONDS))}
              data={{ 'data-viewer-audio-skip': 'back' }}
            />
          </span>
          <MeeshyAudioPlayRing
            media={audioElement}
            isPlaying={isPlaying}
            progress={fraction}
            fallbackDuration={totalSeconds}
            phase={meeshyAudioPlayRingPhaseOf({ failed: status === 'error', waiting, isPlaying })}
            size="large"
            inFullscreen
            surface="frosted"
            toggleLabel={translate(language, status === 'error' ? 'media.playback.failed' : isPlaying ? 'media.audio.pause' : 'media.audio.play')}
            progressLabel={translate(language, 'media.audio.position')}
            onToggle={playToggle}
            toggleData={PLAY_DATA}
          />
          <span className="grid place-items-center" style={{ height: RING_PX }}>
            <MeeshyGlassButton
              label={translate(language, 'media.audio.skip_forward')}
              glyph={<span className="text-mini font-bold tabular-nums">+{SEEK_STEP_SECONDS}</span>}
              size={SKIP_DISC_PX}
              onPress={() => seek(Math.min(totalSeconds, position + SEEK_STEP_SECONDS))}
              data={{ 'data-viewer-audio-skip': 'forward' }}
            />
          </span>
          <span aria-hidden="true" />
        </div>
        {status === 'error' ? (
          <p role="status" data-viewer-audio-failed="" className="text-center text-mini font-semibold">
            {translate(language, 'media.playback.failed')}
          </p>
        ) : null}

        <VoiceOriginLine track={track} author={author} isPlaying={isPlaying} language={language} className="text-center font-semibold" />

        {hasTranscript ? (
          <p
            data-viewer-audio-transcript
            className="overflow-y-auto text-body"
            style={{ maxHeight: TRANSCRIPT_MAX_PX }}
            onClick={contain}
            onKeyDown={onTranscriptKey}
            {...(described.language !== '' ? { lang: described.language } : {})}
          >
            {segments === undefined
              ? described.text
              : segments.map((segment, index) => (
                  <Fragment key={`${segment.startMs}-${index}`}>
                    <span
                      data-karaoke={karaokeTone(index, activeSegment)}
                      tabIndex={index === tabStop ? 0 : -1}
                      onFocus={() => setRovingIndex(index)}
                      className="cursor-pointer transition-[color,opacity]"
                      style={{ ...KARAOKE_STYLE[karaokeTone(index, activeSegment)], transitionDuration: `${KARAOKE_TONE_MS}ms` }}
                      onClick={() => {
                        const target = segmentSeekTarget(segments, index);
                        if (target !== null) seek(target);
                      }}
                    >
                      {segment.text}
                    </span>
                    {index < segments.length - 1 ? ' ' : null}
                  </Fragment>
                ))}
          </p>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <p data-viewer-audio-transcript-empty className="text-center text-mini opacity-60">
              {translate(language, 'media.audio.transcript_empty')}
            </p>
            {onDemand.canTranscribe ? <TranscribeAction language={language} busy={onDemand.transcribing} onTranscribe={onDemand.transcribe} /> : null}
          </div>
        )}

        {translation !== undefined ? (
          <div data-viewer-audio-translation className="flex justify-center" onClick={contain} onPointerDown={contain} onKeyDown={containKeys}>
            {translation}
          </div>
        ) : versions.length > 1 ? (
          <div
            role="group"
            aria-label={translate(language, 'media.audio.languages')}
            className="flex flex-wrap justify-center gap-2"
            onClick={contain}
            onPointerDown={contain}
            onKeyDown={containKeys}
          >
            {versions.map((code) => (
              <ViewerAudioChip key={code} lang={code} data-viewer-audio-language={code} aria-pressed={code === track.language} selected={code === track.language} onClick={() => listenIn(code)}>
                <span aria-hidden>{flag(code)}</span>
                <span>{spokenLanguageName(code)}</span>
              </ViewerAudioChip>
            ))}
          </div>
        ) : null}

        <OnDemandNotice language={language} notice={onDemand.notice} />
      </div>
    </div>
  );
}
