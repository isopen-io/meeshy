/**
 * **LE DESSIN DE LA DISTANCE D'UN SANG** (#18752, PRX-01) — deux points reliés, le pendant web du symbole d'iOS. Pur,
 * sans hook ; toujours `aria-hidden` : l'hôte dit la distance avec des mots.
 */
const PATHS = ['M4.2 11.8a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0Z', 'M15 4.2a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0Z', 'M4 10.6 11.9 5.4'] as const;

export function DistanceGlyph({ size = 16, ink = 'currentColor' }: { readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-distance-glyph="" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      {PATHS.map((d) => (
        <path key={d} d={d} stroke={ink} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={d.startsWith('M4 ') ? '1.6 1.6' : undefined} />
      ))}
    </svg>
  );
}
