import { formatPreviewFileSize } from '@meeshy/shared/utils/conversation-preview-strings';
import { useCallback, useRef, useState } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useAutoDownload } from '@/lib/media/use-auto-download';
import { firstFrameSrc, localAwarePreload } from '@/lib/media/local-media';
import { useRememberSeenAttachment } from '@/lib/media/recent-media-scope';
import { useHeldVideo } from '@/lib/media/use-held-video';
import { useServedVideoSrc } from '@/lib/media/served-video';
import { PIECE_RATIO_ATTRIBUTE, pieceAspectRatio } from '@/lib/view/message-preview';
import {
  DURATION_BADGE_OPACITY,
  PLAY_DIAMETER_MULTI,
  PLAY_DIAMETER_SOLO,
  soloVideoSlot,
  videoDurationLabel,
} from '@/lib/view/media-grid-layout';
import { useMediaPlayback } from '@/lib/view/use-media-playback';
import { handOffVideoPosition } from '@/lib/view/video-handoff';

import '@/styles/kit-motion.css';
import '@/styles/video-tile.css';

import { AttachmentReactionBadge } from './attachment-reaction-badge';
import { Glyph, GlyphSvg } from './glyph';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyProgressRing } from './kit/meeshy-progress-ring';
import { MEDIA_GLYPHS } from './glyphs-media';
import { MEDIA_TRANSPORT_GLYPHS } from './glyphs-media-transport';
import { THREAD_STATES_GLYPHS } from './glyphs-thread-states';
import { PieceTransfer, type TransferPlacement } from './transfer-badge';

/** `duration` en MILLISECONDES (même convention que `VoiceAttachment`) → `m:ss`. */
const durationLabelOf = (durationMs: number | undefined): string | undefined =>
  durationMs === undefined ? undefined : videoDurationLabel(durationMs);

/**
 * LE REPLI D'UNE PIÈCE VIDÉO SANS FICHIER (#6193, déménagé ici #6221 étape 4)
 * — la LECTURE (poster, `<video>`, plein écran) est désormais ASSURÉE par
 * `VideoTile` ; ce widget reste le repli D-42 pour une pièce SANS `fileUrl`
 * (fixture legacy, ou une pièce dont l'upload a échoué avant l'URL).
 */
export function VideoFallback({ attachment }: { readonly attachment: Attachment }) {
  const duration = durationLabelOf(attachment.duration);

  return (
    <div className="flex items-center gap-2 py-1" data-attachment={attachment.id} data-video-fallback>
      <GlyphSvg glyph={THREAD_STATES_GLYPHS.videoCamera} size={24} />
      <span className="min-w-0 flex-1 truncate text-title">
        {attachment.originalName !== '' ? attachment.originalName : translate(currentInterfaceLanguage(), 'media.video.fallbackName')}
      </span>
      <span className="shrink-0 text-time opacity-70 tabular-nums">
        {duration ?? formatPreviewFileSize(currentInterfaceLanguage(), attachment.fileSize)}
      </span>
    </div>
  );
}

/** Le ratio INTRINSÈQUE d'une pièce, ou `undefined` — `soloVideoSlot` sait déjà replier sur 16/9. */
const intrinsicRatio = (attachment: Attachment): number | undefined =>
  attachment.width !== undefined && attachment.height !== undefined && attachment.height > 0
    ? attachment.width / attachment.height
    : undefined;

/**
 * Les deux contrôles de tête (plein écran, son) sont le bouton de verre du kit
 * en 36, la plus petite face que tiennent les trois miroirs ; le kit porte la
 * cible à 44 (#21550, décision porteur du 2026-12-22, qui préfère la face du
 * kit aux `28 × 28` du `topBar` iOS de `MeeshyVideoPlayer+Controls.swift`).
 */
const HEAD_CONTROL_SIZE = 36;
const HEAD_GLYPH_PX = 16;

