import { MEESHY_MOTION_REBOUND, meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

/**
 * LE REBOND D'UNE BASCULE D'APPEL (#21935) — Micro, Caméra, Sous-titres,
 * Partage : le disque confirme le changement d'état par `.92 → 1.06 → 1`, le
 * rebond du kit, jamais sous mouvement réduit.
 */
export type ReboundHost = { readonly animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => unknown };

export function playToggleRebound(disc: ReboundHost | null, reduced: boolean): void {
  if (disc === null || reduced || typeof disc.animate !== 'function') return;
  disc.animate(
    MEESHY_MOTION_REBOUND.scales.map((scale) => ({ scale: String(scale) })),
    { duration: MEESHY_MOTION_REBOUND.durationMs, easing: meeshyMotionRecipe('morph', false).easing },
  );
}
