import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { DATE_RAIL, dateRailFraction, dateRailIndexAt, dateRailIsShown, dateRailSections, dateRailShown, dateRailStep } from '@/lib/view/date-rail';
import type { SceneMonth } from '@/lib/view/meeshy-space';

import { INK_2, QUIET_FOCUS } from './kernel/kernel-parts';

/** La marge que la liste laisse à la poignée, en plus de celle du panneau. */
export const DATE_RAIL_ROOM = 26;
const PANEL_MARGIN = 16;
const INSET = 8;
/** Sous cette hauteur, la piste n'a plus où glisser. */
const SHORTEST = 72;
const TRACK_INSET = 4;
const YEAR_HEIGHT = 12;
/** Le titre d'une section compte pour montrée dès qu'il est sous le bord du panneau. */
const UNDER_THE_EDGE = 24;

type Box = { readonly top: number; readonly height: number };
const NO_BOX: Box = { top: 0, height: 0 };

const sectionOf = (list: HTMLElement | null, { key }: SceneMonth): HTMLElement | undefined => [...(list?.querySelectorAll<HTMLElement>('[data-scene-section]') ?? [])].find((section) => section.dataset.sceneSection === key);

/** Où la piste se tient : le long de ce que la liste montre du panneau. */
function boxOf(body: HTMLElement, list: HTMLElement): Box {
  if (body.scrollHeight <= body.clientHeight) return NO_BOX;
  const bounds = list.getBoundingClientRect();
  const edge = body.getBoundingClientRect().top;
  const top = Math.max(0, bounds.top - edge);
  const end = Math.min(body.clientHeight, bounds.bottom - edge);
  /* Une position collante se compte sous la marge intérieure du panneau. */
  const padding = Number.parseFloat(getComputedStyle(body).paddingTop) || 0;
  return { top: top - padding, height: Math.max(0, end - top - 2 * INSET) };
}

/** Le mois que la liste montre, et le saut vers un autre. */
function useShownMonth(holder: RefObject<HTMLDivElement | null>, months: readonly SceneMonth[]) {
  const [box, setBox] = useState(NO_BOX);
  /** Sous le doigt, la piste garde sa place : la liste défile, le mois visé ne se dérobe pas. */
  const isHeld = useRef(false);
  const [current, setCurrent] = useState(0);
  /** En bas de liste, un mois court ne remonte pas jusqu'en haut : le mois choisi reste dit tant que rien n'a défilé depuis. */
  const chosen = useRef<{ readonly index: number; readonly scrollTop: number } | null>(null);
  const partsOf = useCallback(() => ({ list: holder.current?.parentElement ?? null, body: holder.current?.closest<HTMLElement>('[data-own-body]') ?? null }), [holder]);
  const read = useCallback((): void => {
    const { list, body } = partsOf();
    if (list === null || body === null) return;
    const next = boxOf(body, list);
    if (!isHeld.current) setBox((held) => (held.top === next.top && held.height === next.height ? held : next));
    if (chosen.current !== null && Math.abs(chosen.current.scrollTop - body.scrollTop) < 2) return setCurrent(chosen.current.index);
    chosen.current = null;
    const edge = body.getBoundingClientRect().top + UNDER_THE_EDGE;
    const passed = months.findLastIndex((month) => (sectionOf(list, month)?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY) <= edge);
    setCurrent(Math.max(0, passed));
  }, [partsOf, months]);
  useLayoutEffect(read, [read]);
  useEffect(() => {
    const { list, body } = partsOf();
    if (list === null || body === null) return;
    let frame = 0;
    const soon = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    const resized = new ResizeObserver(soon);
    resized.observe(body);
    resized.observe(list);
    body.addEventListener('scroll', soon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      body.removeEventListener('scroll', soon);
    };
  }, [partsOf, read]);
  const jump = (index: number): void => {
    const { list, body } = partsOf();
    const month = months[index];
    const section = month === undefined ? undefined : sectionOf(list, month);
    if (body === null || section === undefined) return;
    body.scrollTop += section.getBoundingClientRect().top - body.getBoundingClientRect().top - INSET;
    chosen.current = { index, scrollTop: body.scrollTop };
    setCurrent(index);
  };
  const hold = (next: boolean): void => {
    isHeld.current = next;
    if (!next) read();
  };
  const enter = (index: number): HTMLElement | null => {
    const month = months[index];
    return month === undefined ? null : (sectionOf(partsOf().list, month)?.querySelector('button') ?? null);
  };
  return { box, current, isHeld, hold, jump, enter };
}

const older = (shown: number, count: number): number | null => dateRailStep(shown, count, 'next');
const newer = (shown: number, count: number): number | null => dateRailStep(shown, count, 'previous');
const KEYS: Readonly<Record<string, (shown: number, count: number) => number | null>> = { ArrowDown: older, ArrowLeft: older, ArrowUp: newer, ArrowRight: newer, Home: () => 0, End: (_, count) => count - 1 };

const PILL: CSSProperties = { position: 'absolute', borderRadius: 999, border: '1px solid transparent' };