/**
 * `VideoTile` (#6221, #8234) — LA VIDÉO REÇUE DANS LE FIL, miroir de
 * `MeeshyVideoPlayer(.inline, controls: .inlineMinimal, surfaceTapExpands:
 * true)` (#8231, directive porteur du 2026-09-27, amendée : « il faut
 * permettre de jouer en inline mais avec peu de contrôleurs : son,
 * pause/play et plein écran »).
 *
 * UN GESTE, UN EFFET :
 *  - toucher la SURFACE (hors contrôles) ouvre le plein écran DIRECTEMENT,
 *    avant comme pendant la lecture. Pendant la lecture, la tuile se met en
 *    pause et CONFIE sa position à la visionneuse (`handOffVideoPosition`),
 *    qui reprend à la même image. La surface est un `<button>` : Entrée et
 *    Espace l'activent nativement ;
 *  - le bouton ▶︎ lit DANS LE FIL. Une fois la lecture partie, EXACTEMENT trois
 *    contrôles : pause/lecture au centre, plein écran au bord de DÉBUT et son
 *    au bord de FIN (#9575, miroir `_InlineOverlayControls.topBar`). Ni
 *    barre, ni temps, ni vitesse, ni image dans l'image : c'est la visionneuse
 *    qui les porte. Les contrôles ne se masquent pas — toucher la surface
 *    ouvre le plein écran, il ne pourrait plus les faire revenir.
 *
 * La tuile reste un `<div>` : la surface et les contrôles sont des boutons
 * VOISINS, jamais imbriqués.
 *
 * `solo` NE CHOISIT PLUS SEULEMENT UN DIAMÈTRE : IL DÉCIDE QUI DIMENSIONNE
 * (#7016). En GRILLE, la case est déjà dimensionnée par la loi de la grille
 * (`mediaGridPlan`, #25144) et la tuile la remplit (`size-full`) ; SEULE, aucun porteur ne lui donnait de
 * hauteur — `size-full` contre un parent en hauteur `auto` se résout en `auto`
 * → contenu → **ZÉRO**, et tous les enfants étant `absolute inset-0`, la vidéo
 * disparaissait purement et simplement (mesuré : 246 × 0 en Focal, 119 × 0 en
 * Bulles). La loi qui la dimensionne — `soloVideoSlot`, miroir de
 * `FocalMediaGridLayout.soloVideoSlot` — existait, testée et gardée par le
 * gate de cotes, sans AUCUN site d'appel.
 *
 * C'est ICI qu'elle s'applique, et pas chez l'hôte : `VideoTile` est le seul à
 * savoir qu'un `fileUrl` vide le fait retomber sur `VideoFallback` — une
 * RANGÉE de texte, que boucler dans une boîte 300 × 168,75 déformerait. Une
 * boîte posée par `MediaGrid` ne pourrait pas le savoir sans recopier ce
 * prédicat.
 *
 * `width` + `aspectRatio` + `maxWidth: 100 %` — exactement la recette
 * d'`ImageTile` : la hauteur DESCEND avec la largeur quand le porteur est plus
 * étroit que 300 px (le cas nominal de la bulle, 253,4 px à 390 px), là où un
 * `height` figé écraserait l'image. Le PLAFOND de hauteur que `soloVideoSlot`
 * applique (1,6 × la largeur, pour qu'un portrait 9:16 ne mange pas l'écran)
 * voyage dans le ratio : il est déjà mordu au moment où la loi rend son couple.
 */
