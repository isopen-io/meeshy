import '@/styles/top-band-audio.css';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentSrc } from '@/lib/api/media-url';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useLoudnessLevel } from '@/lib/media/loudness-level';
import { spectrumRestLevel } from '@/lib/talkie/talkie-spectrum';
import { useSpectrumReading } from '@/lib/talkie/use-spectrum-reading';
import { conversationPreviewStore } from '@/lib/notifications/conversation-preview';
import { useOptionalRoute } from '@/lib/router';
import {
  audioCarryStore,
  concealsMiniPlayer,
  dropCarriedAudio,
  frontConversationId,
  publishCarriedPlayback,
  withdrawCarriedPlayback,
  type CarriedAudio,
  type CarriedPlayback,
} from '@/lib/view/audio-carry';
import { requestAudioFullscreen } from '@/lib/view/audio-fullscreen-request';
import { audioPresentationOf, formatAudioRemaining, type AudioPresentation } from '@/lib/view/audio-kind-presentation';
import type { MediaCoordinator } from '@/lib/view/media-coordinator';
import { formatMediaTime } from '@/lib/view/media-transport';
import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { href, navigate } from '@/routes/route-table';
import { waveformOf } from '@/lib/view/voice-wave';

import { Glyph } from './glyph';
import { AudioRemainingCounter } from './kit/meeshy-audio-capsule';
import { MeeshyAudioPlayRing, meeshyAudioPlayRingPhaseOf } from './kit/meeshy-audio-play-ring';
import { MeeshyTalkieSpectrum } from './kit/meeshy-talkie-spectrum';

/**
 * LE MINI-LECTEUR (#9256) — miroir de `MiniAudioPlayerBar` iOS : l'aplat
 * indigo, le bouton lecture/pause, l'auteur et le temps, la barre de
 * progression, et « Fermer le lecteur ». Il reprend le vocal que le lecteur
 * plein écran jouait quand on l'a fermé (`audio-carry.ts`) — même piste, même
 * seconde, même vitesse — et rapporte l'écoute comme la page l'aurait fait.
 *
 * #9279 — c'est le MOTEUR du vocal confié : il publie sa lecture, et la bulle
 * du même vocal la reflète et la commande (`useCarriedPlayback`) au lieu
 * d'ouvrir un second son. Dans la conversation du vocal il s'EFFACE
 * (`concealed`) sans s'arrêter — la bulle y reprend la main, comme iOS. Le
 * toucher (hors lecture/pause et fermer) OUVRE LA CONVERSATION du vocal
 * (`onOpen`), comme `RootView.onMiniPlayerTap` → `navigateToConversationById` :
 * même geste, même effet ; la lecture continue, et l'effacement prend le relais.
 *
 * #9294 — la conversation s'ouvre SUR la bulle du vocal (`?message=`, le saut
 * de la citation), et l'aperçu tiré de la bannière l'efface comme le fil.
 *
 * Sa clé d'exclusivité n'est PAS l'id de la pièce (`claimKey`) : n'importe
 * quel autre média qui joue le met en pause, comme le coordinateur iOS qui
 * n'a qu'un moteur. Arrivé au bout, il se retire.
 */
export type MiniAudioPlayerProps = {
  readonly carried: CarriedAudio;
  readonly onClose: () => void;
  /** Ouvrir la conversation du vocal — absent hors conversation : le corps n'est alors pas un bouton. */
  readonly onOpen?: () => void;
  /** Rouvrir le plein écran du vocal (#21529) — fourni par l'hôte ; absent : le pourcentage est un texte. */
  readonly onExpand?: () => void;
  /** Dans la conversation du vocal : rien à l'écran, la lecture continue. */
  readonly concealed?: boolean;
  /** INJECTABLES pour les témoins — le coordinateur et `apiDeps` de l'application par défaut. */
  readonly coordinator?: MediaCoordinator;
  readonly deps?: ConversationsDeps;
};

const TOGGLE_DATA = { 'data-mini-audio-toggle': '' } as const;

const nowPlayingTitle = (presentation: AudioPresentation, sender: string | null, fallback: string): string =>
  (presentation.track === 'progress' ? presentation.fileName : null) ?? sender ?? presentation.fileName ?? fallback;

