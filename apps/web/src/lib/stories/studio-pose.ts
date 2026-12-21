import { enteredSceneObjectScale, sanitizedSceneObjectScale } from '@meeshy/shared/utils/scene-object-scale';

/**
 * **LA POSE D'UN OBJET POSÉ SUR LA SCÈNE** (#6943) — l'ancre normalisée, son
 * échelle et sa rotation, telles que `CanvasV3` les porte : `anchor.{x,y}` sur
 * l'enveloppe, `transform.{scale,rotation}` à côté. Le moteur les APPLIQUE
 * déjà (`scene-object-frame.tsx` écrit `rotate()/scale()` depuis
 * `objectPose`) ; ce qui manquait était de quoi les ÉCRIRE.
 *
 * Les bornes sont celles d'iOS, jamais réinventées :
 *  - **l'échelle suit la loi de taille partagée** (#22967,
 *    `@meeshy/shared/utils/scene-object-scale`, miroir de
 *    `SceneObjectScalePolicy.swift`) : agrandir n'a AUCUN plafond, réduire
 *    s'arrête quand le plus petit côté RENDU de l'objet vaut 5 pixels de la
 *    scène 1080 × 1920. Le plancher est une règle du GESTE, posée à la
 *    COMMISE (`committedPose`), là où l'objet — donc son côté — est connu ;
 *    une échelle ÉCRITE se lit telle quelle (`clampPose`), et une échelle
 *    nulle ou non finie revient à **1** : une valeur absurde est une donnée
 *    manquante, pas un objet minuscule ;
 *  - l'ancre reste dans `[0,1]` (`StoryCanvasUIView+Gestures.swift:380-394`) —
 *    un objet ne se perd jamais hors cadre, d'où l'auteur ne pourrait plus le
 *    reprendre ;
 *  - **la rotation n'a AUCUNE borne angulaire** sur iOS, mais elle se ramène
 *    ici dans `(−180, 180]` : c'est la même orientation, et deux tours de
 *    doigt ne doivent pas graver `720` dans un document que trois clients
 *    relisent.
 *
 * Module PUR : aucune dépendance au DOM ni à React. Le geste (pointeur,
 * clavier) l'appelle, il ne l'implémente pas.
 */
export type StudioPose = {
  /** Fraction de la LARGEUR de la scène, 0 à gauche, 1 à droite. */
  readonly x: number;
  /** Fraction de la HAUTEUR de la scène, 0 en haut, 1 en bas. */
  readonly y: number;
  readonly scale: number;
  /** Degrés, comme `transform.rotation` du fil (jamais des radians). */
  readonly rotation: number;
};

export const IDENTITY_POSE: StudioPose = { x: 0.5, y: 0.5, scale: 1, rotation: 0 };

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);

/** `(−180, 180]` — `180` reste `180`, jamais `−180` : les deux dessinent la
 * même chose, mais l'auteur qui a poussé le curseur au bout voit sa valeur. */
const normalizeRotation = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  const wrapped = ((value + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
};

/** Une pose ÉCRITE telle que le studio la lit : l'ancre dans la scène, la
 * rotation dans le tour, l'échelle lue sans borne (`sanitizedSceneObjectScale`). */
export function clampPose(pose: StudioPose): StudioPose {
  return { x: clamp01(pose.x), y: clamp01(pose.y), scale: sanitizedSceneObjectScale(pose.scale), rotation: normalizeRotation(pose.rotation) };
}

/**
 * **LA POSE COMMISE** sur un objet dont le plus petit côté, à l'échelle 1,
 * mesure `unitSide` pixels de la scène de référence — le site où le pointeur,
 * le clavier et les pas ± du rail aboutissent. L'échelle demandée y passe par
 * `enteredSceneObjectScale` : sans plafond, jamais sous 5 pixels rendus, et
 * sans côté mesurable elle grandit encore sans plus réduire.
 *
 * Une échelle que le geste n'a PAS changée n'est jamais relevée au plancher :
 * déplacer ou tourner un objet écrit plus petit (un document venu d'ailleurs)
 * ne le fait pas sauter.
 */
export function committedPose({
  current,
  requested,
  unitSide,
}: {
  readonly current: StudioPose;
  readonly requested: StudioPose;
  readonly unitSide: number;
}): StudioPose {
  const read = clampPose(requested);
  if (requested.scale === current.scale) return read;
  return { ...read, scale: enteredSceneObjectScale({ requested: requested.scale, current: current.scale, unitSide }) };
}

/** @param dx, dy en FRACTION de scène — le geste convertit ses pixels par la
 * taille du plateau, jamais l'inverse : la loi ignore la taille de l'écran. */
export function movedBy(pose: StudioPose, dx: number, dy: number): StudioPose {
  return clampPose({ ...pose, x: pose.x + dx, y: pose.y + dy });
}

/** MULTIPLICATIF : un pincement COMPOSE avec l'échelle en place, il ne la
 * remplace pas — sans quoi reprendre un objet déjà agrandi le ferait sauter.
 * Sans plafond ; un produit nul, négatif ou non fini laisse l'objet où il
 * était (la garde de `settledSceneObjectScale`). Le plancher dépend du côté
 * de l'objet, que la pose ne porte pas : `committedPose` le pose. */
export function scaledBy(pose: StudioPose, factor: number): StudioPose {
  const start = sanitizedSceneObjectScale(pose.scale);
  const wanted = start * factor;
  return clampPose({ ...pose, scale: Number.isFinite(wanted) && wanted > 0 ? wanted : start });
}

export function rotatedBy(pose: StudioPose, degrees: number): StudioPose {
  return clampPose({ ...pose, rotation: pose.rotation + (Number.isFinite(degrees) ? degrees : 0) });
}
