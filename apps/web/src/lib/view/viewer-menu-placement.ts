/**
 * LE MENU D'UNE VISIONNEUSE TIENT DANS LA FENÊTRE (#21530) — ancré à son
 * bouton, il sortait par le haut sur un plateau court (un téléphone en
 * paysage) et sa première ligne devenait inatteignable. Le décalage à
 * appliquer, en pixels : positif vers le bas, négatif vers le haut, `0` s'il
 * tient. Un menu plus haut que la zone utile s'aligne en haut : sa hauteur est
 * bornée par la feuille, il défile.
 */
export const VIEWER_MENU_MARGIN = 8;

export function viewerMenuShift(params: {
  readonly top: number;
  readonly bottom: number;
  readonly viewportHeight: number;
  readonly insetTop: number;
  readonly insetBottom: number;
}): number {
  const { top, bottom, viewportHeight, insetTop, insetBottom } = params;
  const highest = insetTop + VIEWER_MENU_MARGIN;
  const lowest = viewportHeight - insetBottom - VIEWER_MENU_MARGIN;
  if (top < highest) return highest - top;
  if (bottom > lowest) return Math.max(highest - top, lowest - bottom);
  return 0;
}

export function viewerMenuInlineShift(params: { readonly left: number; readonly right: number; readonly viewportWidth: number }): number {
  const { left, right, viewportWidth } = params;
  const leftmost = VIEWER_MENU_MARGIN;
  const rightmost = viewportWidth - VIEWER_MENU_MARGIN;
  if (left < leftmost) return leftmost - left;
  if (right > rightmost) return Math.max(leftmost - left, rightmost - right);
  return 0;
}