const EXPAND_DATA = { 'data-mini-audio-expand': '' } as const;

export function MiniAudioPlayer({ carried, onClose, onOpen, onExpand, concealed = false, coordinator, deps }: MiniAudioPlayerProps) {
  const language = currentInterfaceLanguage();
  const { attachment } = carried;
  const playback = useMediaPlayback({
    attachmentId: attachment.id,
    claimKey: `carry:${attachment.id}`,
    tracksTime: true,
    ...(coordinator !== undefined ? { coordinator } : {}),
    report: {
      kind: 'listened',
      language: carried.trackLanguage,
      resume: { positionMs: carried.positionMs, complete: false, handedOff: true },
      ...(attachment.duration !== undefined ? { durationMs: attachment.duration } : {}),
      ...(deps !== undefined ? { deps } : {}),
    },
  });
  const { status, progress, position, duration, rate, toggle, bind, seek, setRate, buffering: waiting } = playback;
  const isPlaying = status === 'playing';
  const isFailed = status === 'error';

  const startRef = useRef({ toggle, setRate });
  useEffect(() => {
    startRef.current.setRate(carried.rate);
    startRef.current.toggle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status === 'idle' && progress === 1) onClose();
  }, [status, progress, onClose]);

  const [element, setElement] = useState<HTMLMediaElement | null>(null);
  const bindAudio = useCallback(
    (next: HTMLAudioElement | null) => {
      bind(next);
      setElement(next);
    },
    [bind],
  );
  const trackSrc = carried.trackUrl === '' ? '' : attachmentSrc(carried.trackUrl);
  const presentation = audioPresentationOf(attachment);
  const loudness = useLoudnessLevel({ element, lufs: attachment.loudnessLufs, playsOriginal: carried.trackUrl === attachment.fileUrl, src: trackSrc, wantsAnalyser: presentation.track === 'spectrum' });
  const waves = useMemo(() => waveformOf(attachment), [attachment]);
  const spectrum = useSpectrumReading({ element, samples: waves, active: presentation.track === 'spectrum' });
  const playToggle = (): void => {
    spectrum.prime();
    toggle();
  };

  /* La télécommande de la bulle : des verbes STABLES, qui appellent toujours la
     dernière commande (`toggle` change d'identité avec l'état). */
  const controlsRef = useRef({ toggle, seek, setRate });
  controlsRef.current = { toggle, seek, setRate };
  const remote = useMemo(
    () => ({
      toggle: () => controlsRef.current.toggle(),
      seek: (seconds: number) => controlsRef.current.seek(seconds),
      setRate: (next: number) => controlsRef.current.setRate(next),
    }),
    [],
  );
  const totalSeconds = duration > 0 ? duration : (attachment.duration ?? 0) / 1000;
  useEffect(() => {
    const live: CarriedPlayback = { attachmentId: attachment.id, trackLanguage: carried.trackLanguage, status, progress, position, duration: totalSeconds, rate, element, ...remote };
    publishCarriedPlayback(live);
  }, [attachment.id, status, progress, position, totalSeconds, rate, element, remote]);
  useEffect(() => () => withdrawCarriedPlayback(remote.toggle), [remote]);

  const title = nowPlayingTitle(presentation, carried.title, translate(language, 'media.audio.mini.title'));
  const time: NowPlayingTime =
    presentation.track === 'progress'
      ? { kind: 'remaining', node: <AudioRemainingCounter media={element} isPlaying={isPlaying} restingSeconds={totalSeconds} restingFraction={0} data={TIME_DATA} className="truncate text-caption opacity-70" /> }
      : presentation.track === 'spectrum'
        ? { kind: 'spectrum', position, spectrum: <MeeshyTalkieSpectrum reading={spectrum} playing={isPlaying && !waiting} restLevel={spectrumRestLevel({ samples: waves, fraction: progress })} bar={MINI_BAR} data={SPECTRUM_DATA} /> }
        : { kind: 'elapsed', position };

  const close = (): void => {
    if (isPlaying) toggle();
    onClose();
  };

  return (
    <div className={concealed ? 'hidden' : 'pointer-events-none flex w-full justify-center'} hidden={concealed} {...(concealed ? { 'data-mini-audio-concealed': '' } : {})}>
      <div
        role="region"
        aria-label={translate(language, 'media.audio.mini.label')}
        data-mini-audio-player={attachment.id}
        data-mini-audio-status={status}
        className={BAR_CLASS}
        style={BAR_STYLE}
      >
        <audio
          key={loudness.remountKey}
          ref={bindAudio}
          preload="auto"
          data-np-attachment={attachment.id}
          data-mini-audio-track={carried.trackLanguage}
          className="hidden"
          {...loudness.attributes}
          {...(trackSrc === '' ? {} : { src: trackSrc })}
        />
        <span className={RING_SLOT_CLASS}>
          <MeeshyAudioPlayRing
            media={element}
            isPlaying={isPlaying}
            progress={progress}
            fallbackDuration={totalSeconds}
            phase={meeshyAudioPlayRingPhaseOf({ failed: isFailed, waiting, isPlaying })}
            size="compact"
            surface="ink"
            tint="var(--ios-on-brand)"
            toggleLabel={translate(language, isFailed ? 'media.playback.failed' : isPlaying ? 'media.audio.pause' : 'media.audio.play')}
            progressLabel={translate(language, 'media.audio.position')}
            onToggle={playToggle}
            toggleData={TOGGLE_DATA}
            {...(onExpand !== undefined ? { onExpand, expandLabel: translate(language, 'media.viewer.open_fullscreen'), percentData: EXPAND_DATA } : {})}
          />
        </span>
        {onOpen !== undefined ? (
          <button
            type="button"
            data-mini-audio-open
            aria-label={`${title} — ${translate(language, 'call.conversation.open')}`}
            className="grid min-h-11 min-w-0 flex-1 rounded-chip text-start leading-tight transition-opacity active:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={OPEN_STYLE}
            onClick={onOpen}
          >
            <NowPlaying title={title} time={time} />
          </button>
        ) : (
          <span className="grid min-h-11 min-w-0 flex-1 content-center leading-tight">
            <NowPlaying title={title} time={time} />
          </span>
        )}
        <button
          type="button"
          data-mini-audio-close
          aria-label={translate(language, 'media.audio.mini.close')}
          className="btn-press grid size-11 shrink-0 place-items-center rounded-full"
          onClick={close}
        >
          <Glyph name="x" size={18} />
        </button>
      </div>
    </div>
  );
}

