import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { useMediaLoadFailure } from '@/lib/media/media-failure';
import { useRememberSeenAttachment } from '@/lib/media/recent-media-scope';
import { useServedVideoSrc } from '@/lib/media/served-video';
import { showsPausedBadge, type StagePresentation } from '@/lib/view/media-stage';
import { infoDuration, lateralSeek, type LateralSeekJump } from '@/lib/view/media-transport';
import { useEffacingControl } from '@/lib/view/use-effacing-control';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { takeVideoHandoff } from '@/lib/view/video-handoff';

import { Glyph, GlyphSvg } from './glyph';
import { MEDIA_GLYPHS } from './glyphs-media';
import { MeeshyGlassButtonFace } from './kit/meeshy-glass-button';
import { MeeshyGlass } from './kit/meeshy-glass-tone';
import { MeeshyProgressRing } from './kit/meeshy-progress-ring';
import { MediaUnavailable } from './media-unavailable';
import { ViewerInfoLine } from './viewer-info-line';
import { viewerVideoMenu, type ViewerVideoMenuModel } from './viewer-video-menu';

/**
 * LA BARRE DE LECTURE EST UN CHUNK À PART (#6359) — elle ne sert qu'une
 * visionneuse ouverte sur une VIDÉO. Une visionneuse de photos, le cas
 * majoritaire, ne paie ni ses octets ni sa feuille (`budgets.json ›
 * on_demand_chunks.media_transport`). Le chunk se charge quand la page vidéo
 * active monte ses portails ; il porte la piste ET les deux contrôles du rail
 * (#9577), un seul téléchargement pour les deux.
 */
const loadTransport = () => import('./media-transport');
const MediaTransport = lazy(() => loadTransport().then((module) => ({ default: module.MediaTransport })));
const VideoRailControls = lazy(() => loadTransport().then((module) => ({ default: module.VideoRailControls })));

/* LA PAGE EST ELLE-MÊME UN CHUNK À LA DEMANDE (#9577) : sa barre part au
   téléchargement dès que ce module s'évalue, sans attendre le premier rendu
   — deux allers-retours en cascade deviendraient sinon le prix d'une vidéo. */
void loadTransport().catch(() => undefined);

/** Où la page vidéo ACTIVE pose ce qui lui appartient hors de la scène — trois places que la visionneuse lui remet. */
export type ViewerVideoSlots = {
  /** La barre de progression, sur toute la largeur, sous la scène. */
  readonly transport: HTMLElement | null;
  /** Le muet et « ⋯ », dans la colonne d'actions, sous « Composer ». */
  readonly rail: HTMLElement | null;
  /** La ligne d'informations « cotes · poids · durée ». */
  readonly info: HTMLElement | null;
};

/** Le tap de la scène, remis par la visionneuse : ses gardes se lisent AU TOUCHER, la bascule peut attendre. */
export type ViewerStageTap = {
  /** Ce toucher est-il un tap (ni fin d'appui long, ni fin de glissé) ? Consomme les gardes. */
  readonly allowed: () => boolean;
  readonly toggle: () => void;
};

/** La fenêtre du double tap : un tap latéral attend ce délai avant de basculer le plateau. */
export const LATERAL_TAP_DELAY_MS = 250;

/**
 * Un portail rend HORS de la scène, mais ses événements React remontent
 * l'arbre des COMPOSANTS jusqu'à elle : un clic y basculerait le plateau en
 * plein cadre (le chrome disparaîtrait sous le doigt qui règle le son), un
 * appui y armerait l'appui long, et Espace y déclencherait le raccourci
 * lecture/pause au lieu d'activer le bouton. Ces contrôles ne parlent qu'à la
 * vidéo.
 */
