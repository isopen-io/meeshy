/**
 * **LE DESSIN DE « DISPO POUR UN APPEL »** (#18743, TEL-07) — un combiné et une coche : le pendant web de
 * `phone.badge.checkmark` (iOS). Sobre. Pur, sans hook ; toujours `aria-hidden` : l'hôte dit l'état avec des mots.
 */
const HANDSET =
  'M3.2 2.2h2.1l1 2.6-1.3.9a7.5 7.5 0 0 0 3.3 3.3l.9-1.3 2.6 1v2.1a1.2 1.2 0 0 1-1.3 1.2A9.6 9.6 0 0 1 2 3.5a1.2 1.2 0 0 1 1.2-1.3Z';
const CHECK = 'M9.6 3.9 11 5.3l3-3';

export function CallAvailabilityGlyph({ size = 16, ink = 'currentColor' }: { readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-call-availability-glyph="" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      <path d={HANDSET} stroke={ink} strokeWidth="1.3" strokeLinejoin="round" />
      <path d={CHECK} stroke={ink} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
