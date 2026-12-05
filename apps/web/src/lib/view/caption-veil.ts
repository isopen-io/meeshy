import { LAYER_MOTION_CURVE, LAYER_MOTION_MS } from './layer-presence';

export const CAPTION_VEIL_OPACITY = 0.28;

const VEIL_TRANSITION = `opacity ${LAYER_MOTION_MS}ms ${LAYER_MOTION_CURVE}`;

export function withCaptionVeil<S extends { readonly transition: string }>(
  style: S,
  { expanded, reducedMotion }: { readonly expanded: boolean; readonly reducedMotion: boolean },
): S & { readonly opacity: number } {
  const transition = reducedMotion ? style.transition : style.transition === 'none' ? VEIL_TRANSITION : `${style.transition}, ${VEIL_TRANSITION}`;
  return { ...style, opacity: expanded ? CAPTION_VEIL_OPACITY : 1, transition };
}
