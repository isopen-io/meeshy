import '@/styles/kit-motion.css';
import '@/styles/kit-segmented.css';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { meeshyMotionRecipe, meeshyMotionSpringCurve } from './meeshy-motion';
import {
  dragTargetIndex,
  dropSpan,
  isSingleSegmentRow,
  nextSegmentIndex,
  renderableOptions,
  segmentTravel,
  tapChangesSelection,
  type MeeshySegmentedKey,
  type MeeshySegmentedSpan,
  type MeeshySegmentedTravel,
} from './meeshy-segmented-law';

export type MeeshySegmentedId = string | number;

export type MeeshySegmentedOption<T extends MeeshySegmentedId = MeeshySegmentedId> = {
  readonly id: T;
  readonly title: string;
  readonly label?: string | undefined;
  readonly controls?: string | undefined;
  readonly icon?: ReactNode;
  readonly currentIcon?: ReactNode;
  readonly marker?: { readonly name: `data-${string}`; readonly value: string } | undefined;
};

export type MeeshySegmentedRole = 'choice' | 'tabs';
export type MeeshySegmentedTone = 'media' | 'theme';

export type MeeshySegmentedProps<T extends MeeshySegmentedId = MeeshySegmentedId> = {
  readonly label?: string | undefined;
  readonly labelledBy?: string | undefined;
  readonly value: T | null | undefined;
  readonly onChange: (value: T) => void;
  readonly options: readonly MeeshySegmentedOption<T>[];
  readonly role?: MeeshySegmentedRole | undefined;
  readonly tone?: MeeshySegmentedTone | undefined;
  readonly disabled?: boolean | undefined;
  readonly pressed?: T | undefined;
  readonly className?: string | undefined;
};

const KEY_NAMES: ReadonlyMap<string, MeeshySegmentedKey> = new Map<string, MeeshySegmentedKey>([
  ['ArrowRight', 'right'],
  ['ArrowLeft', 'left'],
  ['ArrowDown', 'right'],
  ['ArrowUp', 'left'],
  ['Home', 'home'],
  ['End', 'end'],
]);

const VERTICAL_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp']);

const DRAG_SLOP_PX = 8;

const isRtl = (element: HTMLElement): boolean => {
  const declared = element.closest('[dir]')?.getAttribute('dir');
  return declared === undefined || declared === null ? getComputedStyle(element).direction === 'rtl' : declared === 'rtl';
};

type Box = { readonly start: number; readonly top: number; readonly width: number; readonly height: number };

const boxOf = (track: HTMLElement, segment: HTMLElement, rtl: boolean): Box => ({
  start: rtl ? track.clientWidth - segment.offsetLeft - segment.offsetWidth : segment.offsetLeft,
  top: segment.offsetTop,
  width: segment.offsetWidth,
  height: segment.offsetHeight,
});

const spanOf = (box: Box): MeeshySegmentedSpan => ({ minX: box.start, maxX: box.start + box.width });

const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 1);

const dropFrames = (from: Box, to: Box, dir: number): readonly Keyframe[] =>
  meeshyMotionSpringCurve('morph').map((progress) => {
    const drawn = dropSpan({ from: spanOf(from), to: spanOf(to), progress });
    const settled = Math.min(Math.max(progress, 0), 1);
    const top = from.top + (to.top - from.top) * settled;
    const height = from.height + (to.height - from.height) * settled;
    const scaleX = ratio(Math.max(drawn.maxX - drawn.minX, 0), to.width);
    return { transform: `translate3d(${drawn.minX * dir}px, ${top}px, 0) scale(${scaleX}, ${ratio(height, to.height)})` };
  });

type DragState = { readonly pointerId: number; readonly startX: number; readonly dragging: boolean };

type SegmentProps = {
  readonly option: MeeshySegmentedOption;
  readonly index: number;
  readonly role: MeeshySegmentedRole;
  readonly isCurrent: boolean;
  readonly isShown: boolean;
  readonly isPressed: boolean;
  readonly isTabStop: boolean;
  readonly disabled: boolean;
  readonly pick: (index: number) => void;
  readonly register: (index: number, element: HTMLButtonElement | null) => void;
};

