/**
 * **LE DESSIN DES PAS DU JOUR** (#18750, SAN-04) — une silhouette qui marche, le pendant web de `figure.walk` (iOS) et
 * de `DirectionsWalk` (Material). Pur, sans hook ; toujours `aria-hidden` : l'hôte dit les pas avec des mots.
 */
const HEAD = 'M9.6 2.4a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0Z';
const BODY = 'M7.9 5.2 6.6 9.4l2.3 2.1.7 3.5M7.6 6.5 5 7.6l-.8 2.3M8.2 5.9l1.6 2.2 2.2.6M6.6 9.4l-1.2 2.6-2 2.2';

export function StepsGlyph({ size = 16, ink = 'currentColor' }: { readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-steps-glyph="" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      <path d={HEAD} fill={ink} />
      <path d={BODY} stroke={ink} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
