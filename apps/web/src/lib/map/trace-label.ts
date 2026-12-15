import type { ScreenPoint } from './fan';

export type TraceSafeArea = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

type Span = { readonly enter: number; readonly leave: number };

const clipAxis = (span: Span | null, start: number, delta: number, min: number, max: number): Span | null => {
  if (span === null) return null;
  if (delta === 0) return start >= min && start <= max ? span : null;
  const toMin = (min - start) / delta;
  const toMax = (max - start) / delta;
  const next = { enter: Math.max(span.enter, Math.min(toMin, toMax)), leave: Math.min(span.leave, Math.max(toMin, toMax)) };
  return next.enter < next.leave ? next : null;
};

export function traceLabelPoint({ from, to, safe }: { readonly from: ScreenPoint; readonly to: ScreenPoint; readonly safe: TraceSafeArea }): ScreenPoint | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  const span = clipAxis(clipAxis({ enter: 0, leave: 1 }, from.x, dx, safe.left, safe.right), from.y, dy, safe.top, safe.bottom);
  if (span === null) return null;
  const middle = Math.min(span.leave, Math.max(span.enter, 0.5));
  return { x: from.x + dx * middle, y: from.y + dy * middle };
}