function Segment({ option, index, role, isCurrent, isShown, isPressed, isTabStop, disabled, pick, register }: SegmentProps) {
  const isTabs = role === 'tabs';
  const ref = useCallback((element: HTMLButtonElement | null) => register(index, element), [register, index]);
  const glyph = isShown ? (option.currentIcon ?? option.icon) : option.icon;
  return (
    <button
      ref={ref}
      type="button"
      role={isTabs ? 'tab' : 'radio'}
      {...(isTabs ? { 'aria-selected': isCurrent } : { 'aria-checked': isCurrent })}
      aria-controls={option.controls}
      aria-label={option.label}
      tabIndex={isTabStop ? 0 : -1}
      disabled={disabled}
      {...(option.marker === undefined ? {} : { [option.marker.name]: option.marker.value })}
      data-shown={isShown ? '' : undefined}
      data-pressed={isPressed && !isCurrent ? '' : undefined}
      className="kit-seg__face"
      onClick={() => pick(index)}
    >
      {glyph === undefined || glyph === null ? null : (
        <span className="kit-seg__glyph" aria-hidden="true">
          {glyph}
        </span>
      )}
      {option.title}
    </button>
  );
}

const MemoSegment = memo(Segment);

export function MeeshySegmented<T extends MeeshySegmentedId = MeeshySegmentedId>({
  label,
  labelledBy,
  value,
  onChange,
  options,
  role = 'choice',
  tone = 'media',
  disabled = false,
  pressed,
  className,
}: MeeshySegmentedProps<T>) {
  const rendered = renderableOptions(options);
  const ids = rendered.map((option) => option.id);
  const currentIndex = ids.findIndex((id) => id === value);
  const current = currentIndex < 0 ? null : currentIndex;
  const pressedIndex = ids.findIndex((id) => id === pressed);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const shown = dragIndex ?? current;

  const track = useRef<HTMLDivElement | null>(null);
  const pill = useRef<HTMLSpanElement | null>(null);
  const segments = useRef<(HTMLButtonElement | null)[]>([]);
  const observer = useRef<ResizeObserver | null>(null);
  const placedAt = useRef<HTMLButtonElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const swallowClick = useRef(false);
  const latest = useRef({ onChange, ids, current, shown, disabled });
  latest.current = { onChange, ids, current, shown, disabled };

  const place = useCallback((animate: boolean) => {
    const element = track.current;
    const index = latest.current.shown;
    const segment = index === null ? undefined : segments.current[index];
    if (element === null || segment === null || segment === undefined) {
      element?.removeAttribute('data-placed');
      placedAt.current = null;
      return;
    }
    const rtl = isRtl(element);
    const dir = rtl ? -1 : 1;
    const to = boxOf(element, segment, rtl);
    element.style.setProperty('--kit-seg-x', `${to.start}px`);
    element.style.setProperty('--kit-seg-y', `${to.top}px`);
    element.style.setProperty('--kit-seg-w', `${to.width}px`);
    element.style.setProperty('--kit-seg-h', `${to.height}px`);
    element.style.setProperty('--kit-seg-dir', String(dir));
    element.style.setProperty('--kit-seg-origin', rtl ? 'right' : 'left');
    element.setAttribute('data-placed', '');
    const previous = placedAt.current;
    placedAt.current = segment;
    const body = pill.current;
    if (!animate || previous === null || previous === segment || !previous.isConnected || body === null || typeof body.animate !== 'function') return;
    body.getAnimations?.().forEach((running) => running.cancel());
    if (prefersReducedMotion()) {
      const reduced = meeshyMotionRecipe('morph', true);
      body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced.durationMs, easing: reduced.easing }).finished.catch(() => undefined);
      return;
    }
    body.animate([...dropFrames(boxOf(element, previous, rtl), to, dir)], { duration: meeshyMotionRecipe('morph').durationMs, easing: 'linear' }).finished.catch(() => undefined);
  }, []);

  const observe = useCallback(
    (element: Element) => {
      if (typeof ResizeObserver === 'undefined') return;
      observer.current ??= new ResizeObserver(() => place(false));
      observer.current.observe(element);
    },
    [place],
  );

  const register = useCallback(
    (index: number, element: HTMLButtonElement | null) => {
      const before = segments.current[index];
      if (before === element) return;
      if (before !== null && before !== undefined) observer.current?.unobserve(before);
      segments.current[index] = element;
      if (element !== null) observe(element);
    },
    [observe],
  );

  const pick = useCallback((index: number) => {
    const { onChange: change, ids: all, current: now, disabled: off } = latest.current;
    if (!tapChangesSelection({ current: now, target: index, isEnabled: !off })) return;
    const target = all[index];
    if (target === undefined) return;
    impact('light');
    change(target);
  }, []);

  useLayoutEffect(() => {
    place(true);
  }, [shown, rendered.length, place]);

  useEffect(() => {
    const element = track.current;
    if (element !== null) observe(element);
    return () => {
      observer.current?.disconnect();
      observer.current = null;
    };
  }, [observe]);

  if (rendered.length === 0) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = KEY_NAMES.get(event.key);
    const from = segments.current.findIndex((element) => element !== null && element === event.target);
    if (key === undefined || from < 0) return;
    const rtl = isRtl(event.currentTarget) && !VERTICAL_KEYS.has(event.key);
    const target = nextSegmentIndex({ key, index: from, count: ids.length, rtl });
    if (target === null) return;
    event.preventDefault();
    pick(target);
    segments.current[target]?.focus();
  };

  const slideTarget = (clientX: number): number | null => {
    const boxes = segments.current.slice(0, ids.length).flatMap((element) => (element === null || element === undefined ? [] : [element.getBoundingClientRect()]));
    if (boxes.length !== ids.length || !isSingleSegmentRow(boxes.map((box) => box.top))) return null;
    return dragTargetIndex({ x: clientX, spans: boxes.map((box) => ({ minX: box.left, maxX: box.right })) });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swallowClick.current = false;
    drag.current = disabled || event.button !== 0 ? null : { pointerId: event.pointerId, startX: event.clientX, dragging: false };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (state === null || state.pointerId !== event.pointerId) return;
    if (!state.dragging && Math.abs(event.clientX - state.startX) < DRAG_SLOP_PX) return;
    if (!state.dragging) {
      drag.current = { ...state, dragging: true };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    const target = slideTarget(event.clientX);
    if (target !== null && target !== dragIndex) setDragIndex(target);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    drag.current = null;
    if (state === null || state.pointerId !== event.pointerId || !state.dragging) return;
    swallowClick.current = true;
    const target = slideTarget(event.clientX);
    setDragIndex(null);
    if (target !== null) pick(target);
  };

  const onPointerCancel = () => {
    drag.current = null;
    setDragIndex(null);
  };

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  const isRadio = role === 'choice';
  return (
    <div
      ref={track}
      role={isRadio ? 'radiogroup' : 'tablist'}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-disabled={disabled ? true : undefined}
      data-tone={tone}
      className={className === undefined ? 'kit-seg' : `kit-seg ${className}`}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={onClickCapture}
    >
      <span ref={pill} className="kit-seg__pill" aria-hidden="true" />
      {rendered.map((option, index) => (
        <MemoSegment
          key={String(option.id)}
          option={option}
          index={index}
          role={role}
          isCurrent={index === current}
          isShown={index === shown}
          isPressed={index === pressedIndex}
          isTabStop={index === (current ?? 0)}
          disabled={disabled}
          pick={pick}
          register={register}
        />
      ))}
    </div>
  );
}

