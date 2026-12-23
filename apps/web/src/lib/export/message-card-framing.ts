/**
 * **LE CADRAGE D'UN VISUEL DANS SON CADRE** (#18805, #18807) — LOI PURE, miroir
 * de `MessageCardFraming.swift`, vecteurs
 * `packages/shared/fixtures/imager/framing.vectors.json`.
 *
 * Un ZOOM (×1 : le visuel couvre juste son cadre) et un POINT FOCAL, le point
 * du visuel posé au milieu du cadre. Un visuel cadré COUVRE toujours : le point
 * focal se borne à ce que le zoom permet d'atteindre.
 */
export type CardFraming = { readonly zoom: number; readonly focusX: number; readonly focusY: number };
export type CardBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
export type CardPixels = { readonly width: number; readonly height: number };
export type FramingMove = { readonly framing: CardFraming; readonly hitEdge: boolean };

export const FRAMING_ZOOM_MIN = 1;
export const FRAMING_ZOOM_MAX = 4;
export const CENTERED_FRAMING: CardFraming = { zoom: 1, focusX: 0.5, focusY: 0.5 };

const EPSILON = 1e-9;
const unit = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);

export const framingOf = (zoom: number, focusX = 0.5, focusY = 0.5): CardFraming => ({
  zoom: Number.isFinite(zoom) ? Math.min(FRAMING_ZOOM_MAX, Math.max(FRAMING_ZOOM_MIN, zoom)) : 1,
  focusX: unit(focusX),
  focusY: unit(focusY),
});

export const isCenteredFraming = (framing: CardFraming): boolean => framing.zoom === 1 && framing.focusX === 0.5 && framing.focusY === 0.5;

const drawable = (pixels: CardPixels, box: CardBox): boolean => pixels.width > 0 && pixels.height > 0 && box.width > 0 && box.height > 0;

/** La taille peinte : celle qui couvre juste le cadre, multipliée par le zoom. */
function sizeOf(pixels: CardPixels, box: CardBox, zoom: number): CardPixels {
  const scale = Math.max(box.width / pixels.width, box.height / pixels.height) * zoom;
  return { width: pixels.width * scale, height: pixels.height * scale };
}

/** Le point focal borné sur un axe : la moitié du cadre tient de chaque côté du point. */
function reachable(focus: number, extent: number, window: number): number {
  const half = window / (2 * extent);
  return half >= 0.5 ? 0.5 : Math.min(1 - half, Math.max(half, focus));
}

/** Où peindre le visuel pour qu'il couvre `box` sous ce cadrage. */
export function framedBox(framing: CardFraming, pixels: CardPixels, box: CardBox): CardBox {
  if (!drawable(pixels, box)) return box;
  const size = sizeOf(pixels, box, framing.zoom);
  const x = box.x + (box.width - size.width) / 2 + (0.5 - framing.focusX) * size.width;
  const y = box.y + (box.height - size.height) / 2 + (0.5 - framing.focusY) * size.height;
  return {
    x: Math.min(box.x, Math.max(box.x + box.width - size.width, x)),
    y: Math.min(box.y, Math.max(box.y + box.height - size.height, y)),
    ...size,
  };
}

/** Le doigt a glissé de (`dx`, `dy`) pixels de carte : le visuel le suit, jusqu'à son bord. */
export function pannedFraming(framing: CardFraming, by: { readonly dx: number; readonly dy: number }, pixels: CardPixels, box: CardBox): FramingMove {
  if (!drawable(pixels, box)) return { framing, hitEdge: false };
  const size = sizeOf(pixels, box, framing.zoom);
  const wantedX = reachable(framing.focusX, size.width, box.width) - (Number.isFinite(by.dx) ? by.dx : 0) / size.width;
  const wantedY = reachable(framing.focusY, size.height, box.height) - (Number.isFinite(by.dy) ? by.dy : 0) / size.height;
  const x = reachable(wantedX, size.width, box.width);
  const y = reachable(wantedY, size.height, box.height);
  return { framing: framingOf(framing.zoom, x, y), hitEdge: Math.abs(x - wantedX) > EPSILON || Math.abs(y - wantedY) > EPSILON };
}

/** Un pincement de `factor` autour d'un point du cadre (normalisé) : ce point reste sous les doigts, autant que la couverture le permet. */
export function zoomedFraming(
  framing: CardFraming,
  by: { readonly factor: number; readonly anchorX?: number; readonly anchorY?: number },
  pixels: CardPixels,
  box: CardBox,
): FramingMove {
  const wanted = framing.zoom * (Number.isFinite(by.factor) && by.factor > 0 ? by.factor : 1);
  const next = framingOf(wanted, framing.focusX, framing.focusY);
  const hitEdge = Math.abs(next.zoom - wanted) > EPSILON;
  if (!drawable(pixels, box)) return { framing: next, hitEdge };
  const before = sizeOf(pixels, box, framing.zoom);
  const after = sizeOf(pixels, box, next.zoom);
  const ax = (unit(by.anchorX ?? 0.5) - 0.5) * box.width;
  const ay = (unit(by.anchorY ?? 0.5) - 0.5) * box.height;
  const x = reachable(framing.focusX, before.width, box.width) + ax / before.width - ax / after.width;
  const y = reachable(framing.focusY, before.height, box.height) + ay / before.height - ay / after.height;
  return { framing: framingOf(next.zoom, reachable(x, after.width, box.width), reachable(y, after.height, box.height)), hitEdge };
}