function Track({ months, fraction, height }: { readonly months: readonly SceneMonth[]; readonly fraction: number; readonly height: number }) {
  const years = dateRailSections(months.map(({ year }) => year), height - YEAR_HEIGHT);
  return (
    <>
      <span style={{ ...PILL, insetBlock: 0, insetInlineEnd: TRACK_INSET, width: DATE_RAIL.track, backgroundColor: 'var(--color-ios-fill)' }} />
      <span style={{ ...PILL, top: fraction * (height - DATE_RAIL.thumbHeight), insetInlineEnd: TRACK_INSET - (DATE_RAIL.thumbWidth - DATE_RAIL.track) / 2, width: DATE_RAIL.thumbWidth, height: DATE_RAIL.thumbHeight, backgroundColor: 'var(--accent)' }} />
      {years.map((year) => (
        <span key={year.label} aria-hidden="true" data-date-year className="tabular-nums" style={{ ...INK_2, position: 'absolute', top: year.fraction * (height - YEAR_HEIGHT), insetInlineEnd: TRACK_INSET + DATE_RAIL.thumbWidth, fontSize: 10, lineHeight: `${YEAR_HEIGHT}px` }}>
          {year.label}
        </span>
      ))}
    </>
  );
}

/** Le focus du clavier cerne la piste seule : autour de toute la zone, il barrerait les années. */
const RING: CSSProperties = { position: 'absolute', insetBlock: 0, insetInlineEnd: 0, width: TRACK_INSET + DATE_RAIL.thumbWidth, borderRadius: 8, outline: '2px solid var(--color-ios-ink)', outlineOffset: -1 };

/** Le mois visé, à côté du doigt qui le cache. */
function Bubble({ name, top }: { readonly name: string; readonly top: number }) {
  return (
    <span aria-hidden="true" data-date-bubble className="rounded-chip px-3 py-1 text-caption font-semibold whitespace-nowrap" style={{ position: 'absolute', top, insetInlineEnd: DATE_RAIL.zone + INSET, backgroundColor: 'var(--accent)', color: 'var(--accent-ink, var(--color-ios-on-brand))', pointerEvents: 'none' }}>
      {name}
    </span>
  );
}

/** Les deux façons de la tirer : au doigt n'importe où sur sa zone, au clavier de mois en mois. */
function useHandle(holder: RefObject<HTMLDivElement | null>, months: readonly SceneMonth[]) {
  const [dragged, setDragged] = useState<number | null>(null);
  const [isTyped, setIsTyped] = useState(false);
  const { box, current, isHeld, hold, jump, enter } = useShownMonth(holder, months);
  const count = months.length;
  const shown = dateRailShown({ dragged, current, count }) ?? 0;
  const point = (event: PointerEvent<HTMLDivElement>): void => {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const index = dateRailIndexAt(event.clientY - top, height, count);
    if (index === null || index === dragged) return;
    setDragged(index);
    jump(index);
  };
  const release = (): void => {
    hold(false);
    setDragged(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Tab') {
      const entry = event.shiftKey ? null : enter(shown);
      if (entry === null) return;
      event.preventDefault();
      return entry.focus();
    }
    const target = KEYS[event.key]?.(shown, count);
    if (target === undefined) return;
    event.preventDefault();
    setIsTyped(true);
    if (target !== null) jump(target);
  };
  const handlers = {
    onKeyDown,
    onFocus: () => setIsTyped(!isHeld.current),
    onBlur: () => setIsTyped(false),
    onPointerDown: (event: PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return;
      hold(true);
      setIsTyped(false);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      point(event);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>): void => {
      if (isHeld.current) point(event);
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
  return { box, shown, isDragged: dragged !== null, isTyped, handlers };
}

/**
 * LA POIGNÉE PAR DATE (`MeeshyAddPanelScroller`, K56) : une piste fine dans la marge, ses années, un curseur au mois montré.
 * Tirée, elle saute de mois en mois et une bulle le nomme ; au clavier, une flèche mène au mois voisin, et Tab entre dans la
 * publication montrée. Haut = plus récent : c'est aussi l'incrément qu'envoient VoiceOver et TalkBack.
 */
export function DateRail({ months, label }: { readonly months: readonly SceneMonth[]; readonly label: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const { box, shown, isDragged, isTyped, handlers } = useHandle(holder, months);
  const count = months.length;
  const fraction = dateRailFraction(shown, count);
  const name = months[shown]?.label ?? '';
  return (
    <div ref={holder} style={{ position: 'sticky', top: box.top, height: 0, zIndex: 1 }}>
      {dateRailIsShown(count) && box.height >= SHORTEST ? (
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={count - 1 - shown}
          aria-valuetext={name}
          className={QUIET_FOCUS}
          style={{ position: 'absolute', top: INSET, insetInlineEnd: -(PANEL_MARGIN + DATE_RAIL_ROOM), width: DATE_RAIL.zone, height: box.height, cursor: 'pointer', touchAction: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
          {...handlers}
        >
          <Track months={months} fraction={fraction} height={box.height} />
          {isTyped ? <span data-date-focus style={RING} /> : null}
          {isDragged || isTyped ? <Bubble name={name} top={fraction * (box.height - DATE_RAIL.thumbHeight)} /> : null}
        </div>
      ) : null}
    </div>
  );
}
