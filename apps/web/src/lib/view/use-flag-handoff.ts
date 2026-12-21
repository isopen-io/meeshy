import { useRef } from 'react';

import type { PlacedMessage } from '@/lib/grouping';
import { usePrefersReducedMotion } from '@/lib/lottie/use-reduced-motion';

import { ARRIVAL_MOTION_MS } from './arrival-motion';
import { flagCarriersOf, flagHandoffsOf, type FlagCarriers, type FlagMotion } from './flag-handoff';
import { threadRowKeyOf } from './use-arrival-motion';

/**
 * LE PASSAGE DES DRAPEAUX, TENU LE TEMPS DE SON ANIMATION (#25180) — l'état
 * autour de la règle pure (`flag-handoff.ts`), sur le patron de
 * `use-arrival-motion.ts` : tout vit dans une référence, la tenue est une
 * échéance relue à chaque rendu.
 *
 * Un passage ne se joue que là où le lecteur VOIT les drapeaux changer de
 * rangée : la rangée qui arrive en temps réel (`arrivingKey`) vient d'entrer,
 * ou la liste n'a pas changé (une traduction atterrit). Premier rendu,
 * pagination, rattrapage, suppression : les drapeaux sont à leur place, sans
 * mouvement. Sous « Réduire les animations », l'ancien porteur perd les siens
 * d'un coup — ses voisines ne glissent pas, un fantôme les recouvrirait.
 */
const EMPTY: ReadonlySet<string> = new Set();
const NO_CARRIERS: FlagCarriers = new Map();

type Memory = {
  readonly placed: readonly PlacedMessage[] | null;
  readonly keys: ReadonlySet<string>;
  readonly carriers: FlagCarriers;
  readonly held: { readonly motion: FlagMotion; readonly until: number } | null;
};

const INITIAL: Memory = { placed: null, keys: EMPTY, carriers: NO_CARRIERS, held: null };

function remembered(memory: Memory, placed: readonly PlacedMessage[], context: { readonly now: number; readonly arrivingKey: string | null; readonly reduceMotion: boolean }): Memory {
  const keys = new Set(placed.map((row) => threadRowKeyOf(row.message)));
  const carriers = flagCarriersOf(placed);
  const sameRows = keys.size === memory.keys.size && [...keys].every((key) => memory.keys.has(key));
  const justArrived = context.arrivingKey !== null && keys.has(context.arrivingKey) && !memory.keys.has(context.arrivingKey);
  const handoffs = memory.placed !== null && (sameRows || justArrived) ? flagHandoffsOf({ previous: memory.carriers, next: carriers }) : [];
  if (handoffs.length === 0) return { placed, keys, carriers, held: memory.held };
  const motion: FlagMotion = {
    vanishing: context.reduceMotion ? EMPTY : new Set(handoffs.map((handoff) => handoff.from)),
    appearing: new Set(handoffs.map((handoff) => handoff.to)),
  };
  return { placed, keys, carriers, held: { motion, until: context.now + ARRIVAL_MOTION_MS } };
}

export function useFlagHandoff(placed: readonly PlacedMessage[], arrivingKey: string | null): FlagMotion | null {
  const reduceMotion = usePrefersReducedMotion();
  const memory = useRef<Memory>(INITIAL);
  const now = Date.now();
  if (memory.current.placed !== placed) memory.current = remembered(memory.current, placed, { now, arrivingKey, reduceMotion });
  const { held } = memory.current;
  return held === null || now >= held.until ? null : held.motion;
}
