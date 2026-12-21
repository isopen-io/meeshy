import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

import { pullCommits, pullOffset, pullProgress } from '@/lib/map/unified-map-pull';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { meeshyMotionRecipe } from './kit/meeshy-motion';

/**
 * **TIRER UNE FICHE DE LA CARTE** (#22715, iso des `DragGesture` progressifs d'`UnifiedMapPersonCardRow` et
 * `UnifiedMapSelfCard` d'iOS) — ce qu'on tire suit le doigt image par image et pâlit avec lui ; relâché avant les trois
 * quarts de sa course, il revient sans effet ; au-delà, `onCommit` conclut. Le geste ne prend le pointeur qu'une fois
 * engagé : un toucher bref garde son clic, un tiré n'en déclenche aucun. Sous « Réduire les animations », le retour
 * prend la recette réduite du kit (bref, sans ressort) — le suivi du doigt, lui, reste : c'est une manipulation directe.
 */

/** Sous ce déplacement, le geste reste un toucher : il ne prend pas le pointeur. */
const ENGAGE_PX = 8;

/** Le retour du geste : le jeton `rise` du kit (iso `meeshyWithMotion(.rise, reduceMotion:)`), sa recette réduite sous « Réduire les animations ». */
const settle = (reduce: boolean): string => {
  const recipe = meeshyMotionRecipe('rise', reduce);
  return `transform ${recipe.durationMs}ms ${recipe.easing}, opacity ${recipe.durationMs}ms ${recipe.easing}`;
};

type Start = { readonly x: number; readonly y: number; readonly pointerId: number };

export type UnifiedMapPull = {
  readonly handlers: {
    readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerUp: () => void;
    readonly onPointerCancel: () => void;
    readonly onClickCapture: (event: { stopPropagation(): void; preventDefault(): void }) => void;
  };
  readonly style: CSSProperties;
};

export function useUnifiedMapPull({ onCommit }: { readonly onCommit: () => void }): UnifiedMapPull {
  const start = useRef<Start | null>(null);
  const latest = useRef(0);
  const swallows = useRef(false);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const reset = (): void => {
    start.current = null;
    latest.current = 0;
    setDragging(false);
    setOffset(0);
  };
  return {
    handlers: {
      onPointerDown: (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        start.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
        swallows.current = false;
      },
      onPointerMove: (event) => {
        const from = start.current;
        if (from === null || from.pointerId !== event.pointerId) return;
        const next = pullOffset({ dx: event.clientX - from.x, dy: event.clientY - from.y });
        if (next > ENGAGE_PX && !swallows.current) {
          swallows.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }
        latest.current = next;
        setDragging(true);
        setOffset(next);
      },
      onPointerUp: () => {
        if (start.current === null) return;
        const commits = pullCommits(latest.current);
        reset();
        if (commits) onCommit();
      },
      onPointerCancel: reset,
      onClickCapture: (event) => {
        if (!swallows.current) return;
        swallows.current = false;
        event.stopPropagation();
        event.preventDefault();
      },
    },
    style: {
      transform: offset === 0 ? undefined : `translateY(${offset}px)`,
      opacity: offset === 0 ? undefined : 1 - 0.4 * pullProgress(offset),
      transition: dragging ? 'none' : settle(prefersReducedMotion()),
    },
  };
}
