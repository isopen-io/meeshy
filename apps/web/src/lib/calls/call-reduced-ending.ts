import { callStatusKey, type PlainCallKey } from './call-view';
import { type ActiveCall, formatCallClock } from './call-store';

/**
 * **LA FIN D'UN APPEL RÉDUIT** (#24394, jumelle de #24389 et de `CallReducedEnding`, `CallReducedForm.swift`) —
 * l'autre raccroche pendant que l'appel est réduit en bulle : la vignette garde sa place, DIT la fin
 * (« Appel terminé » et la durée, le vocabulaire de la carte de fin du plein écran), puis se résorbe vers son bord.
 * L'écran plein de fin ne s'impose plus à qui avait réduit l'appel. Le tout tient dans la tenue de `ended` (`ENDED_SCREEN_MS`).
 */

/** Le temps de lire « Appel terminé · 1:28 ». */
export const ENDING_HOLD_MS = 900;
/** La résorption, au ressort `morph` du kit (`--motion-morph-duration`, 420 ms). */
export const ENDING_EXIT_MS = 420;
/** Sous « Réduire les animations » : le fondu seul, court (`--motion-morph-duration` réduit). */
export const ENDING_EXIT_REDUCED_MS = 160;
export const ENDING_EXIT_SCALE = 0.6;

type Edge = 'left' | 'right';
export type EndingExit = { readonly scale: number; readonly opacity: 0; readonly origin: `${Edge} center`; readonly ms: number };

export const endingExit = ({ edge, reduce }: { readonly edge: Edge; readonly reduce: boolean }): EndingExit => ({
  scale: reduce ? 1 : ENDING_EXIT_SCALE,
  opacity: 0,
  origin: `${edge} center`,
  ms: reduce ? ENDING_EXIT_REDUCED_MS : ENDING_EXIT_MS,
});

/** La vignette tient la fin d'un appel qu'on avait réduit en bulle ; réduit en pastille ou plein écran, c'est l'écran de fin qui la dit. */
export const bubbleOwnsEnd = (call: Pick<ActiveCall, 'phase' | 'display'>): boolean => call.phase.kind === 'ended' && call.display === 'bubble';

export type EndingFarewell = { readonly titleKey: PlainCallKey; readonly duration: string | null };

/** Le motif de la carte de fin ; un échec, dont le détail ne tient pas dans une vignette, s'y dit « terminé ». */
export function endingFarewell(call: Pick<ActiveCall, 'phase' | 'media' | 'callId' | 'direction' | 'endedDurationSec'>): EndingFarewell | null {
  if (call.phase.kind !== 'ended') return null;
  const titleKey = call.phase.reason === 'failed' ? 'call.ended.remote' : callStatusKey(call);
  if (titleKey === null) return null;
  const duration = call.endedDurationSec !== null && call.endedDurationSec > 0 ? formatCallClock(call.endedDurationSec) : null;
  return { titleKey, duration };
}
