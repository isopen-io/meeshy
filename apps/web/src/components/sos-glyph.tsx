/**
 * **LE DESSIN DU SOS** (#14148, SEC-01) — un triangle d'alerte quand un SOS est en cours, une coche cerclée quand la
 * personne l'a terminé : le pendant web de `exclamationmark.triangle.fill` et de `checkmark.circle` (iOS). Pur, sans
 * hook ; toujours `aria-hidden` : l'hôte dit l'état avec des mots.
 */
export function SosGlyph({ ended, size = 16, ink = 'currentColor' }: { readonly ended: boolean; readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-sos-glyph={ended ? 'ended' : 'active'} aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      {ended ? (
        <>
          <circle cx="8" cy="8" r="6.3" stroke={ink} strokeWidth="1.4" />
          <path d="m5.2 8.2 1.9 1.9 3.7-4" stroke={ink} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d="M8 1.9 14.6 13.6H1.4Z" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M8 6v3.6" stroke={ink} strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="8" cy="11.6" r="0.9" fill={ink} />
        </>
      )}
    </svg>
  );
}
