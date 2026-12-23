import { useEffect, useRef, type RefObject } from 'react';

import { CENTERED_FRAMING, pannedFraming, zoomedFraming, type CardBox, type CardFraming, type CardPixels, type FramingMove } from '@/lib/export/message-card-framing';

/**
 * **CADRER AU DOIGT, DANS L'APERÇU** (#25965, `imager-vue-finale.md` § 5) — on
 * glisse un visuel pour le placer, on pince pour zoomer, un double toucher le
 * recentre. Aucun mode à ouvrir : le geste cadre le visuel posé sous le doigt.
 *
 * Un toucher reste un toucher : le geste ne commence qu'après 6 px, et avale
 * alors le `click` qui suivrait. Au clavier, le visuel ouvert se déplace par
 * les flèches, se zoome par + et −, se recentre par 0.
 */
export type FramedVisual = { readonly id: string; readonly box: CardBox; readonly pixels: CardPixels };
export type FramingWay = 'left' | 'right' | 'up' | 'down';

const SLOP_PX = 6;
/** Un pas de flèche : un douzième du cadre. */
const NUDGE = 1 / 12;
const WHEEL_STEP = 100;
const KEY_ZOOM = 1.2;

const STEP: Readonly<Record<FramingWay, readonly [number, number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export const nudgedFraming = (framing: CardFraming, way: FramingWay, visual: Pick<FramedVisual, 'box' | 'pixels'>): FramingMove =>
  pannedFraming(framing, { dx: STEP[way][0] * visual.box.width * NUDGE, dy: STEP[way][1] * visual.box.height * NUDGE }, visual.pixels, visual.box);

const same = (a: CardFraming, b: CardFraming): boolean => Math.abs(a.zoom - b.zoom) < 1e-6 && Math.abs(a.focusX - b.focusX) < 1e-6 && Math.abs(a.focusY - b.focusY) < 1e-6;

/** Les sens où le visuel ne peut plus glisser : son bord touche déjà celui du cadre. */
export const stuckWays = (framing: CardFraming, visual: Pick<FramedVisual, 'box' | 'pixels'>): readonly FramingWay[] =>
  (Object.keys(STEP) as readonly FramingWay[]).filter((way) => {
    const from = pannedFraming(framing, { dx: 0, dy: 0 }, visual.pixels, visual.box).framing;
    return same(nudgedFraming(from, way, visual).framing, from);
  });

const contains = (box: CardBox, x: number, y: number): boolean => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

/** Le visuel sous le doigt : le dernier peint, donc celui qu'on voit. */
export const visualAt = (visuals: readonly FramedVisual[], x: number, y: number): FramedVisual | null => [...visuals].reverse().find((visual) => contains(visual.box, x, y)) ?? null;

/** Ce que fait une touche sur le visuel ouvert — `null` : la touche n'est pas à lui. */
export function framingOfKey(key: string, framing: CardFraming, visual: Pick<FramedVisual, 'box' | 'pixels'>): FramingMove | null {
  const way = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const)[key as 'ArrowLeft'];
  if (way !== undefined) return nudgedFraming(framing, way, visual);
  if (key === '+' || key === '=') return zoomedFraming(framing, { factor: KEY_ZOOM }, visual.pixels, visual.box);
  if (key === '-') return zoomedFraming(framing, { factor: 1 / KEY_ZOOM }, visual.pixels, visual.box);
  return key === '0' ? { framing: CENTERED_FRAMING, hitEdge: false } : null;
}

type Point = { readonly x: number; readonly y: number };
type Gesture = { readonly visual: FramedVisual; readonly moved: boolean; readonly framing: CardFraming; readonly atEdge: boolean };

export type FramingGestureHost = {
  /** La carte peinte : le geste se lit en pixels de carte, quelle que soit la taille affichée. */
  readonly card: { readonly width: number; readonly height: number } | null;
  readonly visuals: readonly FramedVisual[];
  readonly framingOf: (id: string) => CardFraming;
  /** Le geste a commencé sur ce visuel : sa facette s'ouvre. */
  readonly onTake: (id: string) => void;
  readonly onFrame: (id: string, framing: CardFraming) => void;
  /** Le visuel vient de toucher son bord. */
  readonly onEdge: () => void;
  /** Le visuel sous le doigt qui se pose, même si aucun geste ne suit. */
  readonly onTouch: (id: string | null) => void;
};

