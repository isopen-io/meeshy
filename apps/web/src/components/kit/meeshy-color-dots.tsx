import '@/styles/kit-color-dots.css';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { focusKitRadio, kitRadioKeyTarget } from './kit-radio-focus';
import { performMeeshyGlassButtonTrigger, type MeeshyGlassButtonHaptic } from './meeshy-glass-button-recipe';
import { useMeeshyGlassHost, type MeeshyGlassTone } from './meeshy-glass-tone';
import {
  meeshyColorDotEquals,
  meeshyColorDotFillStyle,
  meeshyColorDotsGlyphInk,
  meeshyColorDotsRecipe,
  meeshyColorDotsWords,
  type MeeshyColorDot,
  type MeeshyColorDotSize,
  type MeeshyColorDotsLayout,
  type MeeshyColorDotsWords,
} from './meeshy-color-dots-recipe';

export type { MeeshyColorDot, MeeshyColorDotFill, MeeshyColorDotSize, MeeshyColorDotsLayout, MeeshyColorDotsWords } from './meeshy-color-dots-recipe';

export type MeeshyColorDotHaptic = MeeshyGlassButtonHaptic;

export type MeeshyColorDotsProps = {
  readonly dots: readonly MeeshyColorDot[];
  readonly selection?: string | null | undefined;
  readonly label: string;
  readonly onSelect: (id: string) => void;
  readonly size?: MeeshyColorDotSize | undefined;
  readonly layout?: MeeshyColorDotsLayout | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly haptic?: MeeshyColorDotHaptic | undefined;
  readonly disabled?: boolean | undefined;
  readonly pressedDot?: string | null | undefined;
  readonly trailing?: ReactNode;
  readonly words?: MeeshyColorDotsWords | undefined;
  readonly locale?: string | undefined;
};

const DEFAULT_WORDS: MeeshyColorDotsWords = { position: (position, total) => `${position} / ${total}` };

const rem = (px: number): string => `${px / 16}rem`;

const playHaptic = (haptic: MeeshyColorDotHaptic): void => {
  if (haptic === 'light') impact('light');
};

type DotProps = {
  readonly dot: MeeshyColorDot;
  readonly name: string;
  readonly isSelected: boolean;
  readonly isPreviewPressed: boolean;
  readonly isFocusTarget: boolean;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
};

const sameDotProps = (a: DotProps, b: DotProps): boolean =>
  a.name === b.name &&
  a.isSelected === b.isSelected &&
  a.isPreviewPressed === b.isPreviewPressed &&
  a.isFocusTarget === b.isFocusTarget &&
  a.disabled === b.disabled &&
  a.onPick === b.onPick &&
  meeshyColorDotEquals(a.dot, b.dot);

const Dot = memo(function Dot({ dot, name, isSelected, isPreviewPressed, isFocusTarget, disabled, onPick }: DotProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      aria-label={name}
      title={name}
      tabIndex={isFocusTarget ? 0 : -1}
      disabled={disabled}
      className="kit-color-dots__cell"
      data-kit-color-id={dot.id}
      data-selected={isSelected ? 'true' : undefined}
      data-pressed={isPreviewPressed ? '' : undefined}
      data-glyph-ink={meeshyColorDotsGlyphInk(dot.fill)}
      {...dot.data}
      onClick={() => onPick(dot.id)}
    >
      <span className="kit-color-dots__disc" data-fill={dot.fill === 'hollow' ? 'hollow' : 'filled'} style={meeshyColorDotFillStyle(dot.fill)}>
        {dot.glyph === undefined || dot.glyph === null ? null : (
          <span className="kit-color-dots__glyph" aria-hidden="true">
            {dot.glyph}
          </span>
        )}
        <span className="kit-color-dots__ring" aria-hidden="true" />
      </span>
    </button>
  );
}, sameDotProps);

const isRtlNode = (element: HTMLElement): boolean => element.closest('[dir="rtl"]') !== null || document.documentElement.dir === 'rtl';

const centerOn = (scroll: HTMLElement, cell: HTMLElement, behavior: ScrollBehavior): void => {
  if (typeof scroll.scrollBy !== 'function') return;
  const frame = scroll.getBoundingClientRect();
  const target = cell.getBoundingClientRect();
  scroll.scrollBy({ left: target.left + target.width / 2 - (frame.left + frame.width / 2), behavior });
};

