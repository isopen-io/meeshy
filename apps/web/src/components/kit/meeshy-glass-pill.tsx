import '@/styles/kit-glass-pill.css';
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import {
  meeshyGlassPillCarriesGlass,
  meeshyGlassPillFit,
  meeshyGlassPillPresenceRule,
  meeshyGlassPillRecipe,
  meeshyGlassPillStep,
  meeshyGlassPillWidth,
  type MeeshyGlassPillLayout,
  type MeeshyGlassPillPresence,
  type MeeshyGlassPillSize,
} from './meeshy-glass-pill-recipe';
import { MeeshyGlass, MeeshyGlassScope, useMeeshyGlassHost, type MeeshyGlassTone } from './meeshy-glass-tone';

export {
  MEESHY_GLASS_PILL_PRESENCES,
  meeshyGlassPillBottomMargin,
  meeshyGlassPillCarriesGlass,
  meeshyGlassPillEasing,
  meeshyGlassPillFit,
  meeshyGlassPillMorph,
  meeshyGlassPillPlace,
  meeshyGlassPillPresenceRule,
  meeshyGlassPillRecipe,
  meeshyGlassPillRequiredWidth,
  meeshyGlassPillRowOffsets,
  meeshyGlassPillRowWidth,
  meeshyGlassPillStep,
  meeshyGlassPillWidth,
  type MeeshyGlassPillBox,
  type MeeshyGlassPillFitInput,
  type MeeshyGlassPillFitResult,
  type MeeshyGlassPillLayout,
  type MeeshyGlassPillMorphPlan,
  type MeeshyGlassPillPresence,
  type MeeshyGlassPillSize,
} from './meeshy-glass-pill-recipe';

type Engine = typeof import('./meeshy-glass-pill-morph');

let loadedEngine: Engine | null = null;

export const loadMeeshyGlassPillMorph = (): Promise<Engine> => import('./meeshy-glass-pill-morph').then((module) => (loadedEngine = module));

type IdleHost = Partial<Pick<Window, 'requestIdleCallback' | 'cancelIdleCallback'>>;

const whenIdle = (task: () => void): (() => void) => {
  const host: IdleHost = window;
  const { requestIdleCallback: request, cancelIdleCallback: cancel } = host;
  if (typeof request === 'function' && typeof cancel === 'function') {
    const id = request.call(window, task);
    return () => cancel.call(window, id);
  }
  const id = setTimeout(task, 0);
  return () => clearTimeout(id);
};

function useMorphEngine(wanted: boolean): Engine | null {
  const [engine, arrived] = useState(loadedEngine);
  useEffect(() => {
    if (engine !== null) return undefined;
    let live = true;
    const load = (): void => void loadMeeshyGlassPillMorph().then((module) => live && arrived(module), () => undefined);
    const cancel = wanted ? (load(), () => undefined) : whenIdle(load);
    return () => {
      live = false;
      cancel();
    };
  }, [engine, wanted]);
  return engine;
}

const hasNode = (node: ReactNode): boolean => node !== undefined && node !== null && node !== false && node !== '';

const ROVING_ITEMS = 'button:not(:disabled), a[href], [role="button"]:not([aria-disabled="true"])';

const itemsOf = (toolbar: HTMLElement): readonly HTMLElement[] => [...toolbar.querySelectorAll<HTMLElement>(ROVING_ITEMS)];

const isRtl = (element: HTMLElement): boolean => typeof getComputedStyle === 'function' && getComputedStyle(element).direction === 'rtl';

function useRovingToolbar(toolbar: { readonly current: HTMLElement | null }, mounted: boolean): void {
  useEffect(() => {
    const element = toolbar.current;
    if (element === null) return undefined;
    let current: HTMLElement | null = null;
    const settle = (): void => {
      const items = itemsOf(element);
      const stop = current !== null && items.includes(current) ? current : (items[0] ?? null);
      current = stop;
      for (const item of items) item.tabIndex = item === stop ? 0 : -1;
    };
    const onFocusIn = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const hit = itemsOf(element).find((item) => item === target || item.contains(target));
      if (hit === undefined || hit === current) return;
      current = hit;
      settle();
    };
    settle();
    element.addEventListener('focusin', onFocusIn);
    const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(settle);
    watch?.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      watch?.disconnect();
    };
  }, [toolbar, mounted]);
}

const onToolbarKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
  const toolbar = event.currentTarget;
  const items = itemsOf(toolbar);
  const focused = typeof document === 'undefined' ? null : document.activeElement;
  const index = items.findIndex((item) => item === focused || (focused !== null && item.contains(focused)));
  const next = meeshyGlassPillStep({ key: event.key, index, count: items.length, rtl: isRtl(toolbar) });
  const target = next === null ? undefined : items[next];
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
};

const PillButtons = memo(function PillButtons({ render, size }: { readonly render: (size: MeeshyGlassPillSize) => ReactNode; readonly size: MeeshyGlassPillSize }) {
  return <>{render(size)}</>;
});

type Measured = { readonly size: MeeshyGlassPillSize; readonly scrolls: boolean; readonly empty: boolean };

const FIRST: Measured = { size: meeshyGlassPillRecipe.sizes[0], scrolls: false, empty: false };

const sameMeasure = (left: Measured, right: Measured): boolean => left.size === right.size && left.scrolls === right.scrolls && left.empty === right.empty;

const rootScale = (): number => {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return 1;
  const px = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px / 16 : 1;
};

const rem = (px: number): string => `${px / 16}rem`;

type MeeshyGlassPillData = Readonly<Record<`data-${string}`, string>>;

export type MeeshyGlassPillProps = {
  readonly label: string;
  readonly children?: ((size: MeeshyGlassPillSize) => ReactNode) | undefined;
  readonly primary?: ReactNode;
  readonly above?: ReactNode;
  readonly presence?: MeeshyGlassPillPresence | undefined;
  readonly layout?: MeeshyGlassPillLayout | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly showsDivider?: boolean | undefined;
  readonly expandedMaxWidth?: number | undefined;
  readonly onRevive?: (() => void) | undefined;
  readonly data?: MeeshyGlassPillData | undefined;
};

