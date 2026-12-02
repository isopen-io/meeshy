import { useEffect, useRef, type RefObject } from 'react';

import { EDGE_MIN_DISTANCE_PX, edgeSwipeCompletes, readingOffset, startsOnLeadingEdge, type ReadingDirection } from './edge-back-swipe';
import { prefersReducedMotion } from './effects-runner';

/**
 * **LE GLISSÉ DU BORD, SUR L'ÉCRAN** (#21339) — branche la loi pure
 * (`edge-back-swipe.ts`) sur les touchers : l'écran (`target`) suit le doigt
 * image par image, sans passer par React (aucun rendu pendant le geste) ; lâché
 * avant 75 %, il revient ; au-delà, il part, puis `onBack` rend la main au
 * retour de l'historique, qui rouvre la conversation.
 *
 * Les écouteurs sont posés en CAPTURE sur la fenêtre : un geste parti de la
 * lisière est confisqué à l'écran dès qu'il est décidé (ni défilement, ni
 * balayage d'une story ou d'un réel), comme le `highPriorityGesture` d'iOS. Un
 * geste d'abord vertical reste à l'écran. Les pointeurs du même doigt le sont
 * aussi : l'écran reçoit `pointercancel` au moment où le geste est décidé, puis
 * plus rien de ce doigt. Le sens suit `dir` du document.
 */
const EXIT_MS = 220;
const SETTLE_MS = 180;
/** Au-delà, la transformation se lève d'elle-même, même si le retour n'a rien changé. */
const RESET_FALLBACK_MS = 1000;

type Track = {
  readonly startX: number;
  readonly startY: number;
  readonly direction: ReadingDirection;
  claimed: boolean;
  lastX: number;
  lastAt: number;
  velocityX: number;
};

const pointOf = (event: Event, list: 'touches' | 'changedTouches'): { readonly x: number; readonly y: number } | null => {
  const touches = (event as TouchEvent)[list];
  const first = touches?.[0];
  return first === undefined || (list === 'touches' && touches.length !== 1) ? null : { x: first.clientX, y: first.clientY };
};

const directionNow = (): ReadingDirection => (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');

const paint = (element: HTMLElement, offset: number, direction: ReadingDirection, transition: string) => {
  element.style.transition = transition;
  element.style.transform = `translateX(${direction === 'rtl' ? -offset : offset}px)`;
};

const clear = (element: HTMLElement) => {
  element.style.transition = '';
  element.style.transform = '';
};

export function useEdgeBackSwipe(params: { readonly target: RefObject<HTMLElement | null>; readonly enabled: boolean; readonly onBack: () => void }): void {
  const { target, enabled } = params;
  const onBack = useRef(params.onBack);
  onBack.current = params.onBack;

  useEffect(() => {
    if (!enabled) return undefined;
    let track: Track | null = null;
    let pressed: { readonly pointerId: number; readonly target: EventTarget | null } | null = null;
    let confiscated: number | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (run: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, ms);
      timers.add(timer);
    };

    const onStart = (event: Event) => {
      const point = pointOf(event, 'touches');
      const direction = directionNow();
      track =
        point !== null && startsOnLeadingEdge({ x: point.x, width: window.innerWidth, direction })
          ? { startX: point.x, startY: point.y, direction, claimed: false, lastX: point.x, lastAt: Date.now(), velocityX: 0 }
          : null;
    };

    const onMove = (event: Event) => {
      const element = target.current;
      const point = pointOf(event, 'touches');
      if (track === null || element === null || point === null) return;
      const dx = point.x - track.startX;
      const dy = point.y - track.startY;
      if (!track.claimed) {
        if (Math.abs(dy) >= EDGE_MIN_DISTANCE_PX && Math.abs(dy) > Math.abs(dx)) {
          track = null;
          return;
        }
        if (readingOffset({ dx, direction: track.direction }) < EDGE_MIN_DISTANCE_PX) return;
        track.claimed = true;
        confiscate();
      }
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      track.velocityX = (point.x - track.lastX) / Math.max(1, now - track.lastAt);
      track.lastX = point.x;
      track.lastAt = now;
      paint(element, readingOffset({ dx, direction: track.direction }), track.direction, 'none');
    };

    const confiscate = () => {
      if (pressed === null) return;
      const { pointerId, target: pressedTarget } = pressed;
      pressed = null;
      pressedTarget?.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType: 'touch', isPrimary: true }));
      confiscated = pointerId;
    };

    const onPointerDown = (event: PointerEvent) => {
      confiscated = null;
      pressed = event.pointerType === 'touch' ? { pointerId: event.pointerId, target: event.target } : null;
    };

    const onPointerFollow = (event: PointerEvent) => {
      if (confiscated === null || event.pointerId !== confiscated) return;
      event.stopPropagation();
      if (event.type !== 'pointermove') confiscated = null;
    };

    const onEnd = (event: Event) => {
      const element = target.current;
      const ended = track;
      track = null;
      if (ended === null || !ended.claimed || element === null) return;
      event.stopPropagation();
      const point = pointOf(event, 'changedTouches');
      const dx = (point?.x ?? ended.lastX) - ended.startX;
      const width = window.innerWidth;
      const still = prefersReducedMotion();
      if (!edgeSwipeCompletes({ dx, velocityX: ended.velocityX, width, direction: ended.direction })) {
        if (still) return clear(element);
        paint(element, 0, ended.direction, `transform ${SETTLE_MS}ms ease-out`);
        return later(() => clear(element), SETTLE_MS);
      }
      paint(element, width, ended.direction, still ? 'none' : `transform ${EXIT_MS}ms ease-out`);
      later(
        () => {
          window.addEventListener('popstate', () => clear(element), { once: true });
          later(() => clear(element), RESET_FALLBACK_MS);
          onBack.current();
        },
        still ? 0 : EXIT_MS,
      );
    };

    const onCancel = () => {
      const element = target.current;
      if (track?.claimed === true && element !== null) clear(element);
      track = null;
    };

    const capture = { capture: true, passive: false } as const;
    window.addEventListener('touchstart', onStart, capture);
    window.addEventListener('touchmove', onMove, capture);
    window.addEventListener('touchend', onEnd, capture);
    window.addEventListener('touchcancel', onCancel, capture);
    window.addEventListener('pointerdown', onPointerDown, true);
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, onPointerFollow, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.removeEventListener(type, onPointerFollow, true);
      window.removeEventListener('touchstart', onStart, capture);
      window.removeEventListener('touchmove', onMove, capture);
      window.removeEventListener('touchend', onEnd, capture);
      window.removeEventListener('touchcancel', onCancel, capture);
      for (const timer of timers) clearTimeout(timer);
      const element = target.current;
      if (element !== null) clear(element);
    };
  }, [target, enabled]);
}
