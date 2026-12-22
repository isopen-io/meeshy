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

type Box = { readonly top: number; readonly height: number; readonly width: number };

const boxOf = (element: HTMLElement): Box => {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, height: rect.height, width: rect.width };
};

/** La hauteur que le média occupe dans une boîte (`object-fit: contain`) ; sans ratio connu, la boîte ne dit rien. */
const fittedHeight = (box: Box, ratio: number | null): number | null => (ratio === null ? null : Math.min(box.height, box.width / ratio));

const mediaRatioOf = (frame: HTMLElement): number | null => {
  const media = frame.querySelector<HTMLElement>('[data-viewer-page]:not([inert]) video, [data-viewer-page]:not([inert]) img');
  const [width, height] = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : media instanceof HTMLImageElement ? [media.naturalWidth, media.naturalHeight] : [0, 0];
  return width > 0 && height > 0 ? width / height : null;
};

const milliseconds = (value: string, fallback: number): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? (value.trim().endsWith('ms') ? parsed : parsed * 1000) : fallback;
};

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
  useLayoutEffect(() => {
    if (shown.current === placement) return;
    shown.current = placement;
    const from = before.current;
    before.current = null;
    const frame = frameRef.current;
    if (from === null || frame === null || !layerAnimates() || frame.style.transform !== '' || frame.hasAttribute('data-dragging')) return;
    const to = boxOf(frame);
    if (to.height <= 0 || (from.top === to.top && from.height === to.height)) return;
    const ratio = mediaRatioOf(frame);
    const fittedFrom = fittedHeight(from, ratio);
    const fittedTo = fittedHeight(to, ratio);
    const scale = fittedFrom !== null && fittedTo !== null && fittedTo > 0 ? fittedFrom / fittedTo : 1;
    const shift = from.top + from.height / 2 - (to.top + to.height / 2);
    const tokens = getComputedStyle(frame);
    frame.animate([{ transform: `translateY(${shift}px) scale(${scale})` }, { transform: 'none' }], {
      duration: milliseconds(tokens.getPropertyValue('--motion-reduced-duration'), 160),
      easing: tokens.getPropertyValue('--motion-reduced').trim() || 'ease-out',
    });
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
  if (shift === 0 || !layerAnimates()) return;
  const tokens = getComputedStyle(reel);
  reel.animate([{ transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' }], {
    duration: milliseconds(tokens.getPropertyValue('--motion-travel-duration'), 560),
    easing: tokens.getPropertyValue('--motion-travel').trim() || 'ease-out',
  });
}
