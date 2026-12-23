import { useRef, useState } from 'react';

import { wheelTier, type BubbleTier, type Point } from './call-bubble';
import type { BubblePointer } from './use-bubble-drag';

const distance = ([a, b]: readonly Point[]): number => (a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y));

/** LE PINCEMENT de la vignette, et son équivalent à la molette : deux doigts rendent une échelle, puis un palier. */
export function useBubblePinch() {
  const [scale, setScale] = useState<number | null>(null);
  const pointers = useRef<ReadonlyMap<number, Point>>(new Map());
  const from = useRef(0);
  const wheel = useRef(0);

  const keep = ({ pointerId, clientX, clientY }: BubblePointer) => {
    pointers.current = new Map([...pointers.current, [pointerId, { x: clientX, y: clientY }]]);
  };
  /** Rend `true` quand ce doigt est le second et que le pincement commence (`allowed` : la vignette, pas la pilule). */
  const down = (input: BubblePointer, allowed: boolean): boolean => {
    keep(input);
    if (pointers.current.size !== 2 || !allowed) return false;
    from.current = distance([...pointers.current.values()]);
    setScale(1);
    return true;
  };
  /** Rend `true` tant que le pincement tient le geste. */
  const move = (input: BubblePointer): boolean => {
    if (pointers.current.has(input.pointerId)) keep(input);
    if (scale === null) return false;
    if (from.current > 0) setScale(distance([...pointers.current.values()]) / from.current);
    return true;
  };
  /** L'échelle à appliquer si ce lâcher finit un pincement, sinon `null`. */
  const up = ({ pointerId }: BubblePointer): number | null => {
    pointers.current = new Map([...pointers.current].filter(([id]) => id !== pointerId));
    if (scale !== null) setScale(null);
    return scale;
  };
  const wheelStep = (tier: BubbleTier, deltaY: number): BubbleTier => {
    const next = wheelTier(tier, wheel.current, deltaY);
    wheel.current = next.accumulated;
    return next.tier;
  };
  return { scale, down, move, up, wheelStep };
}
