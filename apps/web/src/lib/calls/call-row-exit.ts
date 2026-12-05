import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

/**
 * LA SORTIE D'UNE LIGNE EFFACÉE DU JOURNAL (#21935) — l'animation de liste
 * d'iOS : la ligne glisse vers le bord de fin en s'effaçant, sur la montée
 * Meeshy ; sous mouvement réduit, un fondu seul. La ligne ne quitte le cache
 * qu'une fois la sortie jouée.
 */
export type CallRowExitHost = {
  readonly animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => { readonly finished: Promise<unknown> };
};

export function playCallRowExit(row: CallRowExitHost | null, { rtl, reduced }: { readonly rtl: boolean; readonly reduced: boolean }): Promise<void> {
  if (row === null || typeof row.animate !== 'function') return Promise.resolve();
  const recipe = meeshyMotionRecipe('rise', reduced);
  const keyframes: Keyframe[] = reduced
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
        { opacity: 1, transform: 'translateX(0)' },
        { opacity: 0, transform: `translateX(${rtl ? '-' : ''}100%)` },
      ];
  return row.animate(keyframes, { duration: recipe.durationMs, easing: recipe.easing, fill: 'forwards' }).finished.then(
    () => undefined,
    () => undefined,
  );
}
