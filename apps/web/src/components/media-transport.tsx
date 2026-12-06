import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatMediaTime, keyboardSeekTarget, seekFraction } from '@/lib/view/media-transport';
import type { MediaPlayback } from '@/lib/view/use-media-playback';

import '@/styles/kit-motion.css';
import '@/styles/media-transport.css';

import { GlyphSvg } from './glyph';
import { MEDIA_TRANSPORT_GLYPHS } from './glyphs-media-transport';
import { MeeshyGlass } from './kit/meeshy-glass-tone';
import { ViewerActionButton } from './viewer-chrome';
import { ViewerMenu } from './viewer-chrome-menu';
import type { ViewerVideoMenuModel } from './viewer-video-menu';

export type MediaTransportProps = {
  readonly playback: MediaPlayback;
  readonly language: InterfaceLanguage;
};

/**
 * LA BARRE DE LECTURE DU COULOIR BAS (#6359, #9577) — la PISTE qu'on parcourt,
 * seule, sur toute la largeur de l'écran. Le muet et « ⋯ » ont rejoint la
 * colonne d'actions (`VideoRailControls`) ; le temps est dit par la ligne
 * d'informations de la visionneuse, qui décompte pendant la lecture. Le
 * curseur garde les deux bouts pour un lecteur d'écran (`aria-valuetext`).
 *
 * TANT QUE L'ÉLÉMENT N'A PAS DE DURÉE, AUCUNE PISTE : une ligne qu'on ne peut
 * pas parcourir serait un contrôle sans effet (loi 4).
 *
 * LA VIDÉO SUIT LE DOIGT : chaque `pointermove` d'un geste en cours déplace
 * RÉELLEMENT la lecture (`seek`), le relâcher ne fait que conclure. C'est la
 * forme que `VideoTransportControls.seekBar` a prise après le retour porteur du
 * 2026-09-13 (« on voit le recul sur les frames ») et que la directive « les
 * gestes de glissement sont progressifs et annulables » exige.
 *
 * LA PASTILLE AVANCE SANS SAUT (#21530, D-46) — la fraction s'écrit à même la
 * piste (`--media-transport-progress`), à chaque `timeupdate` et à chaque image
 * pendant la lecture ; l'état React ne garde que la seconde entière, pour les
 * libellés. Sous mouvement réduit, seul `timeupdate` écrit.
 *
 * LE DOIGT LIT OÙ IL EST (#21530) : tant qu'il parcourt, la position se dit
 * dans une bulle de verre au-dessus de la pastille — en pause, la ligne
 * d'informations ne montre que la durée totale, et le pouce la couvre.
 */
export function MediaTransport({ playback, language }: MediaTransportProps) {
  const [scrubFraction, setScrubFraction] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const { duration, position, readFraction, watchFraction } = playback;
  const playing = playback.status === 'playing';
  const tracked = duration > 0;

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track === null) return undefined;
    const write = (value: number): void => track.style.setProperty('--media-transport-progress', String(value));
    if (scrubFraction !== null) {
      write(scrubFraction);
      return undefined;
    }
    const follow = (): void => write(readFraction() ?? 0);
    follow();
    const unwatch = watchFraction(follow);
    if (!playing || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return unwatch;
    let frame = requestAnimationFrame(function tick() {
      follow();
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      unwatch();
    };
  }, [scrubFraction, playing, tracked, readFraction, watchFraction]);

  if (duration <= 0) return null;

  const shownSeconds = scrubFraction !== null ? scrubFraction * duration : position;
  const fraction = Math.min(1, Math.max(0, shownSeconds / duration));
  const elapsedLabel = formatMediaTime(shownSeconds);
  const totalLabel = formatMediaTime(duration);

  const seekAt = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    const next = seekFraction({ clientX: event.clientX, left: rect.left, width: rect.width });
    setScrubFraction(next);
    playback.seek(next * duration);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    draggingRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Un pointeur synthétique n'a pas toujours de capture possible ; le geste reste suivi par la piste.
    }
    seekAt(event);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    event.stopPropagation();
    seekAt(event);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    event.stopPropagation();
    draggingRef.current = false;
    seekAt(event);
    setScrubFraction(null);
  };

  const onPointerCancel = (): void => {
    draggingRef.current = false;
    setScrubFraction(null);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = keyboardSeekTarget({ key: event.key, position, duration });
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    playback.seek(target);
  };

  return (
    <div data-media-transport="bar" className="media-transport">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={translate(language, 'media.video.position')}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.floor(shownSeconds)}
        aria-valuetext={translate(language, 'media.video.position.value', { elapsed: elapsedLabel, total: totalLabel })}
        className="media-transport-track"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <span className="media-transport-rail" aria-hidden />
        <span className="media-transport-fill" aria-hidden />
        <MeeshyGlass
          as="span"
          data-media-transport-scrub=""
          data-shown={scrubFraction === null ? 'false' : 'true'}
          aria-hidden="true"
          className="media-transport-scrub"
          style={{ left: `clamp(1.75rem, ${fraction * 100}%, calc(100% - 1.75rem))` }}
        >
          {scrubFraction === null ? '' : elapsedLabel}
        </MeeshyGlass>
        <span className="media-transport-carriage" aria-hidden>
          <span className="media-transport-thumb" />
        </span>
      </div>
    </div>
  );
}

/**
 * LE MUET ET « ⋯ » DE LA VIDÉO, DANS LA COLONNE D'ACTIONS (#9577) — sous
 * « Composer », par les MÊMES primitives que le reste du rail : le muet est un
 * `ViewerActionButton` (bascule `aria-pressed`, encre d'accent et rebond quand
 * le son est coupé, `VideoTransportControls.swift`), « ⋯ » est le `ViewerMenu`
 * commun (Échap, toucher extérieur et retour le referment seul), ouvert du
 * côté de la scène. La vitesse choisie reste dite sur son disque.
 */
export function VideoRailControls({
  playback,
  language,
  onMenuOpenChange,
  menu,
}: MediaTransportProps & {
  readonly onMenuOpenChange?: ((open: boolean) => void) | undefined;
  /** `null` sur un plateau court : l'hôte rend le « ⋯ » unique de la colonne, qui porte aussi ces entrées. */
  readonly menu: ViewerVideoMenuModel | null;
}) {
  const { muted } = playback;

  return (
    <>
      <ViewerActionButton
        item={{
          action: 'mute',
          label: translate(language, 'media.video.mute'),
          glyph: <GlyphSvg glyph={muted ? MEDIA_TRANSPORT_GLYPHS.speakerSlash : MEDIA_TRANSPORT_GLYPHS.speakerHigh} size={18} />,
          pressed: muted,
          ink: muted ? 'var(--accent, var(--color-ios-brand))' : undefined,
          onPress: () => {
            impact('light');
            playback.setMuted(!muted);
          },
        }}
      />
      {menu === null ? null : (
        <ViewerMenu label={menu.label} placement="beside" probe={{ 'data-viewer-action': 'more' }} badge={menu.badge} onOpenChange={onMenuOpenChange} items={menu.items} />
      )}
    </>
  );
}