export function useFramingGestures(stage: RefObject<HTMLElement | null>, host: FramingGestureHost): void {
  const latest = useRef(host);
  latest.current = host;
  useEffect(() => {
    const element = stage.current;
    if (element === null) return undefined;
    const fingers = new Map<number, Point>();
    let gesture: Gesture | null = null;
    let swallow = false;

    const scale = (): { readonly x: number; readonly y: number; readonly perPx: number } => {
      const frame = element.getBoundingClientRect();
      const card = latest.current.card;
      return { x: frame.left, y: frame.top, perPx: card === null || frame.width === 0 ? 1 : card.width / frame.width };
    };
    const onCard = (point: Point): Point => {
      const { x, y, perPx } = scale();
      return { x: (point.x - x) * perPx, y: (point.y - y) * perPx };
    };
    const settle = (visual: FramedVisual, move: FramingMove, wasAtEdge: boolean) => {
      if (move.hitEdge && !wasAtEdge) latest.current.onEdge();
      latest.current.onFrame(visual.id, move.framing);
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      swallow = false;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.size > 1) return;
      const at = onCard({ x: event.clientX, y: event.clientY });
      const visual = visualAt(latest.current.visuals, at.x, at.y);
      latest.current.onTouch(visual?.id ?? null);
      gesture = visual === null ? null : { visual, moved: false, framing: latest.current.framingOf(visual.id), atEdge: false };
    };

    const onMove = (event: PointerEvent) => {
      const before = fingers.get(event.pointerId);
      if (before === undefined || gesture === null) return;
      const now = { x: event.clientX, y: event.clientY };
      const other = [...fingers.entries()].find(([id]) => id !== event.pointerId)?.[1];
      if (!gesture.moved && other === undefined && Math.hypot(now.x - before.x, now.y - before.y) < SLOP_PX) return;
      if (!gesture.moved) {
        for (const id of fingers.keys()) {
          try {
            element.setPointerCapture(id);
          } catch {
            /* Le doigt s'est déjà levé : le geste suit celui qui reste. */
          }
        }
        latest.current.onTake(gesture.visual.id);
      }
      fingers.set(event.pointerId, now);
      const { visual, framing, atEdge } = gesture;
      const move = other === undefined ? panned(framing, before, now, visual, scale().perPx) : pinched(framing, { before, now, other }, visual, onCard, scale().perPx);
      settle(visual, move, atEdge);
      gesture = { visual, moved: true, framing: move.framing, atEdge: move.hitEdge };
    };

    const onUp = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (fingers.size > 0) return;
      swallow = gesture?.moved === true;
      gesture = null;
    };

    const onClick = (event: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      event.stopPropagation();
      event.preventDefault();
    };

    const onDoubleClick = (event: MouseEvent) => {
      const at = onCard({ x: event.clientX, y: event.clientY });
      const visual = visualAt(latest.current.visuals, at.x, at.y);
      if (visual !== null) latest.current.onFrame(visual.id, CENTERED_FRAMING);
    };

    /* Le pincement d'un pavé tactile arrive en molette avec `ctrlKey` ; une molette seule n'est pas un zoom. */
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      const at = onCard({ x: event.clientX, y: event.clientY });
      const visual = visualAt(latest.current.visuals, at.x, at.y);
      if (visual === null) return;
      event.preventDefault();
      latest.current.onTake(visual.id);
      settle(visual, zoomedFraming(latest.current.framingOf(visual.id), { factor: Math.exp(-event.deltaY / WHEEL_STEP), ...anchorOf(at, visual.box) }, visual.pixels, visual.box), true);
    };

    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('click', onClick, { capture: true });
    element.addEventListener('dblclick', onDoubleClick);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('click', onClick, { capture: true });
      element.removeEventListener('dblclick', onDoubleClick);
      element.removeEventListener('wheel', onWheel);
    };
  }, [stage]);
}

const anchorOf = (at: Point, box: CardBox): { readonly anchorX: number; readonly anchorY: number } => ({ anchorX: (at.x - box.x) / box.width, anchorY: (at.y - box.y) / box.height });

const panned = (framing: CardFraming, before: Point, now: Point, visual: FramedVisual, perPx: number): FramingMove =>
  pannedFraming(framing, { dx: (now.x - before.x) * perPx, dy: (now.y - before.y) * perPx }, visual.pixels, visual.box);

/** Deux doigts : l'écart zoome autour de leur milieu, le milieu qui se déplace emmène le visuel. */
function pinched(framing: CardFraming, fingers: { readonly before: Point; readonly now: Point; readonly other: Point }, visual: FramedVisual, onCard: (point: Point) => Point, perPx: number): FramingMove {
  const { before, now, other } = fingers;
  const reach = Math.hypot(before.x - other.x, before.y - other.y);
  const factor = reach === 0 ? 1 : Math.hypot(now.x - other.x, now.y - other.y) / reach;
  const middle = (point: Point): Point => ({ x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 });
  const zoomed = zoomedFraming(framing, { factor, ...anchorOf(onCard(middle(before)), visual.box) }, visual.pixels, visual.box);
  const moved = panned(zoomed.framing, middle(before), middle(now), visual, perPx);
  return { framing: moved.framing, hitEdge: zoomed.hitEdge || moved.hitEdge };
}