export function VideoTile({
  attachment,
  solo,
  onExpand,
  transfer,
}: {
  readonly attachment: Attachment;
  readonly solo: boolean;
  readonly onExpand: () => void;
  /** OÙ se lit l'envoi / l'enregistrement de cette vidéo (#25141) — la grille pose le sien sur ses cases. */
  readonly transfer?: TransferPlacement;
}) {
  /**
   * `report` (#7225, W6) — LA VIDÉO AUSSI reprend et rapporte : le lot est
   * nommé « un audio OU UNE VIDÉO reprend là où on l'avait laissé », et le
   * verbe du wire pour une vidéo est `watched` (`AttachmentStatusBodySchema`,
   * `services/gateway/src/validation/messages-schemas.ts:212-251`), servi par
   * `lastWatchPositionMs`/`watchedComplete` — JAMAIS les champs audio, qui
   * vivent à côté d'eux sur le même objet.
   */
  const consumption = attachment.currentUserConsumption;
  const servedPoster = attachment.thumbnailUrl !== undefined && attachment.thumbnailUrl !== '' ? attachmentSrc(attachment.thumbnailUrl) : undefined;
  /* La position au moment d'ouvrir le plein écran se lit sur l'ÉLÉMENT : le
     moteur ne la suit pas hors visionneuse (`tracksTime`), et la tuile n'a pas
     à se re-rendre chaque seconde pour un chiffre qu'elle ne montre pas. Un
     `ref` STABLE : un rappel neuf à chaque rendu délierait puis relierait
     l'élément, et `bind(null)` ramène la lecture à `idle`. */
  const elementRef = useRef<HTMLMediaElement | null>(null);
  /* La fin de l'envoi garde le lecteur, son image et sa lecture (#25951). */
  const { held, release } = useHeldVideo({ id: attachment.id, fileUrl: attachment.fileUrl, poster: servedPoster, element: elementRef });
  const { status, muted, buffering, toggle, setMuted, bind } = useMediaPlayback({
    attachmentId: held?.playerId ?? attachment.id,
    sharesMute: true,
    report: {
      ...(held === null ? {} : { attachmentId: attachment.id }),
      kind: 'watched',
      ...(attachment.duration !== undefined ? { durationMs: attachment.duration } : {}),
      ...(consumption != null
        ? { resume: { positionMs: consumption.lastWatchPositionMs, complete: consumption.watchedComplete } }
        : {}),
    },
  });
  const [element, setElement] = useState<HTMLMediaElement | null>(null);
  const bindElement = useCallback(
    (bound: HTMLMediaElement | null) => {
      elementRef.current = bound;
      bind(bound);
      setElement(bound);
    },
    [bind],
  );
  /* Vue, une vidéo de message se relit hors ligne — si la bulle la déclare standard (#12052). */
  const servedSrc = useServedVideoSrc(attachment);
  const videoSrc = firstFrameSrc(held?.src ?? servedSrc);
  /* Sous 100 Ko, la vidéo arrive avec la bulle, hors ligne excepté (#14639) ; au-delà, la
     politique de l'appareil décide (#6333) ; des octets locaux (un envoi en attente, #15111)
     chargent toujours leur première image. */
  const preload = localAwarePreload(videoSrc, useAutoDownload('video', attachment.fileSize) ? 'auto' : 'none');
  useRememberSeenAttachment({ element, attachmentId: attachment.id, src: servedSrc, active: held === null });
  /* La durée d'une vidéo pas encore servie se lit sur l'élément (#15111). */
  const [probedMs, setProbedMs] = useState<number | undefined>(undefined);
  const onMetadata = useCallback((event: { readonly currentTarget: HTMLMediaElement }) => {
    const seconds = event.currentTarget.duration;
    if (Number.isFinite(seconds) && seconds > 0) setProbedMs(Math.round(seconds * 1000));
  }, []);

  if (attachment.fileUrl === '') return <VideoFallback attachment={attachment} />;

  const diameter = solo ? PLAY_DIAMETER_SOLO : PLAY_DIAMETER_MULTI;
  const slot = solo ? soloVideoSlot(intrinsicRatio(attachment)) : undefined;
  const durationLabel = durationLabelOf(attachment.duration ?? probedMs);
  const isPlaying = status === 'playing';
  const isError = status === 'error';
  /* La lecture est PARTIE dès le premier ▶︎ : les trois contrôles restent
     ensuite, en pause comme en lecture. Au repos, le poster et son ▶︎ seuls. */
  const started = status === 'playing' || status === 'paused';
  const language = currentInterfaceLanguage();
  const posterUrl = held === null ? servedPoster : held.poster;

  const expand = (): void => {
    const element = elementRef.current;
    if (started && element !== null) {
      handOffVideoPosition({ attachmentId: attachment.id, positionMs: Math.round(element.currentTime * 1000) });
    }
    if (isPlaying) toggle();
    onExpand();
  };

  return (
    <div
      data-attachment={attachment.id}
      data-video-status={status}
      /* `data-media-tile` (#6169) — la tuile occupe une CASE de la grille au
         même titre qu'`ImageTile`/`GridCellImage` ; ses gestes vivent dans ses
         boutons (#8234). */
      data-media-tile
      {...{ [PIECE_RATIO_ATTRIBUTE]: pieceAspectRatio(attachment) }}
      className={
        slot === undefined
          ? 'relative size-full overflow-hidden bg-media-backdrop'
          : 'relative overflow-hidden rounded-media bg-media-backdrop'
      }
      {...(slot !== undefined
        ? { style: { width: slot.width, maxWidth: '100%', aspectRatio: `${slot.width} / ${slot.height}` } }
        : {})}
    >
      {/* `key={videoSrc}` (même dispositif que `VoiceAttachment`) —
          une source qui change REMONTE l'élément, jamais une réutilisation
          silencieuse d'un `<video>` déjà lié à une autre piste. La fin de
          l'envoi n'est pas une autre piste : `useHeldVideo`. */}
      <video
        key={videoSrc}
        ref={bindElement}
        preload={preload}
        onLoadedMetadata={onMetadata}
        onError={release}
        playsInline
        {...(posterUrl !== undefined ? { poster: posterUrl } : {})}
        src={videoSrc}
        className="absolute inset-0 size-full object-cover"
      />

      {/* LA SURFACE (#8234) — tout ce qui n'est pas un contrôle ouvre le plein
          écran. Posée SOUS les contrôles, qui la recouvrent là où ils sont. Une
          fois la lecture partie, le bouton du coin porte seul le nom et le
          focus : la surface reste une cible au doigt et à la souris (#21530). */}
      <button
        type="button"
        data-video-surface
        onClick={expand}
        {...(started ? { tabIndex: -1, 'aria-hidden': true } : { 'aria-label': translate(language, 'media.viewer.open_fullscreen') })}
        className="absolute inset-0 size-full"
      />

      {buffering ? (
        <span data-video-buffering="" className="pointer-events-none absolute inset-0 m-auto grid place-items-center" style={{ width: diameter + 12, height: diameter + 12 }}>
          <MeeshyProgressRing progress={null} label={null} diameter={diameter + 12} />
        </span>
      ) : null}

      {isError ? null : (
        <button
          type="button"
          data-video-control="play-pause"
          data-play-diameter={diameter}
          onClick={toggle}
          aria-label={translate(language, isPlaying ? 'media.video.pause' : 'media.video.play')}
          className="video-tile-play tap-target-34 absolute inset-0 m-auto grid place-items-center rounded-full"
          style={{
            width: diameter,
            height: diameter,
            backgroundColor: 'color-mix(in srgb, var(--accent) 85%, transparent)',
          }}
        >
          {isPlaying ? (
            <GlyphSvg glyph={MEDIA_GLYPHS.pause} size={diameter * 0.32} className="text-on-media" />
          ) : (
            <Glyph name="fillPlay" size={diameter * 0.34} className="text-on-media" />
          )}
        </button>
      )}

      {started ? (
        <>
          <span data-video-head="" className="video-tile-head absolute start-1.5 top-1.5">
            <MeeshyGlassButton
              label={translate(language, 'media.viewer.open_fullscreen')}
              size={HEAD_CONTROL_SIZE}
              tone="deep"
              onPress={expand}
              data={{ 'data-video-control': 'expand', 'data-video-edge': 'start' }}
              glyph={<GlyphSvg glyph={MEDIA_GLYPHS.arrowsOutSimple} size={HEAD_GLYPH_PX} />}
            />
          </span>
          <span data-video-head="" className="video-tile-head absolute end-1.5 top-1.5">
            <MeeshyGlassButton
              label={translate(language, muted ? 'media.video.unmute' : 'media.video.mute')}
              size={HEAD_CONTROL_SIZE}
              tone="deep"
              onPress={() => setMuted(!muted)}
              data={{ 'data-video-control': 'mute', 'data-video-edge': 'end' }}
              glyph={<GlyphSvg glyph={muted ? MEDIA_TRANSPORT_GLYPHS.speakerSlash : MEDIA_TRANSPORT_GLYPHS.speakerHigh} size={HEAD_GLYPH_PX} />}
            />
          </span>
        </>
      ) : durationLabel !== undefined ? (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-1.5 end-1.5 rounded-full px-1.5 py-0.5 text-mini font-medium text-on-media tabular-nums"
          style={{ backgroundColor: `color-mix(in srgb, var(--color-media-backdrop) ${Math.round(DURATION_BADGE_OPACITY * 100)}%, transparent)` }}
        >
          {durationLabel}
        </span>
      ) : null}

      <AttachmentReactionBadge attachment={attachment} />
      {transfer === undefined ? null : <PieceTransfer attachmentId={attachment.id} placement={transfer} />}

      {isError ? (
        <div
          data-video-error-band
          className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-scrim-strong py-1"
        >
          <button
            type="button"
            onClick={toggle}
            className="btn-press text-mini text-on-media underline"
            style={{ minHeight: 44 }}
          >
            {translate(language, 'media.playback.failed')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
