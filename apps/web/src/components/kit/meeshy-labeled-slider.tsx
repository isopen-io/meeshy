import '@/styles/kit-labeled-slider.css';
import { memo, useCallback, useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { useMeeshyGlassHost } from './meeshy-glass-tone';
import { labeledSliderRecipe } from './meeshy-labeled-slider-recipe';
import {
  labeledSliderInteraction,
  labeledSliderKeyCommand,
  labeledSliderRule,
  type MeeshyLabeledSliderEffect,
  type MeeshyLabeledSliderHaptic,
} from './meeshy-labeled-slider-rule';

export type MeeshyLabeledSliderProps = {
  readonly label: string;
  readonly valueText: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
  readonly step?: number | undefined;
  readonly neutral?: number | undefined;
  readonly resetLabel?: string | undefined;
  readonly showsValue?: boolean | undefined;
  readonly tint?: string | undefined;
  readonly haptic?: MeeshyLabeledSliderHaptic | undefined;
  readonly disabled?: boolean | undefined;
  readonly onEditingChanged?: ((editing: boolean) => void) | undefined;
  readonly pressed?: boolean | undefined;
};

export type MeeshySliderTrackProps = Omit<MeeshyLabeledSliderProps, 'showsValue'>;

const isRtl = (element: HTMLElement): boolean => {
  const declared = element.closest('[dir]')?.getAttribute('dir');
  return declared === undefined || declared === null ? getComputedStyle(element).direction === 'rtl' : declared === 'rtl';
};

const customProperties = (entries: readonly (readonly [string, string | undefined])[]): CSSProperties =>
  Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry[1] !== undefined)) as CSSProperties;

const nativeStep = (min: number, max: number, step: number | undefined): string => {
  if (step !== undefined && step > 0) return String(step);
  const span = max - min;
  return span > 0 ? String(span / 1000) : 'any';
};

const isOffNeutralOf = ({
  value,
  min,
  max,
  step,
  neutral,
}: {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number | undefined;
  readonly neutral: number | undefined;
}): boolean => {
  if (neutral === undefined) return false;
  const rule = labeledSliderRule({ min, max, step });
  return rule.snap(value) !== rule.snap(neutral);
};

const capturePointer = (event: PointerEvent<HTMLInputElement>): void => {
  const target = event.currentTarget;
  if (typeof target.setPointerCapture !== 'function') return;
  try {
    target.setPointerCapture(event.pointerId);
  } catch {
    return;
  }
};

const playEffects = (
  effects: readonly MeeshyLabeledSliderEffect[],
  { onChange, onEditingChanged }: { readonly onChange: (value: number) => void; readonly onEditingChanged: ((editing: boolean) => void) | undefined },
): void => {
  effects.forEach((effect) => {
    if (effect.type === 'editing') {
      onEditingChanged?.(effect.on);
      return;
    }
    if (effect.type === 'value') {
      onChange(effect.value);
      return;
    }
    impact('light');
  });
};

const useLatest = <T,>(value: T): { readonly current: T } => {
  const ref = useRef(value);
  ref.current = value;
  return ref;
};

