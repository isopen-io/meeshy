/**
 * **LA LOUPE DU LECTEUR** (#23000, demande porteur du 2026-12-08) — un appui
 * long ou un pincement sur un objet posé met la story en pause et l'ouvre en
 * grand ; fermer reprend la lecture. Loi PURE, sans DOM : l'hôte relève les
 * rectangles peints (`[data-scene-object]`, dans l'ordre de peinture) et la
 * position du doigt, cette fonction désigne l'objet.
 *
 * Se zoome ce qui a un DÉTAIL à voir : le sticker (il s'anime en grand) et le
 * média posé (l'image se zoome, la vidéo joue). Le texte se lit déjà à sa
 * taille, le lieu et le son sont des puces, le dessin couvre la scène entière :
 * le doigt les traverse pour atteindre un objet zoomable dessous.
 */

const ZOOMABLE_KINDS: ReadonlySet<string> = new Set(['sticker', 'media']);

export const OBJECT_ZOOM_MIN = 1;
export const OBJECT_ZOOM_MAX = 5;
export const OBJECT_ZOOM_DOUBLE_TAP = 2.5;

/** Un cran de molette de 300 px multiplie ou divise l'échelle par e. */
const WHEEL_PIXELS_PER_E = 300;

export type ZoomRect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
export type ZoomCandidate = { readonly id: string; readonly kind: string; readonly rect: ZoomRect };
export type ZoomPoint = { readonly x: number; readonly y: number };
export type ZoomPan = { readonly x: number; readonly y: number };

export function isZoomableSceneObject(kind: string): boolean {
  return ZOOMABLE_KINDS.has(kind);
}

const contains = (rect: ZoomRect, point: ZoomPoint): boolean =>
  rect.width > 0 &&
  rect.height > 0 &&
  point.x >= rect.left &&
  point.x <= rect.left + rect.width &&
  point.y >= rect.top &&
  point.y <= rect.top + rect.height;

/** L'objet zoomable le plus HAUT sous le doigt — `candidates` dans l'ordre de peinture. */
export function zoomTargetAt(candidates: readonly ZoomCandidate[], point: ZoomPoint): string | null {
  const hit = candidates.findLast((candidate) => isZoomableSceneObject(candidate.kind) && contains(candidate.rect, point));
  return hit?.id ?? null;
}

export function clampObjectZoom(scale: number): number {
  if (!Number.isFinite(scale)) return OBJECT_ZOOM_MIN;
  return Math.min(OBJECT_ZOOM_MAX, Math.max(OBJECT_ZOOM_MIN, scale));
}

export function wheeledObjectZoom(scale: number, deltaY: number): number {
  return clampObjectZoom(scale * Math.exp(-deltaY / WHEEL_PIXELS_PER_E));
}

export function pinchedObjectZoom(params: { readonly startScale: number; readonly startDistance: number; readonly distance: number }): number {
  if (!(params.startDistance > 0)) return clampObjectZoom(params.startScale);
  return clampObjectZoom((params.startScale * params.distance) / params.startDistance);
}

export function toggledObjectZoom(scale: number): number {
  return scale > OBJECT_ZOOM_MIN ? OBJECT_ZOOM_MIN : OBJECT_ZOOM_DOUBLE_TAP;
}

/** Le déplacement d'une image agrandie s'arrête quand son bord touche celui du cadre. */
export function clampObjectZoomPan(pan: ZoomPan, scale: number, box: { readonly width: number; readonly height: number }): ZoomPan {
  const reachX = ((scale - 1) * box.width) / 2;
  const reachY = ((scale - 1) * box.height) / 2;
  const clamp = (value: number, reach: number) => (reach > 0 ? Math.min(reach, Math.max(-reach, value)) : 0);
  return { x: clamp(pan.x, reachX), y: clamp(pan.y, reachY) };
}