const BAR_CLASS = 'pointer-events-auto flex w-full items-center gap-2 rounded-chip pb-1 pe-1 ps-1 pt-2.5 shadow-lg';
const BAR_STYLE = { maxWidth: 420, backgroundColor: 'var(--ios-indigo-600)', color: 'var(--ios-on-brand)' } as const;
const RING_SLOT_CLASS = '-mt-3 grid shrink-0 place-items-center ps-1.5';
const OPEN_STYLE = { outlineColor: 'var(--ios-on-brand)', transitionDuration: 'var(--motion-reduced-duration)', transitionTimingFunction: 'var(--motion-reduced)' } as const;

type LastHeard = { readonly progress: number; readonly position: number; readonly duration: number };

const TIME_DATA = { 'data-mini-audio-time': '' } as const;
const SPECTRUM_DATA = { 'data-mini-audio-spectrum': '' } as const;
const MINI_BAR = { width: 2.5, gap: 2 } as const;

function leavingTime(presentation: AudioPresentation, heard: LastHeard): NowPlayingTime {
  if (presentation.track === 'spectrum') return { kind: 'spectrum', position: heard.position, spectrum: null };
  if (presentation.track !== 'progress') return { kind: 'elapsed', position: heard.position };
  return { kind: 'remaining', node: <span data-mini-audio-time className="truncate text-caption tabular-nums opacity-70">{formatAudioRemaining({ total: heard.duration, position: heard.position })}</span> };
}

