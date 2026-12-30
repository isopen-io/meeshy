import type { PillSignal } from '@/lib/calls/call-edge-pill';

/**
 * **LE GLYPHE RÉSEAU D'UN APPEL** (`CallSignalGlyph.swift` d'iOS) — quatre barres allumées selon la force du lien, à
 * la couleur de son verdict : la capsule de l'en-tête (`call-quality.tsx`) et la pilule de bord (`call-edge-pill.tsx`)
 * le dessinent, jamais l'un sans l'autre. `connecting` reste indigo : une négociation n'est pas un verdict.
 */

const SIGNAL: Readonly<Record<PillSignal, { readonly bars: number; readonly color: string }>> = {
  excellent: { bars: 4, color: 'var(--ios-success)' },
  good: { bars: 3, color: 'var(--ios-success)' },
  fair: { bars: 2, color: 'var(--ios-warning)' },
  poor: { bars: 1, color: 'var(--ios-error)' },
  lost: { bars: 0, color: 'var(--ios-error)' },
  connecting: { bars: 2, color: 'var(--ios-indigo-400)' },
};

/** `height` en pixels ; la largeur suit le dessin (22 × 18). */
export function CallSignalGlyph({ signal, height = 18 }: { readonly signal: PillSignal; readonly height?: number }) {
  const { bars, color } = SIGNAL[signal];
  return (
    <svg width={(height * 22) / 18} height={height} viewBox="0 0 22 18" aria-hidden="true" data-call-signal={signal}>
      {[0, 1, 2, 3].map((index) => {
        const lit = index < bars;
        const barHeight = 5 + index * 4;
        return <rect key={index} x={index * 6} y={18 - barHeight} width="4" height={barHeight} rx="1" style={{ fill: lit ? color : 'var(--color-media-hairline)' }} data-bar={lit ? 'on' : 'off'} />;
      })}
    </svg>
  );
}