function OffStage({ children }: { readonly children: ReactNode }) {
  const stop = (event: { stopPropagation: () => void }): void => event.stopPropagation();
  return (
    <div
      className="contents"
      onClick={stop}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

/**
 * LA PAGE VIDÉO (#6221, #6359, #9577) — le média et le play/pause AU CENTRE ;
 * hors de la scène, par portails : la barre de progression (toute la largeur),
 * le muet et « ⋯ » (colonne d'actions) et la ligne d'informations, dont la
 * durée décompte pendant la lecture. Seule la page ACTIVE les monte — une
 * page voisine préchargée n'a rien à parcourir ni à commander.
 *
 * LA PAUSE S'EFFACE (#9577) une seconde après le début de la lecture : elle
 * ne cache plus ce qu'on regarde. Un toucher sur la scène la ramène et réarme
 * la seconde ; un toucher sur le bouton VISIBLE met en pause ; en pause, il
 * reste affiché. Effacé, le bouton reste dans le document, nommé et
 * focalisable : y arriver au clavier le ramène, et un lecteur d'écran
 * l'active sans le voir.
 *
 * DOUBLE TAP LATÉRAL (#6369, miroir `MediaStageSeek` du SDK) — un double tap
 * sur le tiers gauche de la scène recule de 10 s, sur le tiers droit avance
 * de 10 s. `lateralSeek` rend `null` au CENTRE (le tap simple y garde son
 * effet immédiat, comme sur une page voisine) et sur un média SANS DURÉE
 * (aucune collision possible avec le double tap de ZOOM d'une image, qui n'a
 * pas de durée) : rien d'autre à coordonner entre les deux gestes.
 */
export default function ViewerVideoPage({
  attachment,
  isActive,
  presentation,
  onToggleRef,
  onSeekRef,
  slots,
  showsFacts,
  language,
  stageTap,
  onMenuOpenChange,
  onMenuModel,
  centerYields = false,
}: {
  readonly attachment: Attachment;
  readonly isActive: boolean;
  readonly presentation: StagePresentation;
  readonly onToggleRef: (toggle: (() => void) | null) => void;
  /** Le saut de 10 s du double tap, remis au clavier de l'hôte : même pas, même pulsation, même butée. */
  readonly onSeekRef?: ((seek: ((zone: LateralSeekJump['zone']) => void) | null) => void) | undefined;
  readonly slots: ViewerVideoSlots;
  /** Les cotes et le poids de la ligne d'informations — avec un porteur seulement (règle du pied). */
  readonly showsFacts: boolean;
  readonly language: InterfaceLanguage;
  /** Absent ⇒ un tap latéral remonte à la scène tel quel. */
  readonly stageTap?: ViewerStageTap | undefined;
  /** Le menu « ⋯ » de la vidéo s'ouvre ou se ferme : l'hôte tient son chrome. */
  readonly onMenuOpenChange?: ((open: boolean) => void) | undefined;
  /** Présent ⇒ l'hôte rend le « ⋯ » unique de la colonne (plateau court) : la page lui remet ses entrées et ne rend que le muet. */
  readonly onMenuModel?: ((model: ViewerVideoMenuModel | null) => void) | undefined;
  /** Une ouverture du chrome (la traînée d'émojis d'un plateau court) passe sur le centre : le bouton s'efface, inerte. */
  readonly centerYields?: boolean | undefined;
}) {
  /** `report` (#7225, W6) — la visionneuse est l'écran où une vidéo se
   * REGARDE vraiment : c'est là que la reprise se voit et que la progression
   * doit remonter. Même verbe et mêmes champs que la tuile du fil
   * (`video-tile.tsx`) : `watched`, `lastWatchPositionMs`/`watchedComplete`. */
  const consumption = attachment.currentUserConsumption;
  /* LA POSITION CONFIÉE PAR LA TUILE DU FIL (#8234) — passer au plein écran
     pendant la lecture reprend à la même image ; elle prime sur la reprise
     SERVIE, plus ancienne qu'elle par construction. Lue UNE fois, au montage. */
  const [handedOffMs] = useState(() => takeVideoHandoff(attachment.id));
  const playback = useMediaPlayback({
    attachmentId: attachment.id,
    tracksTime: true,
    sharesMute: true,
    report: {
      kind: 'watched',
      ...(attachment.duration !== undefined ? { durationMs: attachment.duration } : {}),
      ...(handedOffMs !== null
        ? { resume: { positionMs: handedOffMs, complete: false } }
        : consumption != null
          ? { resume: { positionMs: consumption.lastWatchPositionMs, complete: consumption.watchedComplete } }
          : {}),
    },
  });
  const { status, toggle, bind } = playback;
  const playing = status === 'playing';
  const statusRef = useRef(status);
  statusRef.current = status;
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const { buffering } = playback;
  const { effaced, reveal } = useEffacingControl(isActive && playing && !buffering);
  const pausedOnEntry = presentation.kind === 'full' && presentation.pausedOnEntry;
  const [jump, setJump] = useState<{ readonly zone: LateralSeekJump['zone']; readonly count: number } | null>(null);
  const pendingTap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpedAt = useRef(0);
  useEffect(
    () => () => {
      if (pendingTap.current !== null) clearTimeout(pendingTap.current);
    },
    [],
  );

  const leapRef = useRef<((zone: LateralSeekJump['zone']) => void) | null>(null);
  useEffect(() => {
    if (isActive) {
      onToggleRef(() => toggleRef.current());
      onSeekRef?.((zone) => leapRef.current?.(zone));
      if (statusRef.current !== 'playing') toggleRef.current();
    } else {
      if (statusRef.current === 'playing') toggleRef.current();
      onToggleRef(null);
      onSeekRef?.(null);
    }
    return () => {
      onToggleRef(null);
      onSeekRef?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  /* L'APPUI LONG ENTRE EN PLEIN CADRE EN PAUSE (`pauseActiveVideo` d'iOS) : la
     pastille le dit, et rien ne relance la lecture à la place du lecteur. */
  useEffect(() => {
    if (isActive && pausedOnEntry && statusRef.current === 'playing') toggleRef.current();
  }, [isActive, pausedOnEntry]);

  const menuModelRef = useRef(onMenuModel);
  menuModelRef.current = onMenuModel;
  const lendsMenu = onMenuModel !== undefined && isActive;
  const { rate, pictureInPicture, setRate, togglePictureInPicture } = playback;
  useEffect(() => {
    if (!lendsMenu) return undefined;
    menuModelRef.current?.(viewerVideoMenu({ rate, pictureInPicture, setRate, togglePictureInPicture }, language));
    return () => menuModelRef.current?.(null);
  }, [lendsMenu, rate, pictureInPicture, setRate, togglePictureInPicture, language]);

  const posterUrl = attachment.thumbnailUrl !== undefined && attachment.thumbnailUrl !== '' ? attachmentSrc(attachment.thumbnailUrl) : undefined;
  const paused = showsPausedBadge(presentation, true, playing);
  const videoSrc = useServedVideoSrc(attachment);
  const failure = useMediaLoadFailure(videoSrc);
  const [element, setElement] = useState<HTMLMediaElement | null>(null);
  const bindElement = useCallback(
    (bound: HTMLMediaElement | null) => {
      bind(bound);
      setElement(bound);
    },
    [bind],
  );
  useRememberSeenAttachment({ element, attachmentId: attachment.id, src: attachment.fileUrl === '' ? '' : videoSrc, active: isActive });

  /* Une vidéo introuvable (#8141) dessine le MÊME état qu'une image : ni
     lecteur noir muet, ni chargement sans fin. */
  if (attachment.fileUrl === '' || failure.failed) {
    return (
      <div data-viewer-media-failed className="relative flex size-full items-center justify-center bg-media-backdrop">
        <MediaUnavailable language={language} {...(failure.retryable ? { onRetry: failure.retry } : {})} />
      </div>
    );
  }

  /* LES DEUX TIERS LATÉRAUX ATTENDENT LE SECOND TAP (`+Seek.swift` d'iOS) : le
     tap simple y bascule le plateau après la fenêtre du double tap, jamais
     deux fois pendant un saut ; un tap de plus dans la foulée d'un saut saute
     encore. Le centre garde son tap immédiat : `lateralSeek`
     y rend `null` et l'événement remonte à la scène tel quel. */
  const jumpOf = (event: ReactMouseEvent<HTMLDivElement>): LateralSeekJump | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    return lateralSeek({ x: event.clientX - rect.left, width: rect.width, position: playback.position, duration: playback.duration });
  };
  const dropPendingTap = (): boolean => {
    if (pendingTap.current === null) return false;
    clearTimeout(pendingTap.current);
    pendingTap.current = null;
    return true;
  };
  const leap = (target: LateralSeekJump): void => {
    jumpedAt.current = performance.now();
    playback.seek(target.to);
    impact('light');
    setJump((last) => ({ zone: target.zone, count: (last?.count ?? 0) + 1 }));
  };
  leapRef.current = (zone) => {
    const target = lateralSeek({ x: zone === 'backward' ? 0 : 1, width: 1, position: playback.position, duration: playback.duration });
    if (target !== null) leap(target);
  };
  const onLateralClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = jumpOf(event);
    if (target === null || stageTap === undefined) return;
    event.stopPropagation();
    if (dropPendingTap() || performance.now() - jumpedAt.current < LATERAL_TAP_DELAY_MS * 2) {
      leap(target);
      return;
    }
    if (!stageTap.allowed()) return;
    pendingTap.current = setTimeout(() => {
      pendingTap.current = null;
      stageTap.toggle();
    }, LATERAL_TAP_DELAY_MS);
  };
  const onLateralDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = jumpOf(event);
    if (target === null) return;
    event.stopPropagation();
    dropPendingTap();
    if (performance.now() - jumpedAt.current < LATERAL_TAP_DELAY_MS * 2) return;
    leap(target);
  };

  /* UN TOUCHER RAMÈNE LA PAUSE — le doigt posé, ou la souris qui bouge ; sans
     couper le geste, que la scène continue d'entendre (plateau, glissement). */
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && effaced) reveal();
  };

  const duration = infoDuration({ playing, position: playback.position, duration: playback.duration, durationMs: attachment.duration });

  return (
    <div
      className="relative flex size-full items-center justify-center bg-media-backdrop"
      style={{ touchAction: 'none' }}
      {...(isActive ? { onClick: onLateralClick, onDoubleClick: onLateralDoubleClick, onPointerDown: reveal, onPointerMove } : {})}
    >
      <video
        key={`${videoSrc}:${failure.attempt}`}
        ref={bindElement}
        playsInline
        preload="auto"
        {...(posterUrl !== undefined ? { poster: posterUrl } : {})}
        src={videoSrc}
        onError={failure.onError}
        className="media-viewer-media size-full"
      />
      {paused ? (
        <MeeshyGlass as="span" data-viewer-paused-badge="" className="media-viewer-paused-badge">
          <GlyphSvg glyph={MEDIA_GLYPHS.pause} size={14} />
          {translate(language, 'media.video.paused')}
        </MeeshyGlass>
      ) : null}
      {jump === null ? null : (
        <span key={jump.count} data-viewer-seek-pulse={jump.zone} aria-hidden="true" className="media-viewer-seek-pulse">
          <Glyph name="caretLeft" size={24} />
          <Glyph name="caretLeft" size={24} />
        </span>
      )}
      {isActive && buffering ? (
        <span data-buffering="" className="media-viewer-buffering">
          <MeeshyProgressRing progress={null} label={null} diameter={76} />
        </span>
      ) : null}
      {isActive ? (
        <button
          type="button"
          data-viewer-center-toggle=""
          data-effaced={effaced || paused || centerYields ? 'true' : 'false'}
          {...(centerYields ? { inert: true } : {})}
          aria-label={translate(language, playing ? 'media.video.pause' : 'media.video.play')}
          className="media-viewer-center-toggle"
          onClick={(event) => {
            event.stopPropagation();
            impact('light');
            toggle();
          }}
          onFocus={reveal}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === ' ') event.stopPropagation();
          }}
        >
          <MeeshyGlassButtonFace
            size={64}
            tint="accent"
            glyph={
              <span key={playing ? 'pause' : 'play'} className="media-viewer-center-glyph">
                {playing ? <GlyphSvg glyph={MEDIA_GLYPHS.pause} size={28} /> : <Glyph name="fillPlay" size={28} />}
              </span>
            }
          />
        </button>
      ) : null}
      {isActive && slots.transport !== null
        ? createPortal(
            <OffStage>
              <Suspense fallback={null}>
                <MediaTransport playback={playback} language={language} />
              </Suspense>
            </OffStage>,
            slots.transport,
          )
        : null}
      {isActive && slots.rail !== null
        ? createPortal(
            <OffStage>
              <Suspense fallback={null}>
                <VideoRailControls playback={playback} language={language} onMenuOpenChange={onMenuOpenChange} menu={onMenuModel === undefined ? viewerVideoMenu(playback, language) : null} />
              </Suspense>
            </OffStage>,
            slots.rail,
          )
        : null}
      {isActive && slots.info !== null
        ? createPortal(
            <OffStage>
              <ViewerInfoLine attachment={attachment} facts={showsFacts} duration={duration} language={language} />
            </OffStage>,
            slots.info,
          )
        : null}
    </div>
  );
}
