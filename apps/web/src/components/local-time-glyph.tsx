/**
 * **LE DESSIN DE L'HEURE LOCALE D'UN AMI** (#18739, TEL-03) — un cadran, ses deux aiguilles : le pendant web de
 * `clock` (iOS). Pur, sans hook ; toujours `aria-hidden` : l'hôte dit l'heure avec des mots.
 */
export function LocalTimeGlyph({ size = 16, ink = 'currentColor' }: { readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-local-time-glyph="" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      <circle cx="8" cy="8" r="6.2" stroke={ink} strokeWidth="1.2" />
      <path d="M8 4.6V8l2.4 1.6" stroke={ink} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
