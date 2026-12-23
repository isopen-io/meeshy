import { useEffect, useState } from 'react';

import { CallSignalGlyph } from '@/components/call-signal-glyph';
import type { PillSignal } from '@/lib/calls/call-edge-pill';
import { elapsedSeconds, formatCallClock, type ActiveCall } from '@/lib/calls/call-store';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LA FACE DE LA PILULE DE BORD** (#24348 ; `CallEdgePillView.swift`) — le réseau et la durée de l'appel, et rien
 * d'autre, sur le verre de la vignette qui la porte (`call-bubble.tsx`, même élément : une seule forme). Le bouton de
 * la vignette la nomme par `aria-describedby` : un lecteur d'écran lit la pilule comme un seul élément.
 */

/** iOS dit « Connexion bonne » pour les deux niveaux sains (`CallSignalStrength.accessibilityLabel`). */
const SIGNAL_KEY = {
  excellent: 'callControls.signal.good',
  good: 'callControls.signal.good',
  fair: 'callControls.signal.fair',
  poor: 'callControls.signal.poor',
  lost: 'callControls.signal.lost',
  connecting: 'callControls.signal.connecting',
} as const satisfies Readonly<Record<PillSignal, string>>;

function useSecondTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, []);
  return now;
}

export function CallEdgePillFace({ call, signal, language, opacity, id }: {
  readonly call: ActiveCall;
  readonly signal: PillSignal;
  readonly language: InterfaceLanguage;
  readonly opacity: number;
  readonly id: string;
}) {
  const clock = formatCallClock(elapsedSeconds(call, useSecondTick()));
  return (
    <span id={id} aria-hidden className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-1.5 px-2" style={{ opacity }} data-call-edge-face="">
      <CallSignalGlyph signal={signal} height={13} />
      <span className="sr-only">{`${translateCallControls(language, SIGNAL_KEY[signal])}, `}</span>
      <span className="text-body font-semibold tabular-nums" data-call-edge-clock="">
        {clock}
      </span>
    </span>
  );
}
