import type { MotionMode } from '@meeshy/shared/types/motion';

/**
 * **LE DESSIN DU MODE DE DÉPLACEMENT** (#18742, TEL-06) — un dessin par mode, le pendant web des SF Symbols d'iOS
 * (`figure.walk`, `bicycle`, `car.fill`, `tram.fill`, `figure.stand`). Pur, sans hook ; toujours `aria-hidden` :
 * l'hôte dit le mode avec des mots.
 */
const PATHS: Readonly<Record<MotionMode, readonly string[]>> = {
  walking: ['M8.6 2.4a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z', 'M7.4 4.6 6 8.4l2.2 1.8.8 4.2', 'M6 8.4l-1.4 5.6', 'M7.4 4.6l2.6 2.2 2 .6', 'M7.4 4.6 5 5.8l-.8 2'],
  cycling: ['M5.6 10.8a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z', 'M15.6 10.8a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z', 'M3 10.8 5.6 5.6h4.6l2.8 5.2', 'M5.6 5.6 8 10.8h2.2', 'M9.4 3.6h1.8'],
  automotive: ['M2.4 9.6 3.8 5.4A1.6 1.6 0 0 1 5.3 4.4h5.4a1.6 1.6 0 0 1 1.5 1l1.4 4.2', 'M1.8 9.6h12.4v2.6H1.8Z', 'M3.4 12.2v1.4M12.6 12.2v1.4', 'M4.4 10.9h.01M11.6 10.9h.01'],
  transit: ['M3.6 2.4h8.8v8.4H3.6Z', 'M3.6 7h8.8', 'M5.4 9h.01M10.6 9h.01', 'M5.4 10.8 4 13.6M10.6 10.8l1.4 2.8', 'M6.6 4.6h2.8'],
  stationary: ['M9.2 2.4a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z', 'M8 4.8v5', 'M8 9.8l-1.4 4.2M8 9.8l1.4 4.2', 'M5.4 6.4h5.2'],
};

export function MotionGlyph({ mode, size = 16, ink = 'currentColor' }: { readonly mode: MotionMode; readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-motion-glyph={mode} aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      {PATHS[mode].map((d) => (
        <path key={d} d={d} stroke={ink} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}
