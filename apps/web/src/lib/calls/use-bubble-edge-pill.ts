import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';
import { impact, success } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { BUBBLE_INSETS, snapBubble, type BubbleEdge, type BubblePlacement, type Point, type Size } from './call-bubble';
import { awayFromEdge, EDGE_PILL, leavesEdge } from './call-edge-pill';
import { arrivalKeyframes, predictedOffset, type Frame } from './call-reduced-form';

type EdgePillInputs = {
  readonly frame: RefObject<HTMLElement | null>;
  readonly held: boolean;
  readonly placement: BubblePlacement;
  readonly place: (next: BubblePlacement) => void;
  readonly viewport: Size;
  readonly size: Size;
};

/** La forme part au ressort du cadre qu'elle quitte au lâcher, la transformation seule. */
function useMorphFrom(frame: RefObject<HTMLElement | null>, held: boolean, reset: () => void) {
  const [morphFrom, setMorphFrom] = useState<Frame | null>(null);
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null || morphFrom === null) return;
    const reduced = prefersReducedMotion();
    const recipe = meeshyMotionRecipe('morph', reduced);
    element.animate?.(arrivalKeyframes(morphFrom, element.getBoundingClientRect(), reduced), { duration: recipe.durationMs, easing: recipe.easing });
  }, [morphFrom]);
  /* Rouvert puis réduit de nouveau, l'appel rend la vignette : la pilule s'en va avec la réouverture. */
  useEffect(() => {
    if (!held) return undefined;
    return () => {
      reset();
      setMorphFrom(null);
    };
  }, [held]);
  const captureMorph = () => setMorphFrom(frame.current?.getBoundingClientRect() ?? null);
  return { morphFrom, captureMorph, clearMorph: () => setMorphFrom(null) };
}

/** LA PILULE DE BORD (#24348) : le centre vertical qu'elle tient (hors encart haut), ou `null` quand c'est la vignette. */
export function useBubbleEdgePill({ frame, held, placement, place, viewport, size }: EdgePillInputs) {
  const [pill, setPill] = useState<number | null>(null);
  const { morphFrom, captureMorph, clearMorph } = useMorphFrom(frame, held, () => setPill(null));
  const pillCentre = (centre: number): number => Math.min(Math.max(centre, EDGE_PILL.height / 2), viewport.height - EDGE_PILL.height / 2);
  const fractionAt = (edge: BubbleEdge, centre: number): number =>
    snapBubble({ x: edge === 'left' ? 0 : viewport.width, y: centre }, viewport, BUBBLE_INSETS, size).fraction;

  const stow = (centre: number, edge: BubbleEdge) => {
    captureMorph();
    setPill(pillCentre(centre));
    place({ ...placement, edge, fraction: fractionAt(edge, centre) });
    success();
  };
  const unstow = (centre: number) => {
    captureMorph();
    setPill(null);
    place({ ...placement, fraction: fractionAt(placement.edge, centre) });
    impact('light');
  };
  const slide = (centre: number) => {
    captureMorph();
    setPill(pillCentre(centre));
  };
  /** Le lâcher de la pilule tirée : assez loin du bord (ou jetée), elle redevient la vignette ; sinon elle glisse. */
  const release = (moved: Point, velocityX: number) => {
    if (pill === null) return;
    const predictedX = predictedOffset(moved.x, velocityX);
    if (leavesEdge(awayFromEdge(moved.x, placement.edge), awayFromEdge(predictedX, placement.edge))) return unstow(pill + moved.y);
    slide(pill + moved.y);
  };
  return { pill, onEdge: pill !== null, morphFrom, clearMorph, stow, unstow, slide, release };
}
