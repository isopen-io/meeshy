import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LA VISIONNEUSE ENTRE, SORT ET CHANGE DE CADRE EN MOUVEMENT** (#21530,
 * miroir de la montée et de la descente de `fullScreenCover` et du
 * `withAnimation(.easeInOut)` de `+Presentation.swift`). Sa mécanique vit ici,
 * hors de `media-viewer.tsx` (#21601).
 *
 * Rien ne se joue sans moteur d'animation ni sous « Réduire les animations » :
 * la couche paraît et part d'un bloc, comme avant.
 */
const layerAnimates = (): boolean => typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.animate === 'function' && !prefersReducedMotion();

export type ViewerLeaveKind = 'close' | 'drag';

/** Ce que la descente ajoute au doigt pendant le fondu de sortie d'un glissé. */
export const DRAG_EXIT_PX = 160;

const descentOf = (transform: string): number => Number(/translateY\((-?[\d.]+)px\)/.exec(transform)?.[1] ?? 0);

export type ViewerLeave = {
  /** Fermer par la croix ou Échap : fondu et descente, puis `onClose`. Une seconde demande ferme tout de suite. */
  readonly close: () => void;
  /** Fermer par un glissé au-delà du seuil : la scène poursuit sa descente sous le fondu. */
  readonly dismissByDrag: () => void;
  readonly layer: {
    readonly 'data-enters'?: '';
    readonly 'data-leaving'?: ViewerLeaveKind;
    readonly inert?: true;
  };
  readonly style: CSSProperties;
};

export function useViewerLeave({ frameRef, onClose, enters }: { readonly frameRef: RefObject<HTMLElement | null>; readonly onClose: () => void; readonly enters: boolean }): ViewerLeave {
  const [entering] = useState(() => enters && layerAnimates());
  const [leaving, setLeaving] = useState<ViewerLeaveKind | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const leave = (kind: ViewerLeaveKind): void => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
      onCloseRef.current();
      return;
    }
    if (!layerAnimates()) {
      onCloseRef.current();
      return;
    }
    const frame = frameRef.current;
    if (kind === 'drag' && frame !== null) {
      frame.style.transition = `transform ${LAYER_MOTION_MS}ms var(--motion-reduced)`;
      frame.style.transform = `translateY(${descentOf(frame.style.transform) + DRAG_EXIT_PX}px)`;
    }
    setLeaving(kind);
    timer.current = setTimeout(() => {
      timer.current = null;
      onCloseRef.current();
    }, LAYER_MOTION_MS);
  };

  return {
    close: () => leave('close'),
    dismissByDrag: () => leave('drag'),
    layer: { ...(entering ? { 'data-enters': '' as const } : {}), ...(leaving === null ? {} : { 'data-leaving': leaving, inert: true as const }) },
    style: { '--viewer-leave-ms': `${LAYER_MOTION_MS}ms` } as CSSProperties,
  };
}

export type Box = { readonly top: number; readonly height: number; readonly width: number };

const boxOf = (element: HTMLElement): Box => {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, height: rect.height, width: rect.width };
};

/* Le geste du cadre et de la pellicule (#21663) : chargé à l'ouverture, joué
   après un geste. Tant qu'il n'est pas là, le cadre change de boîte d'un bloc,
   comme sous « Réduire les animations ». */
let gestures: typeof import('./viewer-frame-glide') | null = null;
export const preloadViewerGestures = (): Promise<void> =>
  import('./viewer-frame-glide').then((module) => {
    gestures = module;
  });

/**
 * LE CADRE REJOINT SA NOUVELLE BOÎTE (FLIP) — quand le plateau bascule entre
 * cadré et plein cadre, les barres quittent le flux et le cadre change de
 * boîte dans le même rendu. Sa boîte d'avant se lit PENDANT le rendu (le
 * document n'a pas encore changé), celle d'après dans l'effet de mise en page ;
 * l'écart se joue à l'envers vers l'identité, en `transform` seul, par
 * `element.animate` — jamais par le `style.transform` que le glissé écrit.
 */
export function useStageFlip(frameRef: RefObject<HTMLElement | null>, placement: string): void {
  const shown = useRef(placement);
  const before = useRef<Box | null>(null);
  if (shown.current !== placement && before.current === null && frameRef.current !== null) before.current = boxOf(frameRef.current);
  useEffect(() => {
    void preloadViewerGestures();
  }, []);
  useLayoutEffect(() => {
    if (shown.current === placement) return;
    shown.current = placement;
    const from = before.current;
    before.current = null;
    const frame = frameRef.current;
    if (from === null || frame === null || gestures === null || !layerAnimates() || frame.style.transform !== '' || frame.hasAttribute('data-dragging')) return;
    const to = boxOf(frame);
    if (to.height <= 0 || (from.top === to.top && from.height === to.height)) return;
    gestures.playStageFlip(frame, from, to);
  }, [placement, frameRef]);
}

/**
 * **LA PELLICULE SE RECENTRE EN GLISSANT** (#21551, #21631) — la bande saute à
 * sa nouvelle position d'un coup, si bien que son `onScroll` ne voit jamais de
 * page intermédiaire ; puis son contenu rejoue l'écart à l'envers vers
 * l'identité, en `transform` seul, au pas de la page (`--motion-travel`).
 * `shift` est l'écart de `scrollLeft` (négatif de droite à gauche).
 */
export function glideFilmstrip(reel: HTMLElement, shift: number): void {
  if (shift === 0 || gestures === null || !layerAnimates()) return;
  gestures.playFilmstripGlide(reel, shift);
}