export function MeeshyColorDots({
  dots,
  selection = null,
  label,
  onSelect,
  size = 28,
  layout = 'wrap',
  tone,
  haptic = 'light',
  disabled = false,
  pressedDot = null,
  trailing,
  words = DEFAULT_WORDS,
  locale,
}: MeeshyColorDotsProps) {
  const host = useMeeshyGlassHost();
  const resolvedTone = tone ?? host.tone;
  const [overflows, setOverflows] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const placed = useRef(false);

  const recipe = useMemo(
    () => meeshyColorDotsRecipe({ count: dots.length, available: Number.POSITIVE_INFINITY, size, layout, tone: resolvedTone }),
    [dots.length, size, layout, resolvedTone],
  );
  const cssVars = useMemo(
    (): CSSProperties =>
      ({
        '--kit-color-dots-dot': rem(recipe.diameter),
        '--kit-color-dots-cell': rem(recipe.cell),
        '--kit-color-dots-inset': rem(recipe.inset),
        '--kit-color-dots-ring-offset': rem(recipe.ringGap + recipe.ringWidth),
        '--kit-color-dots-ring-enter': recipe.motion.ringEnterScale,
        '--kit-color-dots-ring-pressed': recipe.motion.pressedRing,
        '--kit-color-dots-ring-ms': `${recipe.motion.ringAnimationMs}ms`,
        '--kit-color-dots-hair-rest': recipe.motion.hairline,
        '--kit-color-dots-hair-emphasis': recipe.motion.hairlineEmphasis,
        '--kit-color-dots-disabled': recipe.motion.disabled,
        '--kit-color-dots-fade': `${recipe.motion.fadeStart * 100}%`,
      }) as CSSProperties,
    [recipe],
  );

  const selectedIndex = dots.findIndex((dot) => dot.id === selection);
  const focusIndex = selectedIndex >= 0 ? selectedIndex : 0;

  const onPick = useCallback(
    (id: string) => {
      performMeeshyGlassButtonTrigger({ isEnabled: !disabled, haptic, play: playHaptic, action: () => onSelect(id) });
    },
    [disabled, haptic, onSelect],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const from = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')).indexOf(target);
    const next = kitRadioKeyTarget({ key: event.key, from, lastIndex: dots.length - 1, isRtl: isRtlNode(target) });
    if (next === null || next === from) return;
    const choice = dots[next];
    if (choice === undefined) return;
    event.preventDefault();
    focusKitRadio(target, next);
    onPick(choice.id);
  };

  const isRow = layout === 'row';
  const hasDots = dots.length > 0;

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!isRow || scroll === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setOverflows(scroll.scrollWidth > scroll.clientWidth + 1));
    observer.observe(scroll);
    const group = scroll.firstElementChild;
    if (group !== null) observer.observe(group);
    return () => observer.disconnect();
  }, [isRow, hasDots]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!isRow || scroll === null || selectedIndex < 0) return;
    const cell = scroll.querySelectorAll<HTMLElement>('[role="radio"]')[selectedIndex];
    if (cell === undefined) return;
    const behavior: ScrollBehavior = placed.current && !prefersReducedMotion() ? 'smooth' : 'auto';
    placed.current = true;
    centerOn(scroll, cell, behavior);
  }, [selectedIndex, isRow]);

  if (!hasDots) return null;

  const hasTrailing = trailing !== undefined && trailing !== null && trailing !== false;

  return (
    <div className="kit-color-dots" data-size={size} data-layout={layout} data-ink={recipe.ink} data-disabled={disabled ? 'true' : undefined} style={cssVars}>
      <div ref={scrollRef} className="kit-color-dots__scroll" data-overflows={isRow && overflows ? 'true' : undefined}>
        <div role="radiogroup" aria-label={label} aria-disabled={disabled ? true : undefined} className="kit-color-dots__group" onKeyDown={onKeyDown}>
          {dots.map((dot, index) => (
            <Dot
              key={dot.id}
              dot={dot}
              name={meeshyColorDotsWords({ name: dot.name, index, total: dots.length, locale, words })}
              isSelected={index === selectedIndex}
              isPreviewPressed={pressedDot === dot.id}
              isFocusTarget={index === focusIndex}
              disabled={disabled}
              onPick={onPick}
            />
          ))}
        </div>
        {hasTrailing ? <span className="kit-color-dots__trailing">{trailing}</span> : null}
      </div>
    </div>
  );
}
