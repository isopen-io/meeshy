import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';

import { predictedEndOf, type DragSample } from '@/lib/view/drag-velocity';
import { DISMISS_THRESHOLD } from '@/lib/view/media-stage';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LE GESTE COMMUN DES VISIONNEUSES PLEIN ÉCRAN** (#8879,
 * `docs/product/visionneuse-plein-ecran.md` § Gestes).
 *
 * La visionneuse de médias portait sa mécanique dans son corps
 * (`media-viewer.tsx`, `dragRef` + trois gestionnaires) ; le lecteur de
 * stories n'en avait AUCUNE — glisser vers le bas n'y fermait rien, alors que
 * c'est le geste de sortie d'iOS (`StoryViewerView+Canvas.swift`,
 * `.dismissViewer`) et celui de la visionneuse voisine. Deux plein écrans qui
 * ne se quittent pas du même doigt, c'est ce que la directive 2026-09-30
 * nomme.
 *
 * La LOI est pure (`resolveViewerSwipe`) ; le crochet la branche sur le
 * doigt et fait SUIVRE la scène pendant la descente — l'écriture passe par le
 * DOM (`follow.current.style`), jamais par un état : un glissé ne re-rend pas
 * l'écran soixante fois par seconde.
 */

/** Le seuil de fermeture — celui de la visionneuse de médias, UNE valeur (`media-stage.ts`). */
export const VIEWER_DISMISS_PX = DISMISS_THRESHOLD;

/** Le seuil de pagination — indépendant du seuil vertical : tourner une page n'est pas un geste de sortie. */
export const VIEWER_PAGE_PX = 60;

/** Le retour de la scène relâchée sous le seuil — le ressort de la table du kit (`kit-motion.css`). */
export const SETTLE_TRANSITION = 'transform var(--motion-morph-duration) var(--motion-morph)';

/** Au-delà, ce n'est plus un toucher : le clic qui suit le relâcher ne bascule pas le chrome. */
export const VIEWER_TAP_SLOP_PX = 10;

export type ViewerSwipe = 'dismiss' | 'up' | 'next' | 'previous' | 'none';

export function resolveViewerSwipe(params: {
  readonly dx: number;
  readonly dy: number;
  readonly paging: boolean;
  readonly rtl?: boolean;
}): ViewerSwipe {
  const { dx, dy, paging, rtl = false } = params;
  if (Math.abs(dx) > Math.abs(dy)) {
    if (!paging || Math.abs(dx) < VIEWER_PAGE_PX) return 'none';
    const towardsNext = rtl ? dx > 0 : dx < 0;
    return towardsNext ? 'next' : 'previous';
  }
  if (dy >= VIEWER_DISMISS_PX) return 'dismiss';
  if (dy <= -VIEWER_DISMISS_PX) return 'up';
  return 'none';
}

/**
 * **LE GLISSÉ HORIZONTAL SUIVI** (#11198) — l'hôte qui le fournit reçoit
 * l'horizontale à CHAQUE déplacement, puis le relâcher avec sa fin projetée
 * (`predictedEndOf`, `lib/view/drag-velocity.ts`) : la page ne tourne plus au
 * seuil de {@link VIEWER_PAGE_PX}, l'hôte décide. L'axe se FIGE au premier
 * déplacement au-delà du toucher — un glissé né vertical ne tourne rien, un
 * glissé né horizontal ne ferme rien. Absent, rien ne change.
 */
export type ViewerHorizontalDrag = {
  /** `dx` écran depuis l'appui — l'hôte écrit le DOM, jamais un état. */
  readonly onMove: (dx: number) => void;
  readonly onRelease: (release: { readonly dx: number; readonly predictedDx: number }) => void;
  /** Le système a repris le doigt (`pointercancel`) : rien n'est décidé. */
  readonly onCancel: () => void;
};

export type ViewerSwipeOptions = {
  readonly onDismiss: () => void;
  /** Absents tous deux ⇒ la visionneuse ne pagine pas au doigt. */
  readonly onNext?: () => void;
  readonly onPrevious?: () => void;
  /** Un glissé vers le haut — plein cadre pour la visionneuse de médias, rien ailleurs. */
  readonly onUp?: () => void;
  /** L'élément qui DESCEND avec le doigt pendant un glissé de fermeture. */
  readonly follow?: RefObject<HTMLElement | null>;
  /** L'hôte anime sa sortie : sur un glissé qui ferme, la scène reste où le doigt l'a laissée. */
  readonly holdsOnDismiss?: boolean;
  readonly horizontal?: ViewerHorizontalDrag;
  /** `false` quand une feuille est ouverte par-dessus, ou qu'une image est zoomée. */
  readonly enabled?: boolean;
  readonly rtl?: boolean;
};

