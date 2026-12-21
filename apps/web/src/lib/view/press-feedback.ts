/**
 * **LA RÉPONSE AU TOUCHER D'UN CONTRÔLE SANS RECETTE DU KIT** (#18318).
 *
 * Une échelle courte sur `transform` (aucune mise en page recalculée), rendue
 * en 100 ms ; sous « Réduire les animations », ni échelle ni transition, un
 * voile d'opacité à la place — le toucher se voit toujours.
 */
export const PRESS_FEEDBACK =
  'transition-transform duration-100 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 motion-reduce:active:opacity-80';

/**
 * La même réponse portée par une CARTE dont le lien est étiré (`STRETCHED`) :
 * le lien couvre la carte, c'est la carte qui doit s'enfoncer quand on le touche.
 */
export const PRESS_FEEDBACK_WITHIN =
  'transition-transform duration-100 ease-out has-[a:active]:scale-[0.98] motion-reduce:transition-none motion-reduce:has-[a:active]:scale-100 motion-reduce:has-[a:active]:opacity-80';
