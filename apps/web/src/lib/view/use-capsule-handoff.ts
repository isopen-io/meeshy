import { useRef } from 'react';

import { ARRIVAL_MOTION_MS } from './arrival-motion';
import type { FlagMotion } from './flag-handoff';

/**
 * LE (+) PASSE AU MESSAGE QUI ARRIVE (#25462, miroir iOS #25457) — comme les
 * drapeaux d'une suite (`use-flag-handoff.ts`) : il s'efface sous l'ancien
 * dernier message reçu pendant que le nouveau monte se poser, puis paraît sous
 * lui. Seule une arrivée EN TEMPS RÉEL le fait passer en mouvement : ouverture,
 * pagination et « Réduire les animations » (`arrivingKey` nul) le posent d'un coup.
 */
type Memory = { readonly carrier: string | null; readonly held: { readonly motion: FlagMotion; readonly until: number } | null };

export function nextCapsuleHandoff(memory: Memory, input: { readonly carrier: string | null; readonly arrivingKey: string | null; readonly now: number }): Memory {
  const { carrier, arrivingKey, now } = input;
  if (carrier === memory.carrier) return memory;
  if (memory.carrier === null || carrier === null || carrier !== arrivingKey) return { carrier, held: null };
  return {
    carrier,
    held: { motion: { vanishing: new Set([memory.carrier]), appearing: new Set([carrier]) }, until: now + ARRIVAL_MOTION_MS },
  };
}

export function useCapsuleHandoff(carrier: string | null, arrivingKey: string | null): FlagMotion | null {
  const memory = useRef<Memory | null>(null);
  const now = Date.now();
  memory.current = memory.current === null ? { carrier, held: null } : nextCapsuleHandoff(memory.current, { carrier, arrivingKey, now });
  const { held } = memory.current;
  return held === null || now >= held.until ? null : held.motion;
}