export type MeeshySegmentedPagesProps<T extends MeeshySegmentedId> = {
  readonly selection: T;
  readonly order: readonly T[];
  readonly children: (id: T) => ReactNode;
  readonly className?: string | undefined;
};

type PagesState<T> = {
  readonly shown: T;
  readonly leaving: T | null;
  readonly travel: MeeshySegmentedTravel | null;
  readonly generation: number;
};

const indexIn = <T,>(order: readonly T[], id: T): number | null => {
  const index = order.indexOf(id);
  return index < 0 ? null : index;
};

export function MeeshySegmentedPages<T extends MeeshySegmentedId>({ selection, order, children, className }: MeeshySegmentedPagesProps<T>) {
  const [state, setState] = useState<PagesState<T>>({ shown: selection, leaving: null, travel: null, generation: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    if (selection === state.shown) return;
    const generation = state.generation + 1;
    setState({ shown: selection, leaving: state.shown, travel: segmentTravel(indexIn(order, state.shown), indexIn(order, selection)), generation });
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setState((now) => (now.generation === generation ? { ...now, leaving: null } : now));
    }, meeshyMotionRecipe('morph', prefersReducedMotion()).durationMs);
  }, [selection, order, state]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <div className={className === undefined ? 'kit-seg-pages' : `kit-seg-pages ${className}`}>
      {state.leaving === null ? null : (
        <div key={String(state.leaving)} className="kit-seg-pages__page" data-phase="exit" data-travel={state.travel ?? undefined} aria-hidden="true" inert>
          {children(state.leaving)}
        </div>
      )}
      <div key={String(state.shown)} className="kit-seg-pages__page" data-phase={state.travel === null ? undefined : 'enter'} data-travel={state.travel ?? undefined}>
        {children(state.shown)}
      </div>
    </div>
  );
}
