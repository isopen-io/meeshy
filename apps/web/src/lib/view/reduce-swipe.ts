import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { swallowNextClick } from './swallow-next-click';

/**
 * RÉDUIRE LA BARRE D'UN GLISSÉ VERS LE BAS (#24424, § D de `docs/product/barre-de-saisie-une-ligne/README.md`) —
 * jumelle de `ComposerReduceSwipeModifier` (iOS).
 *
 * Le glissé ne part que de (+) — jamais du texte, ni d'Envoyer, ni du sticker (D1, retour porteur #24546) ; il suit le
 * doigt et s'annule si l'on relâche avant la fin de sa course (D2, directive des glissements de `apps/ios/CLAUDE.md` :
 * 75 à 90 % de la course). Seul un geste devenu glissé avale le clic qui le suit.
 */
export const REDUCE_SWIPE_COURSE_PX = 64;
export const REDUCE_SWIPE_COMMIT = 0.8;
/** Sous ce déplacement, le geste est un toucher : il ouvre ce que la porte ouvre. */
export const REDUCE_SWIPE_TAP_SLOP_PX = 6;

export const reduceProgress = (dy: number): number => Math.min(1, Math.max(0, dy / REDUCE_SWIPE_COURSE_PX));

export const reduceCommits = (progress: number): boolean => progress >= REDUCE_SWIPE_COMMIT;

/** Le geste devient un glissé quand il descend au-delà de la tolérance, PLUS qu'il ne dérive de côté. Un doigt qui
 * glisse de côté ou vers le haut reste un toucher : son clic agit. */
export const reduceSwipeStarts = (dx: number, dy: number): boolean => dy > REDUCE_SWIPE_TAP_SLOP_PX && dy > Math.abs(dx);

type Drag = { readonly id: number; readonly x: number; readonly y: number; readonly root: HTMLElement | null; moved: boolean };

const rootOf = (element: Element): HTMLElement | null => element.closest<HTMLElement>('[data-composer]');

/**
 * La capture ne se pose qu'une fois le geste devenu un GLISSÉ. Posée dès l'appui, elle détournait le `pointerup` vers
 * la poignée : le navigateur adresse alors le clic à l'ancêtre commun, et le (+) ne s'ouvrait plus sous la souris.
 */
const capture = (target: HTMLElement, pointerId: number): void => {
  if (typeof target.setPointerCapture !== 'function') return;
  try {
    target.setPointerCapture(pointerId);
  } catch {
    /* Un pointeur déjà relâché ne se capture pas : le geste reste un toucher. */
  }
};

const follow = (root: HTMLElement | null, progress: number): void => {
  if (root === null) return;
  root.style.transform = progress === 0 ? '' : `translateY(${Math.round(progress * REDUCE_SWIPE_COURSE_PX * 0.5)}px)`;
  root.style.opacity = progress === 0 ? '' : String(1 - progress * 0.35);
};

export type ReduceSwipeHandlers = {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
};

/**
 * Le geste, branché sur une porte. Le déplacement suit le doigt sur la RACINE du composeur par son style, jamais par
 * un état : aucun rendu pendant le glissé. `onReduce` absent ⇒ aucun geste (l'hôte ne sait pas replier).
 *
 * Le clic qui suit un glissé est avalé à la FENÊTRE (`swallowNextClick`), jamais par un gestionnaire de la porte :
 * la barre qui se replie retire ce gestionnaire avant que le clic n'arrive, et glisser (+) aurait aussi ouvert le panneau.
 */
export function useReduceSwipe(onReduce: (() => void) | null): ReduceSwipeHandlers | null {
  const drag = useRef<Drag | null>(null);
  const releaseSwallow = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseSwallow.current?.(), []);
  const end = (event: ReactPointerEvent<HTMLElement>, commit: boolean) => {
    const current = drag.current;
    if (current === null || current.id !== event.pointerId) return;
    drag.current = null;
    const progress = reduceProgress(event.clientY - current.y);
    follow(current.root, 0);
    if (current.moved) releaseSwallow.current = swallowNextClick();
    if (commit && reduceCommits(progress)) onReduce?.();
  };
  if (onReduce === null) return null;
  return {
    onPointerDown: (event) => {
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, root: rootOf(event.currentTarget), moved: false };
    },
    onPointerMove: (event) => {
      const current = drag.current;
      if (current === null || current.id !== event.pointerId) return;
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      if (!current.moved && !reduceSwipeStarts(dx, dy)) return;
      if (!current.moved) capture(event.currentTarget, event.pointerId);
      current.moved = true;
      follow(current.root, reduceProgress(dy));
    },
    onPointerUp: (event) => end(event, true),
    onPointerCancel: (event) => end(event, false),
  };
}
