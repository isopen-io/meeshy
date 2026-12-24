import type { KeyboardEvent, PointerEvent, RefObject, WheelEvent } from 'react';

import { impact } from '@/lib/view/haptics';

import { callActions } from './call-actions';
import { nudgeBubble, pinchTier, type BubblePlacement, type BubbleTier, type Size } from './call-bubble';
import { bubblePose, vignetteLanding } from './call-bubble-pose';
import { edgeKeyMove } from './call-edge-pill';
import { leaveForm } from './call-bubble-handoff';
import { dockProgress } from './call-reduced-form';
import { useBubbleDrag } from './use-bubble-drag';
import { useBubbleEdgePill } from './use-bubble-edge-pill';
import { useBubblePinch } from './use-bubble-pinch';

/** Le pas des flèches qui font glisser la pilule, en fraction de la hauteur de l'écran (comme `nudgeBubble`). */
const PILL_STEP = 0.1;

type GestureInputs = {
  readonly frame: RefObject<HTMLElement | null>;
  readonly held: boolean;
  readonly ending: boolean;
  readonly placement: BubblePlacement;
  readonly place: (next: BubblePlacement) => void;
  readonly viewport: Size;
  readonly tier: BubbleTier;
  readonly size: Size;
  readonly origin: { readonly left: number; readonly top: number };
};

type Gestures = GestureInputs & {
  readonly drag: ReturnType<typeof useBubbleDrag>;
  readonly pinch: ReturnType<typeof useBubblePinch>;
  readonly edgePill: ReturnType<typeof useBubbleEdgePill>;
  readonly docking: number;
};

/** La vignette devient le bandeau : il part de son cadre. */
function dockBubble(frame: RefObject<HTMLElement | null>): void {
  const element = frame.current;
  if (element !== null) leaveForm('pill', element.getBoundingClientRect());
  impact('light');
  callActions.dock();
}

function pointerHandlers({ frame, placement, place, viewport, tier, size, origin, drag, pinch, edgePill, docking }: Gestures) {
  const { onEdge, pill } = edgePill;
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    const pinching = pinch.down(event, !onEdge);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    edgePill.clearMorph();
    if (pinching) return drag.abandon();
    drag.press(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (pinch.move(event)) return;
    const moved = drag.move(event);
    if (moved !== null && !onEdge && dockProgress(origin.top + moved.y) >= 1 !== docking >= 1) impact('light');
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const scale = pinch.up(event);
    if (scale !== null) {
      place({ ...placement, tier: pinchTier(tier, scale) });
      impact('light');
      return;
    }
    const lift = drag.lift(event);
    if (lift === null) return;
    if (pill !== null) return edgePill.release(lift.moved, lift.atLift.x);
    const landing = vignetteLanding({ lift, origin, size, viewport });
    if (landing.kind === 'dock') return dockBubble(frame);
    if (landing.kind === 'stow') return edgePill.stow(landing.centre, landing.edge);
    place({ ...placement, ...landing.placement });
    impact('light');
  };
  return { onPointerDown, onPointerMove, onPointerUp };
}

function keyHandler({ frame, placement, place, viewport, tier, size, origin, edgePill }: Gestures) {
  const { onEdge, pill } = edgePill;
  return (event: KeyboardEvent<HTMLButtonElement>) => {
    edgePill.clearMorph();
    /* #24348 — l'équivalent clavier de la pilule : vers son bord, la vignette s'y range ; vers l'intérieur, elle en sort. */
    const move = edgeKeyMove({ onEdge, edge: placement.edge, key: event.key });
    if (move !== null) {
      event.preventDefault();
      if (event.repeat && (move === 'stow' || move === 'leave')) return;
      if (move === 'stow') return edgePill.stow(origin.top + size.height / 2, placement.edge);
      if (pill === null) return;
      if (move === 'leave') return edgePill.unstow(pill);
      return edgePill.slide(pill + (move === 'up' ? -PILL_STEP : PILL_STEP) * viewport.height);
    }
    if (onEdge) return;
    /* L'équivalent clavier de la poussée : flèche haut quand la vignette est déjà en haut. */
    if (event.key === 'ArrowUp' && placement.fraction === 0 && !event.repeat) {
      event.preventDefault();
      return dockBubble(frame);
    }
    const next = nudgeBubble({ ...placement, tier }, event.key);
    if (next === null) return;
    event.preventDefault();
    place(next);
  };
}

/** Les gestes de la vignette, un crochet par geste, et la pose qu'ils donnent à dessiner. */
export function useBubbleGestures(inputs: GestureInputs) {
  const { frame, held, ending, placement, place, viewport, tier, size, origin } = inputs;
  const edgePill = useBubbleEdgePill({ frame, held, placement, place, viewport, size });
  const drag = useBubbleDrag();
  const pinch = useBubblePinch();
  const pose = bubblePose({ origin, size, viewport, drag: drag.drag, pill: edgePill.pill, edge: placement.edge, ending });
  const gestures: Gestures = { ...inputs, drag, pinch, edgePill, docking: pose.docking };

  const onClick = () => {
    if (drag.consumeTap()) callActions.expand();
  };
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey || edgePill.onEdge) return;
    event.preventDefault();
    const next = pinch.wheelStep(tier, event.deltaY);
    if (next !== tier) place({ ...placement, tier: next });
  };
  return {
    ...pose,
    drag: drag.drag,
    pinch: pinch.scale,
    onEdge: edgePill.onEdge,
    morphFrom: edgePill.morphFrom,
    handlers: { ...pointerHandlers(gestures), onClick, onKeyDown: keyHandler(gestures) },
    onWheel,
  };
}