function MeeshySliderTrackView({
  label,
  valueText,
  value,
  min,
  max,
  onChange,
  step,
  neutral,
  resetLabel,
  tint,
  haptic = 'light',
  disabled = false,
  pressed = false,
  onEditingChanged,
}: MeeshySliderTrackProps) {
  const rule = labeledSliderRule({ min, max, step });
  const interaction = labeledSliderInteraction({ rule, neutral, haptic, isEnabled: !disabled });
  const host = useMeeshyGlassHost();
  const tone = host.tone === 'theme' ? 'theme' : 'media';
  const editingRef = useRef(false);
  const editingChanged = useLatest(onEditingChanged);
  const [isHeld, setHeld] = useState(false);
  const [isHovered, setHovered] = useState(false);

  useEffect(
    () => () => {
      if (editingRef.current) editingChanged.current?.(false);
      editingRef.current = false;
    },
    [editingChanged],
  );

  const apply = (effects: readonly MeeshyLabeledSliderEffect[]): void => {
    playEffects(effects, {
      onChange,
      onEditingChanged: (editing) => {
        editingRef.current = editing;
        onEditingChanged?.(editing);
      },
    });
  };

  const isOffNeutral = isOffNeutralOf({ value, min, max, step, neutral });
  const recipe = labeledSliderRecipe({
    isEnabled: !disabled,
    isPressed: isHeld || pressed,
    isHovered,
    isOffNeutral,
    reduceMotion: prefersReducedMotion(),
  });
  const resetAction = interaction.resetActionName(resetLabel);
  const style = customProperties([
    ['--kit-lsl-fraction', String(rule.fraction(value))],
    ['--kit-lsl-scale', String(recipe.thumbScale)],
    ['--kit-lsl-halo', String(recipe.haloOpacity)],
    ['--kit-lsl-tint', tint],
  ]);

  const press = (event: PointerEvent<HTMLInputElement>): void => {
    if (disabled) return;
    capturePointer(event);
    if (!editingRef.current) {
      editingRef.current = true;
      onEditingChanged?.(true);
    }
    setHeld(true);
  };

  const release = (): void => {
    setHeld(false);
    apply(interaction.release({ isEditing: editingRef.current }));
  };

  const drag = (event: ChangeEvent<HTMLInputElement>): void => {
    const raw = Number(event.currentTarget.value);
    apply(interaction.drag({ current: value, fraction: rule.fraction(raw), rtl: false, isEditing: editingRef.current }));
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const command = labeledSliderKeyCommand(event.key);
    if (command === null || disabled) return;
    event.preventDefault();
    apply(interaction.perform({ command, current: value, rtl: isRtl(event.currentTarget) }));
  };

  return (
    <div
      className="kit-lsl-track"
      data-tone={tone}
      data-held={isHeld || pressed ? '' : undefined}
      data-hovered={isHovered ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      style={{ ...style, opacity: recipe.contentOpacity, blockSize: `${recipe.hitHeight}px` }}
    >
      <input
        className="kit-lsl-track__input"
        type="range"
        min={min}
        max={max}
        step={nativeStep(min, max, step)}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        aria-keyshortcuts={neutral !== undefined && resetAction !== null ? 'Delete' : undefined}
        aria-description={neutral !== undefined && resetAction !== null ? resetAction : undefined}
        onChange={drag}
        onKeyDown={keyDown}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerEnter={(event) => setHovered(event.pointerType === 'mouse')}
        onPointerLeave={() => setHovered(false)}
      />
      <span className="kit-lsl-track__rail" aria-hidden="true">
        <span className="kit-lsl-track__fill" />
      </span>
      <span className="kit-lsl-track__thumb" aria-hidden="true" />
    </div>
  );
}

export const MeeshySliderTrack = memo(MeeshySliderTrackView);

type MeeshyLabeledSliderHeadProps = {
  readonly label: string;
  readonly valueText: string | null;
  readonly valueOpacity: number;
  readonly contentOpacity: number;
  readonly onReset: (() => void) | null;
};

function MeeshyLabeledSliderHeadView({ label, valueText, valueOpacity, contentOpacity, onReset }: MeeshyLabeledSliderHeadProps) {
  return (
    <div className="kit-lsl__head" aria-hidden="true" style={{ opacity: contentOpacity }}>
      <span className="kit-lsl__name">{label}</span>
      {valueText === null ? null : (
        <span className="kit-lsl__value" style={{ opacity: valueOpacity }} onDoubleClick={onReset ?? undefined}>
          {valueText}
        </span>
      )}
    </div>
  );
}

const MeeshyLabeledSliderHead = memo(MeeshyLabeledSliderHeadView);

function MeeshyLabeledSliderView(props: MeeshyLabeledSliderProps) {
  const { showsValue = true, label, valueText, value, min, max, step, neutral, haptic = 'light', disabled = false, ...rest } = props;
  const host = useMeeshyGlassHost();
  const latest = useLatest(props);
  const recipe = labeledSliderRecipe({
    isEnabled: !disabled,
    isPressed: false,
    isHovered: false,
    isOffNeutral: isOffNeutralOf({ value, min, max, step, neutral }),
    reduceMotion: false,
  });
  const reset = useCallback(() => {
    const current = latest.current;
    const interaction = labeledSliderInteraction({
      rule: labeledSliderRule({ min: current.min, max: current.max, step: current.step }),
      neutral: current.neutral,
      haptic: current.haptic ?? 'light',
      isEnabled: current.disabled !== true,
    });
    playEffects(interaction.perform({ command: 'reset', current: current.value, rtl: false }), {
      onChange: current.onChange,
      onEditingChanged: current.onEditingChanged,
    });
  }, [latest]);
  return (
    <div className="kit-lsl" data-tone={host.tone === 'theme' ? 'theme' : 'media'}>
      <MeeshyLabeledSliderHead
        label={label}
        valueText={showsValue ? valueText : null}
        valueOpacity={recipe.valueOpacity}
        contentOpacity={recipe.contentOpacity}
        onReset={neutral !== undefined && !disabled ? reset : null}
      />
      <MeeshySliderTrack
        label={label}
        valueText={valueText}
        value={value}
        min={min}
        max={max}
        step={step}
        neutral={neutral}
        haptic={haptic}
        disabled={disabled}
        {...rest}
      />
    </div>
  );
}

export const MeeshyLabeledSlider = memo(MeeshyLabeledSliderView);
