/**
 * LE LISERÉ D'UN BOUTON QU'UNE SCÈNE RECOUVRE (#25082) — la scène passe
 * au-dessus de lui pour que ses liens s'ouvrent, et cacherait son focus. Se
 * pose APRÈS la scène ; le bouton porte `peer`.
 */
export function CoveredFocusRing() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 opacity-0 peer-focus-visible:opacity-100"
      style={{ outline: '2px solid var(--color-on-media)', outlineOffset: -4 }}
    />
  );
}
