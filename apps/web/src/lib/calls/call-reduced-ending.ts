import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

import { canRetry, END_REASON_KEY, type PlainCallKey } from './call-view';
import { type ActiveCall, formatCallClock, TAKEN_OVER } from './call-store';

/**
 * **LA FIN D'UN APPEL RÉDUIT** (#24394, jumelle de #24389 et de `CallReducedEnding`, `CallReducedForm.swift`) —
 * l'autre raccroche pendant que l'appel est réduit en bulle : la vignette garde sa place, DIT la fin
 * (« Appel terminé » et la durée, le vocabulaire de la carte de fin du plein écran), puis se résorbe vers son bord,
 * au ressort `morph` du kit. L'écran plein de fin ne s'impose plus à qui avait réduit l'appel — sauf quand il
 * PROPOSE quelque chose (« Réessayer », « Laisser un message ») : une vignette sans bouton tairait l'offre.
 * Le tout tient dans la tenue de `ended` (`ENDED_SCREEN_MS`).
 */

/** Le temps de lire « Appel terminé · 1:28 ». */
export const ENDING_HOLD_MS = 900;
export const ENDING_EXIT_SCALE = 0.6;

type Edge = 'left' | 'right';
export type EndingExit = { readonly scale: number; readonly opacity: 0; readonly origin: `${Edge} center`; readonly ms: number; readonly easing: string };

/** La sortie, au jeton `morph` de MeeshyMotion ; sous « Réduire les animations », le fondu court du kit, sans rétrécir. */
export const endingExit = ({ edge, reduce }: { readonly edge: Edge; readonly reduce: boolean }): EndingExit => {
  const motion = meeshyMotionRecipe('morph', reduce);
  return { scale: reduce ? 1 : ENDING_EXIT_SCALE, opacity: 0, origin: `${edge} center`, ms: motion.durationMs, easing: motion.easing };
};

type EndingInput = Pick<ActiveCall, 'phase' | 'display' | 'direction' | 'callId' | 'conversationId' | 'isGroup' | 'connectedAt' | 'voicemail'>;

/** Ce que l'écran de fin propose au-delà de « Fermer » (`call-ended-controls.tsx`). */
const endOffersAction = (call: EndingInput): boolean => canRetry(call) || (call.voicemail ?? null) !== null;

/** La vignette tient la fin d'un appel qu'on avait réduit en bulle, quand cette fin n'a rien à proposer ; réduit en pastille ou plein écran, c'est l'écran de fin qui la dit. */
export const bubbleOwnsEnd = (call: EndingInput): boolean => call.phase.kind === 'ended' && call.display === 'bubble' && !endOffersAction(call);

export type EndingFarewell = { readonly titleKey: PlainCallKey; readonly duration: string | null };

/** Le motif de la carte de fin ; un échec, dont le détail ne tient pas dans une vignette, s'y dit « terminé » (`CallReducedEnding.title`). */
export function endingFarewell(call: Pick<ActiveCall, 'phase' | 'endedDurationSec'>): EndingFarewell | null {
  if (call.phase.kind !== 'ended') return null;
  const titleKey = call.phase.detail === TAKEN_OVER ? 'call.ended.takenOver' : END_REASON_KEY[call.phase.reason === 'failed' ? 'remote' : call.phase.reason];
  const duration = call.endedDurationSec !== null && call.endedDurationSec > 0 ? formatCallClock(call.endedDurationSec) : null;
  return { titleKey, duration };
}