function LeavingBar({ title, heard, presentation }: { readonly title: string | null; readonly heard: LastHeard; readonly presentation: AudioPresentation }) {
  return (
    <div className="pointer-events-none flex w-full justify-center">
      <div data-mini-audio-leaving className={BAR_CLASS} style={BAR_STYLE}>
        <span className={RING_SLOT_CLASS}>
          <MeeshyAudioPlayRing media={null} isPlaying={false} progress={heard.progress} size="compact" surface="ink" tint="var(--ios-on-brand)" toggleLabel="" progressLabel="" />
        </span>
        <span className="grid min-h-11 min-w-0 flex-1 content-center leading-tight">
          <NowPlaying title={nowPlayingTitle(presentation, title, translate(currentInterfaceLanguage(), 'media.audio.mini.title'))} time={leavingTime(presentation, heard)} />
        </span>
        <span data-mini-audio-leaving-close className="grid size-11 shrink-0 place-items-center">
          <Glyph name="x" size={18} />
        </span>
      </div>
    </div>
  );
}

type NowPlayingTime =
  | { readonly kind: 'elapsed'; readonly position: number }
  | { readonly kind: 'remaining'; readonly node: ReactNode }
  | { readonly kind: 'spectrum'; readonly position: number; readonly spectrum: ReactNode };

function ElapsedTime({ position }: { readonly position: number }) {
  return (
    <span data-mini-audio-time className="truncate text-caption tabular-nums opacity-70">
      {formatMediaTime(position)}
    </span>
  );
}

function NowPlaying({ title, time }: { readonly title: string; readonly time: NowPlayingTime }) {
  return (
    <>
      <span data-mini-audio-title className="truncate text-check font-semibold">
        {title}
      </span>
      {time.kind === 'remaining' ? (
        time.node
      ) : time.kind === 'spectrum' ? (
        <span className="flex min-w-0 items-center gap-2">
          <ElapsedTime position={time.position} />
          <span data-mini-audio-spectrum-slot="" className="block h-4 w-12 shrink-0 opacity-80">{time.spectrum}</span>
        </span>
      ) : (
        <ElapsedTime position={time.position} />
      )}
    </>
  );
}

/** L'HÔTE, monté par la coquille tant qu'une piste est confiée — la clé `serial` remonte le lecteur à chaque reprise. */
export default function MiniAudioPlayerHost() {
  const carried = useStore(audioCarryStore, (state) => state.carried);
  const serial = useStore(audioCarryStore, (state) => state.serial);
  const previewConversationId = useStore(conversationPreviewStore, (state) => state.conversationId);
  const route = useOptionalRoute();
  const last = useRef(carried);
  const heard = useRef<LastHeard>({ progress: 0, position: 0, duration: 0 });
  useEffect(
    () =>
      audioCarryStore.subscribe((state) => {
        if (state.live !== null) heard.current = { progress: state.live.progress, position: state.live.position, duration: state.live.duration };
        else if (state.carried !== null) heard.current = { progress: 0, position: Math.floor(state.carried.positionMs / 1000), duration: (state.carried.attachment.duration ?? 0) / 1000 };
      }),
    [],
  );
  const openConversationId = frontConversationId({
    previewConversationId,
    routeConversationId: route?.key === 'thread' ? (route.params.conversation ?? null) : null,
  });
  if (carried !== null) last.current = carried;
  if (carried === null) {
    const left = last.current;
    return left === null || concealsMiniPlayer({ carried: left, openConversationId }) ? null : <LeavingBar title={left.title} heard={heard.current} presentation={audioPresentationOf(left.attachment)} />;
  }
  const conversationId = carried.conversationId ?? null;
  const open = (id: string) => () => navigate(href('thread', { conversation: id }, { [THREAD_ANCHOR_PARAM]: carried.messageId ?? undefined }));
  return (
    <MiniAudioPlayer
      key={serial}
      carried={carried}
      concealed={concealsMiniPlayer({ carried, openConversationId })}
      onClose={dropCarriedAudio}
      {...(conversationId !== null
        ? {
            onOpen: open(conversationId),
            onExpand: () => {
              requestAudioFullscreen(carried.attachment.id);
              open(conversationId)();
            },
          }
        : {})}
    />
  );
}
