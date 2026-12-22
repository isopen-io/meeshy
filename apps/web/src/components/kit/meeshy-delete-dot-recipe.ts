/**
 * K57 · MeeshyDeleteDot — LA RECETTE EN VALEURS (#25840).
 *
 * La pastille de suppression posée au coin d'une tuile : un rond de 14, une
 * croix de 8, un fond à 55 % de la toile des médias, et une cible de 44 qui
 * ne change pas ce qu'on voit. Miroir de `MeeshyDeleteDotRecipe.swift` ; les
 * deux lisent `docs/product/kit/K57-MeeshyDeleteDot.vectors.json`.
 */
export const MEESHY_DELETE_DOT = {
  diameter: 14,
  glyph: 8,
  fillPercent: 55,
  tapTarget: 44,
} as const;

/** Ce que la cible déborde du rond, de chaque côté : jamais négatif. */
export const meeshyDeleteDotOutset = (diameter: number = MEESHY_DELETE_DOT.diameter, tapTarget: number = MEESHY_DELETE_DOT.tapTarget): number =>
  Math.max((tapTarget - diameter) / 2, 0);

/** Le fond du rond : la toile des médias à 55 %, en clair comme en sombre. */
export const meeshyDeleteDotFill = (): string => `color-mix(in srgb, var(--color-media-backdrop) ${MEESHY_DELETE_DOT.fillPercent}%, transparent)`;
