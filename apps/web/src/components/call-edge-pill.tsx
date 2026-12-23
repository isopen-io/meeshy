import { useEffect, useState } from 'react';

import type { PillSignal } from '@/lib/calls/call-edge-pill';
import { elapsedSeconds, formatCallClock, type ActiveCall } from '@/lib/calls/call-store';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LA FACE DE LA PILULE DE BORD** (#24348 ; `CallEdgePillView.swift`) — le réseau et la durée de l'appel, et rien
 * d'autre, sur le verre de la vignette qui la porte (`call-bubble.tsx`, même élément : une seule forme). Le bouton de
 * la vignette la nomme par `aria-describedby` : un lecteur d'écran lit la pilule comme un seul élément.
 */

const SIGNAL: Readonly<Record<PillSignal, { readonly bars: number; readonly color: string }>> = {
  excellent: { bars: 4, color: 'var(--ios-success)' },
  good: { bars: 3, color: 'var(--ios-success)' },
  fair: { bars: 2, color: 'var(--ios-warning)' },
  poor: { bars: 1, color: 'var(--ios-error)' },
  lost: { bars: 0, color: 'var(--ios-error)' },
  connecting: { bars: 2, color: 'var(--ios-indigo-400)' },
};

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

function SignalGlyph({ signal }: { readonly signal: PillSignal }) {
  const { bars, color } = SIGNAL[signal];
  return (
    <svg width="17" height="13" viewBox="0 0 17 13" aria-hidden="true" data-call-edge-signal={signal}>
      {[0, 1, 2, 3].map((index) => {
        const height = 4 + index * 3;
        return <rect key={index} x={index * 4.5} y={13 - height} width="3" height={height} rx="1" fill={color} opacity={index < bars ? 1 : 0.3} />;
      })}
    </svg>
  );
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
      <SignalGlyph signal={signal} />
      <span className="sr-only">{`${translateCallControls(language, SIGNAL_KEY[signal])}, `}</span>
      <span className="text-body font-semibold tabular-nums" data-call-edge-clock="">
        {clock}
      </span>
    </span>
  );
}
