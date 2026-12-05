import { useEffect, useState, type CSSProperties } from 'react';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

import { VIEWER_GLASS } from './viewer-chrome';

/** Un buffer plus court (un seek, un tour de boucle) ne fait rien clignoter —
 * le délai de grâce d'iOS (`stallIndicatorGraceTask`). */
export const STALL_INDICATOR_GRACE_MS = 350;

const FADE_ONLY = { '--layer-shift': '0 0', '--layer-scale': '1' } as CSSProperties;

/**
 * L'ATTENTE D'UN MÉDIA EN PLEINE LECTURE (#9277) — miroir de
 * `StoryPlaybackStallIndicator` (`StoryViewerView+Canvas.swift`) : une roue
 * discrète au centre, sur le verre des plein écrans, quand la scène est gelée
 * par un buffer. Sans elle, l'image figée est indiscernable d'un plantage.
 * Elle paraît après la grâce et disparaît dès la reprise ; elle ne prend
 * jamais le doigt.
 */
export function PlaybackStallIndicator({ stalled, language }: { readonly stalled: boolean; readonly language: InterfaceLanguage }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!stalled) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), STALL_INDICATOR_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [stalled]);
  const presence = useLayerPresence(stalled && shown ? true : null);
  if (presence.value === null) return null;
  return (
    <span className="pointer-events-none absolute start-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rtl:translate-x-1/2">
      <span
        data-playback-stall
        {...(presence.leaving ? {} : { role: 'status', 'aria-label': translate(language, 'media.buffering') })}
        className={`${VIEWER_GLASS} grid size-13 place-items-center rounded-full`}
        {...layerMotion(presence.leaving, FADE_ONLY)}
      >
        <span aria-hidden="true" className="block size-6 animate-spin rounded-full border-2 border-on-media border-t-transparent motion-reduce:animate-none" />
      </span>
    </span>
  );
}