type PointerHandler = (event: ReactPointerEvent<HTMLElement>) => void;

export type ViewerSwipeBinding = {
  readonly handlers: {
    readonly onPointerDown: PointerHandler;
    readonly onPointerMove: PointerHandler;
    readonly onPointerUp: PointerHandler;
    readonly onPointerCancel: PointerHandler;
  };
  /** Le DERNIER geste a-t-il bougé au-delà du toucher ? Lisible dans le `click` qui suit le relâcher. */
  readonly wasDrag: () => boolean;
};

type Track = {
  readonly startX: number;
  readonly startY: number;
  dx: number;
  dy: number;
  /** Figé au premier déplacement au-delà du toucher — lu seulement avec un glissé horizontal suivi. */
  axis: 'pending' | 'horizontal' | 'vertical';
  readonly samples: DragSample[];
};

export function useViewerSwipe(options: ViewerSwipeOptions): ViewerSwipeBinding {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const track = useRef<Track | null>(null);
  const moved = useRef(false);

  /* LA SCÈNE REVIENT À SA PLACE, ELLE N'Y SAUTE PAS (#21530) : relâchée sous
     le seuil, elle remonte par le ressort du kit ; rien en mouvement réduit. */
  const settle = (): void => {
    const follow = optionsRef.current.follow?.current;
    if (follow === null || follow === undefined) return;
    if (follow.style.transform !== '' && !prefersReducedMotion()) {
      follow.style.transition = SETTLE_TRANSITION;
      const done = (event: Event): void => {
        if (event.target !== follow) return;
        follow.removeEventListener('transitionend', done);
        follow.style.removeProperty('transition');
      };
      follow.addEventListener('transitionend', done);
    }
    follow.style.transform = '';
  };

  const onPointerDown: PointerHandler = (event) => {
    if (optionsRef.current.enabled === false || !event.isPrimary) return;
    track.current = { startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, axis: 'pending', samples: [{ t: event.timeStamp, x: 0 }] };
    optionsRef.current.follow?.current?.style.removeProperty('transition');
    moved.current = false;
  };

  const onPointerMove: PointerHandler = (event) => {
    const current = track.current;
    if (current === null || !event.isPrimary) return;
    current.dx = event.clientX - current.startX;
    current.dy = event.clientY - current.startY;
    current.samples.push({ t: event.timeStamp, x: current.dx });
    if (Math.hypot(current.dx, current.dy) > VIEWER_TAP_SLOP_PX) moved.current = true;
    if (current.axis === 'pending' && moved.current) current.axis = Math.abs(current.dx) > Math.abs(current.dy) ? 'horizontal' : 'vertical';
    const horizontal = optionsRef.current.horizontal;
    if (horizontal !== undefined && current.axis === 'horizontal') {
      horizontal.onMove(current.dx);
      return;
    }
    const follow = optionsRef.current.follow?.current;
    if (follow === null || follow === undefined) return;
    follow.style.transform = Math.abs(current.dy) > Math.abs(current.dx) && current.dy > 0 ? `translateY(${current.dy}px)` : '';
  };

  const onPointerUp: PointerHandler = (event) => {
    const current = track.current;
    track.current = null;
    if (current === null || !event.isPrimary) return;
    const { onDismiss, onNext, onPrevious, onUp, rtl, horizontal, holdsOnDismiss } = optionsRef.current;
    if (horizontal !== undefined && current.axis === 'horizontal') {
      settle();
      const dx = event.clientX - current.startX;
      horizontal.onRelease({ dx, predictedDx: predictedEndOf([...current.samples, { t: event.timeStamp, x: dx }], dx) });
      return;
    }
    const verdict = resolveViewerSwipe({
      dx: current.dx,
      dy: current.dy,
      paging: onNext !== undefined || onPrevious !== undefined,
      ...(rtl === undefined ? {} : { rtl }),
    });
    if (verdict !== 'dismiss' || holdsOnDismiss !== true) settle();
    if (verdict === 'dismiss') onDismiss();
    else if (verdict === 'next') onNext?.();
    else if (verdict === 'previous') onPrevious?.();
    else if (verdict === 'up') onUp?.();
  };

  const onPointerCancel: PointerHandler = () => {
    const current = track.current;
    track.current = null;
    settle();
    if (current?.axis === 'horizontal') optionsRef.current.horizontal?.onCancel();
  };

  return { handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel }, wasDrag: () => moved.current };
}
