/**
 * **LE DESSIN DU SOMMEIL** (#18740, TEL-04) — un croissant de lune pendant le sommeil, un soleil au réveil : le pendant
 * web de `moon.fill` / `sun.max` (iOS). Pur, sans hook ; toujours `aria-hidden` : l'hôte dit l'état avec des mots.
 */
const MOON = 'M10.9 2.6a5.6 5.6 0 1 0 2.5 8.2A4.6 4.6 0 0 1 10.9 2.6Z';
const RAYS = 'M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5M3.5 3.5l1 1M11.5 11.5l1 1M3.5 12.5l1-1M11.5 4.5l1-1';

export function SleepGlyph({ awake, size = 16, ink = 'currentColor' }: { readonly awake: boolean; readonly size?: number; readonly ink?: string }) {
  return (
    <svg data-sleep-glyph={awake ? 'awake' : 'asleep'} aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" className="shrink-0">
      {awake ? (
        <>
          <circle cx="8" cy="8" r="2.9" stroke={ink} strokeWidth="1.2" />
          <path d={RAYS} stroke={ink} strokeWidth="1.2" strokeLinecap="round" />
        </>
      ) : (
        <path d={MOON} fill={ink} stroke={ink} strokeWidth="1.2" strokeLinejoin="round" />
      )}
    </svg>
  );
}
