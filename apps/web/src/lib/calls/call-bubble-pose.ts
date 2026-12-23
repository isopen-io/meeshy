/**
 * **LA POSE DE LA VIGNETTE** — ce que le glissé et la pilule tenue donnent à dessiner, et ce que devient la vignette
 * lâchée. Composition PURE des lois de `call-bubble.ts`, `call-reduced-form.ts` et `call-edge-pill.ts` : aucune
 * loi ni aucun seuil ne se déclare ici.
 */

import { BUBBLE_INSETS, glideBubble, snapBubble, type BubbleEdge, type BubblePlacement, type Point, type Size } from './call-bubble';
import { awayFromEdge, becomesPill, edgeOvershoot, edgePillFrame, edgePose, pullOffProgress, pushProgress } from './call-edge-pill';
import { dockFrame, dockProgress, elasticVerticalTranslation, fallbackBand, lastBand, predictedOffset, vignetteFaceOpacity, vignetteRelease, type Frame } from './call-reduced-form';

/** Le rayon de `rounded-card`, d'où partent les coins de la pilule de bord. */
const CARD_RADIUS = 16;

type Origin = { readonly left: number; readonly top: number };

/** Le trajet d'un glissé lâché : le déplacement, l'élan des derniers instants, et celui lu jusqu'au lâcher. */
export type BubbleLift = { readonly moved: Point; readonly velocity: Point; readonly atLift: Point };

export function bubblePose({ origin, size, viewport, drag, pill, edge, ending }: {
  readonly origin: Origin;
  readonly size: Size;
  readonly viewport: Size;
  readonly drag: Point | null;
  readonly pill: number | null;
  readonly edge: BubbleEdge;
  readonly ending: boolean;
}) {
  const onEdge = pill !== null;
  /* #24365 — `origin.top` est la place qui sépare la vignette du bord haut : elle y glisse en vignette, puis résiste, et la poussée qui continue la transforme. */
  const docking = drag === null || ending || onEdge ? 0 : dockProgress(origin.top + drag.y);
  const held2d = drag === null ? null : onEdge ? drag : { x: drag.x, y: elasticVerticalTranslation(drag.y, origin.top) };
  const morph: Frame | null = docking === 0 || held2d === null ? null : dockFrame({ left: origin.left + held2d.x, top: origin.top + held2d.y, ...size }, fallbackBand(viewport, lastBand()), docking);
  /* La vignette sous le doigt : depuis la pilule, elle est centrée à sa hauteur, du même côté. */
  const under: Frame = { left: origin.left + (held2d?.x ?? 0), top: (pill === null ? origin.top : pill - size.height / 2) + (held2d?.y ?? 0), ...size };
  const past = edgeOvershoot(under, viewport.width);
  const pillEdge = onEdge ? edge : past.edge;
  const edging = onEdge ? 1 - (drag === null ? 0 : pullOffProgress(awayFromEdge(drag.x, edge))) : drag === null || docking > 0 || ending ? 0 : pushProgress(past.amount);
  const pose =
    edging === 0
      ? null
      : edgePose({ vignette: under, pill: edgePillFrame({ edge: pillEdge, centerY: under.top + size.height / 2, container: viewport, safeTop: 0, safeBottom: 0 }), edge: pillEdge, vignetteRadius: CARD_RADIUS, progress: edging });
  return { docking, held2d, morph, edging, pose, vignetteShows: vignetteFaceOpacity(docking) * (1 - edging) };
}

export type VignetteLanding =
  | { readonly kind: 'dock' }
  | { readonly kind: 'stow'; readonly centre: number; readonly edge: BubbleEdge }
  | { readonly kind: 'glide'; readonly placement: Pick<BubblePlacement, 'edge' | 'fraction'> };

/** Où finit la vignette lâchée : dans le bandeau, en pilule de bord, ou aimantée au bord le plus proche. */
export function vignetteLanding({ lift: { moved, velocity, atLift }, origin, size, viewport }: {
  readonly lift: BubbleLift;
  readonly origin: Origin;
  readonly size: Size;
  readonly viewport: Size;
}): VignetteLanding {
  const topEdge = origin.top + moved.y;
  if (vignetteRelease({ topEdge, predictedTopEdge: predictedOffset(topEdge, atLift.y) }) === 'dock') return { kind: 'dock' };
  /* #24348 — forcée au-delà d'un bord, ou jetée vers lui, la vignette finit de devenir la pilule. */
  const released: Frame = { left: origin.left + moved.x, top: origin.top + elasticVerticalTranslation(moved.y, origin.top), ...size };
  const now = edgeOvershoot(released, viewport.width);
  const thrown = edgeOvershoot({ ...released, left: released.left + predictedOffset(moved.x, atLift.x) - moved.x }, viewport.width);
  const edge = now.amount > 0 ? now.edge : thrown.edge;
  if (becomesPill(now.amount, thrown.edge === edge ? thrown.amount : 0)) return { kind: 'stow', centre: released.top + size.height / 2, edge };
  /* #19701 — l'élan du lâcher emporte la vignette, puis le bord le plus proche la reçoit, en glissant. */
  const glided = glideBubble(moved, velocity);
  return { kind: 'glide', placement: snapBubble({ x: origin.left + glided.x + size.width / 2, y: origin.top + glided.y + size.height / 2 }, viewport, BUBBLE_INSETS, size) };
}
