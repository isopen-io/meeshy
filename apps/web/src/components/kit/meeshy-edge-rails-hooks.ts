import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject, type SyntheticEvent } from 'react';

import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import {
  meeshyEdgeRailStep,
  meeshyEdgeRailsExited,
  meeshyEdgeRailsPresenceOf,
  meeshyEdgeRailsSettled,
  meeshyEdgeRailsWants,
  type MeeshyEdgeRailsPresence,
} from './meeshy-edge-rails-model';
import { MEESHY_EDGE_RAILS_RECIPE, meeshyEdgeRailsScrolls, meeshyEdgeRailsSlideDuration } from './meeshy-edge-rails-recipe';

/**
 * K12 · MeeshyEdgeRails — LES TROIS MÉCANISMES QUI VIVENT DANS LE NAVIGATEUR.
 *
 * La présence d'un rail court (monté à la demande, à sa place une image plus tard,
 * démonté après sa sortie), le fondu court que « réduire les animations » demande
 * (joué par Web Animations : la feuille qui coupe les transitions ne l'éteint pas),
 * et l'état de défilement (écrit sur l'élément, jamais dans un état React : un
 * rail qui défile ne se re-rend pas). Démonté, rien ne reste : ni minuteur, ni
 * animation, ni observateur.
 */
export function useMeeshyEdgeRailPresence<Content>(
  wanted: Content | null,
  same: (a: Content, b: Content) => boolean,
  beforeExit: () => void,
): MeeshyEdgeRailsPresence<Content> {
  const [presence, setPresence] = useState<MeeshyEdgeRailsPresence<Content>>(() => meeshyEdgeRailsPresenceOf(wanted));
  const latest = useRef({ same, beforeExit });
  latest.current = { same, beforeExit };

  useEffect(() => {
    setPresence((current) => meeshyEdgeRailsWants(current, wanted, latest.current.same));
  }, [wanted]);

  useEffect(() => {
    if (presence.phase === 'entering') {
      const frame = requestAnimationFrame(() => setPresence(meeshyEdgeRailsSettled));
      return () => cancelAnimationFrame(frame);
    }
    if (presence.phase === 'leaving') {
      const timer = setTimeout(() => {
        latest.current.beforeExit();
        setPresence(meeshyEdgeRailsExited);
      }, meeshyEdgeRailsSlideDuration(prefersReducedMotion()));
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [presence.phase]);

  return presence;
}

export function useMeeshyEdgeRailFade(ref: RefObject<HTMLElement | null>, opacity: number, ready: boolean): void {
  const previous = useRef<number | null>(null);
  const running = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    const before = previous.current;
    previous.current = ready ? opacity : null;
    if (!ready || element === null || before === null || before === opacity) return;
    if (!prefersReducedMotion() || typeof element.animate !== 'function') return;
    const from = running.current === null ? before : Number.parseFloat(getComputedStyle(element).opacity);
    running.current?.cancel();
    const playing = element.animate([{ opacity: from }, { opacity }], { duration: MEESHY_EDGE_RAILS_RECIPE.reducedFadeMs, easing: 'linear' });
    playing.finished.catch(() => undefined);
    running.current = playing;
  }, [ref, opacity, ready]);

  useEffect(
    () => () => {
      running.current?.cancel();
      running.current = null;
    },
    [],
  );
}

export function useMeeshyEdgeRailScroll(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || element === null) return undefined;
    let written = '';
    const measure = (): void => {
      const scrolls = meeshyEdgeRailsScrolls(element.scrollHeight, element.clientHeight);
      const atStart = element.scrollTop <= 0;
      const atEnd = element.scrollTop + element.clientHeight >= element.scrollHeight - 0.5;
      const fade = MEESHY_EDGE_RAILS_RECIPE.edgeFade;
      const start = `${scrolls && !atStart ? fade : 0}px`;
      const end = `${scrolls && !atEnd ? fade : 0}px`;
      const state = `${scrolls}|${start}|${end}`;
      if (state === written) return;
      written = state;
      if (scrolls) element.setAttribute('data-scrolls', '');
      else element.removeAttribute('data-scrolls');
      element.style.setProperty('--kit-rail-fade-start', start);
      element.style.setProperty('--kit-rail-fade-end', end);
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [ref, enabled]);
}

export type MeeshyEdgeRailGesture = {
  readonly handlers: {
    readonly onPointerDown?: (event: PointerEvent) => void;
    readonly onPointerMove?: (event: PointerEvent) => void;
    readonly onPointerUp?: () => void;
    readonly onPointerCancel?: () => void;
    readonly onPointerLeave?: () => void;
    readonly onContextMenu?: (event: SyntheticEvent) => void;
  };
  readonly consumeTap: () => boolean;
};

const NO_GESTURE: MeeshyEdgeRailGesture = { handlers: {}, consumeTap: () => false };

export function useMeeshyEdgeRailGesture(onLong: (() => void) | undefined): MeeshyEdgeRailGesture {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const fired = useRef(false);
  const latest = useRef(onLong);
  latest.current = onLong;
  const watches = onLong !== undefined;

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );

  return useMemo<MeeshyEdgeRailGesture>(() => {
    if (!watches) return NO_GESTURE;
    const stop = (): void => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      origin.current = null;
    };
    const perform = (): void => latest.current?.();
    return {
      consumeTap: () => {
        if (!fired.current) return false;
        fired.current = false;
        return true;
      },
      handlers: {
        onPointerDown: (event) => {
          if (event.button > 0) return;
          fired.current = false;
          origin.current = { x: event.clientX, y: event.clientY };
          timer.current = setTimeout(() => {
            timer.current = null;
            fired.current = true;
            perform();
          }, MEESHY_EDGE_RAILS_RECIPE.longPressMs);
        },
        onPointerMove: (event) => {
          const from = origin.current;
          if (from !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) > MEESHY_EDGE_RAILS_RECIPE.longPressMaxMovement) stop();
        },
        onPointerUp: stop,
        onPointerCancel: stop,
        onPointerLeave: stop,
        onContextMenu: (event) => {
          event.preventDefault();
          const isHolding = origin.current !== null;
          stop();
          if (fired.current) return;
          fired.current = isHolding;
          perform();
        },
      },
    };
  }, [watches]);
}

const STOPS = 'button:not(:disabled), [data-kit-rail-stop]';

export const onMeeshyEdgeRailKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)];
  const focused = stops.findIndex((stop) => stop === document.activeElement || stop.contains(document.activeElement));
  const next = meeshyEdgeRailStep({ key: event.key, index: focused, count: stops.length });
  const target = next === null ? undefined : stops[next];
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
};

export const meeshyEdgeRailsLargeText = (rootFontPx: number): boolean => rootFontPx >= 24;

export const readMeeshyEdgeRailsLargeText = (): boolean =>
  typeof document !== 'undefined' && meeshyEdgeRailsLargeText(Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
