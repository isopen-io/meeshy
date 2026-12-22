import { useRef } from 'react';

/**
 * L'IMPACT D'UNE RÉACTION (#25456, #25462, miroir iOS `ReactionAnimationGate.impact`) :
 * `land` — l'emoji vient d'apparaître, sa pastille tombe puis tremble ; `hit-a` / `hit-b`
 * — une réaction de plus sur une pastille déjà posée, qui gonfle puis tremble. Deux
 * noms pour un même geste : une animation CSS ne repart que si son NOM change, et
 * deux ajouts de suite doivent trembler deux fois. Un compte qui baisse ne joue rien.
 */
export type ReactionImpact = 'land' | 'hit-a' | 'hit-b';

type ReactionCount = readonly [glyph: string, count: number];

type Memory = {
  readonly key: string;
  readonly counts: ReadonlyMap<string, number>;
  readonly impacts: ReadonlyMap<string, ReactionImpact>;
};

const NONE: ReadonlyMap<string, ReactionImpact> = new Map();

function impactOf(memory: Memory, [glyph, count]: ReactionCount): ReactionImpact | undefined {
  const before = memory.counts.get(glyph);
  const held = memory.impacts.get(glyph);
  if (before === undefined) return 'land';
  if (count <= before) return held;
  return held === 'hit-a' ? 'hit-b' : 'hit-a';
}

export function nextFreshReactions(memory: Memory | null, key: string, reactions: readonly ReactionCount[]): Memory {
  if (memory === null || memory.key !== key) return { key, counts: new Map(reactions), impacts: NONE };
  const same = reactions.length === memory.counts.size && reactions.every(([glyph, count]) => memory.counts.get(glyph) === count);
  if (same) return memory;
  const impacts = reactions.flatMap((reaction) => {
    const impact = impactOf(memory, reaction);
    return impact === undefined ? [] : [[reaction[0], impact] as const];
  });
  return { key, counts: new Map(reactions), impacts: new Map(impacts) };
}

export function useFreshReactions(key: string, reactions: readonly ReactionCount[]): ReadonlyMap<string, ReactionImpact> {
  const memory = useRef<Memory | null>(null);
  memory.current = nextFreshReactions(memory.current, key, reactions);
  return memory.current.impacts;
}