export function MeeshyGlassPill({
  label,
  children,
  primary,
  above,
  presence = 'shown',
  layout = 'hug',
  tone,
  showsDivider = false,
  expandedMaxWidth = meeshyGlassPillRecipe.expandedMaxWidth,
  onRevive,
  data,
}: MeeshyGlassPillProps) {
  const host = useMeeshyGlassHost();
  const resolvedTone = tone ?? host.tone;
  const hasButtons = children !== undefined;
  const hasPrimary = hasNode(primary);
  const hasAbove = hasNode(above);
  const showsRow = presence !== 'withoutRow';
  const isStowed = presence === 'stowed';

  const hostRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const skinRef = useRef<HTMLSpanElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLDivElement>(null);
  const stowedAt = useRef<number | null>(null);
  const everStowed = useRef(false);
  const [measured, setMeasured] = useState<Measured>(FIRST);

  const latest = useRef({ layout, hasAbove, hasButtons, hasPrimary, expandedMaxWidth });
  latest.current = { layout, hasAbove, hasButtons, hasPrimary, expandedMaxWidth };

  const measure = (): void => {
    const element = hostRef.current;
    if (element === null) return;
    const { layout: wanted, hasAbove: above_, hasButtons: buttons, hasPrimary: primary_, expandedMaxWidth: cap } = latest.current;
    const count = toolbarRef.current?.childElementCount ?? 0;
    const empty = buttons && count === 0;
    const place = element.clientWidth;
    setMeasured((previous) => {
      if (place <= 0) return sameMeasure(previous, { ...previous, empty }) ? previous : { ...previous, empty };
      const available = meeshyGlassPillWidth({ layout: wanted, hasAbove: above_, place, naturalWidth: Number.POSITIVE_INFINITY, expandedMaxWidth: cap });
      const primaryWidth = primary_ ? (primaryRef.current?.offsetWidth ?? 0) : null;
      const fit = meeshyGlassPillFit({ availableWidth: available, buttonCount: count, primaryWidth, scale: rootScale() });
      const next = { size: fit.size, scrolls: fit.scrolls, empty };
      return sameMeasure(previous, next) ? previous : next;
    });
  };

  useLayoutEffect(measure);

  useEffect(() => {
    const watched = [hostRef.current, primaryRef.current].filter((element): element is HTMLDivElement => element !== null);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    for (const element of watched) watch.observe(element);
    return () => watch.disconnect();
  }, [hasPrimary]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box === null || typeof ResizeObserver === 'undefined') return undefined;
    const extent = (): void => box.style.setProperty('--kit-pill-extent', `${Math.max(Number.isFinite(box.offsetHeight) ? box.offsetHeight : 0, 0)}px`);
    extent();
    const watch = new ResizeObserver(extent);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (isStowed) {
      stowedAt.current = performance.now();
      everStowed.current = true;
    } else stowedAt.current = null;
  }, [isStowed]);

  const engine = useMorphEngine(hasAbove);
  const carriesGlass = meeshyGlassPillCarriesGlass({ hasButtons, hasPrimary, hasAbove, showsRow, rowMeasuresEmpty: measured.empty });

  useLayoutEffect(() => {
    const box = boxRef.current;
    const skin = skinRef.current;
    if (engine === null || box === null || skin === null || !carriesGlass) return undefined;
    const handle = engine.createMeeshyGlassPillMorph(box, skin);
    return handle.dispose;
  }, [engine, carriesGlass]);

  useRovingToolbar(toolbarRef, hasButtons);

  const onPointerDown = (): void => {
    const since = stowedAt.current;
    if (!isStowed || since === null || onRevive === undefined) return;
    const accepts = meeshyGlassPillPresenceRule.acceptsTouches({ presence, stowedFor: (performance.now() - since) / 1000, reduceMotion: prefersReducedMotion() });
    if (accepts) onRevive();
  };

  const style: CSSProperties & Readonly<Record<`--${string}`, string>> = {
    '--kit-pill-spread': rem(layout === 'hug' ? meeshyGlassPillRecipe.spreadMaxWidth : layout.spread),
    '--kit-pill-expanded': rem(expandedMaxWidth),
  };

  const buttons = hasButtons ? (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-orientation="horizontal"
      {...(hasAbove ? {} : { 'aria-label': label })}
      className="kit-pill__buttons"
      data-kit-pill-buttons=""
      {...(measured.scrolls ? { 'data-scrolls': '' } : {})}
      onKeyDown={onToolbarKeyDown}
    >
      <PillButtons render={children} size={measured.size} />
    </div>
  ) : null;

  const row =
    hasButtons || hasPrimary ? (
      <div className="kit-pill__row" data-kit-pill-row="" {...(showsRow ? {} : { hidden: true })}>
        {buttons}
        {hasPrimary ? (
          <div ref={primaryRef} className="kit-pill__primary" data-kit-pill-primary="">
            {primary}
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <div ref={hostRef} className="kit-pill-host" data-kit-pill-host="">
      <div
        ref={boxRef}
        {...(hasAbove ? { role: 'group', 'aria-label': label } : {})}
        className="kit-pill"
        data-kit-pill=""
        data-presence={presence}
        data-layout={layout === 'hug' ? 'hug' : 'spread'}
        {...(hasAbove ? { 'data-above': '' } : {})}
        {...(everStowed.current ? { 'data-stowed-before': '' } : {})}
        {...(carriesGlass ? {} : { 'data-empty': '' })}
        {...(isStowed ? { 'aria-hidden': true } : {})}
        style={style}
        onPointerDown={onPointerDown}
        {...data}
      >
        {carriesGlass ? (
          <span ref={skinRef} className="kit-pill__skin" aria-hidden="true" data-kit-pill-skin="">
            <MeeshyGlass as="span" tone={resolvedTone} density={hasAbove ? 'dense' : 'regular'} />
          </span>
        ) : null}
        <MeeshyGlassScope tone={resolvedTone} nested>
          <div className="kit-pill__content" data-kit-pill-content="" {...(isStowed ? { inert: true } : {})}>
            {hasAbove ? (
              <div className="kit-pill__above" data-kit-pill-above="">
                {above}
              </div>
            ) : null}
            {showsDivider && hasAbove && showsRow && (hasButtons || hasPrimary) ? <span className="kit-pill__divider" aria-hidden="true" data-kit-pill-divider="" /> : null}
            {row}
          </div>
        </MeeshyGlassScope>
      </div>
    </div>
  );
}

export type MeeshyGlassPillDockProps = {
  readonly bottomGap?: number | undefined;
  readonly minimumBottom?: number | undefined;
  readonly sideMargin?: number | undefined;
  readonly children?: ReactNode;
};

export function MeeshyGlassPillDock({
  bottomGap = meeshyGlassPillRecipe.bottomGap,
  minimumBottom = meeshyGlassPillRecipe.minimumBottom,
  sideMargin = meeshyGlassPillRecipe.sideMargin,
  children,
}: MeeshyGlassPillDockProps) {
  const style: CSSProperties & Readonly<Record<`--${string}`, string>> = {
    '--kit-pill-side': rem(sideMargin),
    '--kit-pill-bottom-gap': rem(bottomGap),
    '--kit-pill-min-bottom': rem(minimumBottom),
  };
  return (
    <div className="kit-pill-dock" data-kit-pill-dock="" style={style}>
      {children}
    </div>
  );
}
