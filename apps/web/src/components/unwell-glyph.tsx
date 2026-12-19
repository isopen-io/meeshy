/**
 * **LE DESSIN DE « JE NE ME SENS PAS BIEN »** (#18749, SAN-02) — un cœur posé dans une main tendue : le pendant web de
 * `hand.raised` / `heart.text.square` (iOS). Sobre, jamais une croix médicale ni une sirène : un proche demande de
 * l'attention. Pur, sans hook ; toujours `aria-hidden` : l'hôte dit l'état avec des mots.
 */
const HEART = 'M8 8.6 5.4 6.1a1.55 1.55 0 0 1 2.2-2.2l.4.4.4-.4a1.55 1.55 0 0 1 2.2 2.2Z';
const HAND = 'M1.9 10.4h2.2l2.6 1.1h2.6a.95.95 0 0 1 0 1.9H6.9M9.3 12.4l3.2-1.6a1 1 0 0 1 1.1 1.6l-3.5 2.1H4.1';

export function UnwellGlyph({ size = 16, ink = 'currentColor' }: { readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-unwell-glyph="" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      <path d={HEART} fill={ink} stroke={ink} strokeWidth="1.1" strokeLinejoin="round" />
      <path d={HAND} stroke={ink} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
