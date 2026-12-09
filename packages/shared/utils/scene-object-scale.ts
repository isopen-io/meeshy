/**
 * **JUSQU'OÙ UN OBJET POSÉ SUR UNE SCÈNE GRANDIT ET RAPETISSE** (#22967) — une
 * règle pour tous les gestes et toutes les plateformes.
 *
 * - **Agrandir n'a aucun plafond.** La seule garde est une échelle finie et
 *   strictement positive.
 * - **Réduire s'arrête quand le plus petit côté RENDU de l'objet vaut
 *   `SCENE_OBJECT_MIN_RENDERED_SIDE` pixels de la scène de référence
 *   1080 × 1920** — celle où `baseSize`, `fontSize` et l'export sont exprimés.
 *   Le plancher ne dépend donc pas de l'écran de l'auteur : la même échelle
 *   donne la même taille chez le lecteur, dans la vignette et dans l'export.
 * - **Le plancher est une règle du GESTE.** Ce qui lit une échelle écrite
 *   (lecteur, carte, export, brouillon relu) passe par
 *   `sanitizedSceneObjectScale`, qui ne borne rien.
 *
 * Le média de FOND n'est pas un objet posé : son pincement relève du cadrage
 * et garde ses bornes, `SCENE_BACKGROUND_SCALE_RANGE`.
 *
 * Miroir, mêmes opérations dans le même ordre :
 * `SceneObjectScalePolicy` (`packages/MeeshySDK/.../Story/Canvas/SceneObjectScalePolicy.swift`).
 * Vecteurs partagés : `fixtures/scene-object-scale/scene-object-scale.vectors.json`.
 */

/** Le plus petit côté rendu qu'un geste peut atteindre, en pixels de la scène 1080 × 1920. */
export const SCENE_OBJECT_MIN_RENDERED_SIDE = 5;

/** Les bornes du cadrage d'un média de FOND, qui n'est pas un objet posé. */
export const SCENE_BACKGROUND_SCALE_RANGE = { lowerBound: 0.3, upperBound: 4 } as const;

const isMeasurable = (unitSide: number): boolean => Number.isFinite(unitSide) && unitSide > 0;

/**
 * Une échelle déjà écrite, telle qu'un rendu doit la lire.
 *
 * **Zéro, négatif ou non fini se ramène à l'IDENTITÉ.** Zéro fait disparaître
 * l'objet et un négatif le retourne : ce ne sont pas de petites tailles, ce
 * sont des valeurs qu'aucun geste ne produit.
 */
export function sanitizedSceneObjectScale(scale: number): number {
  return scale > 0 && Number.isFinite(scale) ? scale : 1;
}

/**
 * La plus petite échelle d'un objet dont le plus petit côté, à l'échelle 1,
 * mesure `unitSide` pixels de la scène de référence. Définie pour un côté
 * mesurable : `settledSceneObjectScale` et `enteredSceneObjectScale` écartent
 * eux-mêmes un côté nul, négatif ou non fini avant de l'appeler.
 */
export function sceneObjectScaleFloor(unitSide: number): number {
  return SCENE_OBJECT_MIN_RENDERED_SIDE / unitSide;
}

/**
 * L'échelle retenue pour `base` multipliée par le facteur d'un GESTE.
 *
 * Prend les DEUX termes plutôt que le produit : la composition et la garde
 * sont le même appel. Un produit non fini (débordement, geste dégénéré) laisse
 * l'objet où il était. Un `unitSide` qui ne mesure rien ne permet pas de
 * prouver le plancher : le geste grandit encore, il ne réduit plus.
 */
export function settledSceneObjectScale({
  base,
  gestureScale,
  unitSide,
}: {
  readonly base: number;
  readonly gestureScale: number;
  readonly unitSide: number;
}): number {
  const start = sanitizedSceneObjectScale(base);
  const wanted = start * gestureScale;
  if (!(Number.isFinite(wanted) && wanted > 0)) return start;
  if (!isMeasurable(unitSide)) return Math.max(start, wanted);
  return Math.max(sceneObjectScaleFloor(unitSide), wanted);
}

/**
 * L'échelle retenue pour une valeur SAISIE — champ « Taille », pas ±, curseur
 * d'une image clé — depuis l'échelle `current`.
 *
 * La règle du geste, sans plafond et au même plancher. Une saisie nulle ou
 * négative (un « 0 » tapé, un pas « − » qui passe sous zéro) veut dire « le
 * plus petit possible » et s'arrête au plancher ; une saisie non finie ne
 * change rien. Sans côté mesurable, elle grandit encore et ne réduit plus.
 */
export function enteredSceneObjectScale({
  requested,
  current,
  unitSide,
}: {
  readonly requested: number;
  readonly current: number;
  readonly unitSide: number;
}): number {
  const start = sanitizedSceneObjectScale(current);
  if (!Number.isFinite(requested)) return start;
  if (!isMeasurable(unitSide)) return Math.max(start, requested);
  return Math.max(sceneObjectScaleFloor(unitSide), requested);
}

/** L'échelle retenue pour le pincement du média de FOND. */
export function settledSceneBackgroundScale({ base, gestureScale }: { readonly base: number; readonly gestureScale: number }): number {
  const wanted = sanitizedSceneObjectScale(base) * gestureScale;
  if (!(Number.isFinite(wanted) && wanted > 0)) return sanitizedSceneObjectScale(base);
  return Math.min(SCENE_BACKGROUND_SCALE_RANGE.upperBound, Math.max(SCENE_BACKGROUND_SCALE_RANGE.lowerBound, wanted));
}
