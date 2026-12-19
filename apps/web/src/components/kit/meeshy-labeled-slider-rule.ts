export type MeeshyLabeledSliderHaptic = 'light' | 'none';

export type MeeshyLabeledSliderEffect =
  | { readonly type: 'editing'; readonly on: boolean }
  | { readonly type: 'value'; readonly value: number }
  | { readonly type: 'haptic' };

export type MeeshyLabeledSliderCommand =
  | 'arrowLeft'
  | 'arrowRight'
  | 'arrowUp'
  | 'arrowDown'
  | 'pageUp'
  | 'pageDown'
  | 'home'
  | 'end'
  | 'reset';

export const MEESHY_LABELED_SLIDER_MEASURE = {
  trackHeight: 4,
  thumbDiameter: 20,
  thumbInset: 10,
  haloDiameter: 32,
  pressedHaloOpacity: 0.22,
  hoveredHaloOpacity: 0.11,
  pressedScale: 1.2,
  disabledOpacity: 0.4,
  restValueOpacity: 0.85,
  emptyTrackOpacity: 0.2,
  shadowRadius: 6,
  shadowOffsetY: 2,
  shadowOpacity: 0.35,
  settleMs: 200,
  coarseFraction: 0.05,
  fineFraction: 0.01,
  dragThreshold: 6,
  tapTarget: 44,
} as const;

export type MeeshyLabeledSliderRule = {
  readonly snap: (value: number) => number;
  readonly fraction: (value: number, options?: { readonly rtl?: boolean }) => number;
  readonly valueAt: (fraction: number, options?: { readonly rtl?: boolean }) => number;
  readonly adjusted: (value: number, options: { readonly up: boolean; readonly coarse: boolean }) => number;
  readonly detentCrossed: (options: { readonly from: number; readonly to: number; readonly neutral: number | null }) => boolean;
  readonly shouldEmit: (options: { readonly from: number; readonly to: number }) => boolean;
  readonly min: number;
  readonly max: number;
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

export const labeledSliderRule = ({ min, max, step }: { readonly min: number; readonly max: number; readonly step?: number | undefined }): MeeshyLabeledSliderRule => {
  const span = max - min;
  const detentStep = step !== undefined && step > 0 ? step : undefined;
  const snap = (value: number): number => {
    const bounded = clamp(value, min, max);
    if (detentStep === undefined) return bounded;
    return clamp(min + Math.round((bounded - min) / detentStep) * detentStep, min, max);
  };
  const coarseDelta = detentStep === undefined ? span * MEESHY_LABELED_SLIDER_MEASURE.coarseFraction : Math.max(Math.round((span * MEESHY_LABELED_SLIDER_MEASURE.coarseFraction) / detentStep), 1) * detentStep;
  const fraction = (value: number, options: { readonly rtl?: boolean } = {}): number => {
    if (!(span > 0)) return 0;
    const base = (snap(value) - min) / span;
    return options.rtl === true ? 1 - base : base;
  };
  const valueAt = (position: number, options: { readonly rtl?: boolean } = {}): number => {
    const bounded = clamp(position, 0, 1);
    return snap(min + (options.rtl === true ? 1 - bounded : bounded) * span);
  };
  const adjusted = (value: number, { up, coarse }: { readonly up: boolean; readonly coarse: boolean }): number => {
    const delta = coarse ? coarseDelta : (detentStep ?? span * MEESHY_LABELED_SLIDER_MEASURE.fineFraction);
    return snap(value + (up ? delta : -delta));
  };
  const detentCrossed = ({ from, to, neutral }: { readonly from: number; readonly to: number; readonly neutral: number | null }): boolean => {
    const crossesNeutral =
      neutral === null
        ? false
        : (from - neutral) * (to - neutral) < 0 || (to - neutral === 0 && from - neutral !== 0);
    const reachesBound = (from < max && to >= max) || (from > min && to <= min);
    return crossesNeutral || reachesBound;
  };
  const shouldEmit = ({ from, to }: { readonly from: number; readonly to: number }): boolean => snap(from) !== snap(to);
  return { snap, fraction, valueAt, adjusted, detentCrossed, shouldEmit, min, max };
};

export type MeeshyLabeledSliderInteraction = {
  readonly drag: (options: { readonly current: number; readonly fraction: number; readonly rtl: boolean; readonly isEditing: boolean }) => readonly MeeshyLabeledSliderEffect[];
  readonly release: (options: { readonly isEditing: boolean }) => readonly MeeshyLabeledSliderEffect[];
  readonly jump: (options: { readonly current: number; readonly fraction: number; readonly rtl: boolean }) => readonly MeeshyLabeledSliderEffect[];
  readonly perform: (options: { readonly command: MeeshyLabeledSliderCommand; readonly current: number; readonly rtl: boolean }) => readonly MeeshyLabeledSliderEffect[];
  readonly resetActionName: (resetLabel: string | null | undefined) => string | null;
};

export const labeledSliderInteraction = ({
  rule,
  neutral,
  haptic,
  isEnabled,
}: {
  readonly rule: MeeshyLabeledSliderRule;
  readonly neutral: number | null | undefined;
  readonly haptic: MeeshyLabeledSliderHaptic;
  readonly isEnabled: boolean;
}): MeeshyLabeledSliderInteraction => {
  const neutralValue = neutral === null || neutral === undefined ? null : rule.snap(neutral);
  const playable = (): readonly MeeshyLabeledSliderEffect[] => (haptic === 'light' ? [{ type: 'haptic' }] : []);
  const tic = (from: number, to: number): readonly MeeshyLabeledSliderEffect[] =>
    rule.detentCrossed({ from, to, neutral: neutralValue }) ? playable() : [];
  const commit = (current: number, target: number, forcedTic: boolean): readonly MeeshyLabeledSliderEffect[] => {
    if (!isEnabled || target === current) return [];
    const feedback = forcedTic ? playable() : tic(current, target);
    return [{ type: 'editing', on: true }, { type: 'value', value: target }, ...feedback, { type: 'editing', on: false }];
  };
  return {
    drag: ({ current, fraction, rtl, isEditing }) => {
      if (!isEnabled) return [];
      const next = rule.valueAt(fraction, { rtl });
      const begin: readonly MeeshyLabeledSliderEffect[] = isEditing ? [] : [{ type: 'editing', on: true }];
      if (!rule.shouldEmit({ from: current, to: next })) return begin;
      return [...begin, { type: 'value', value: next }, ...tic(current, next)];
    },
    release: ({ isEditing }) => (isEditing ? [{ type: 'editing', on: false }] : []),
    jump: ({ current, fraction, rtl }) => commit(current, rule.valueAt(fraction, { rtl }), false),
    perform: ({ command, current, rtl }) => {
      const step = (up: boolean, coarse: boolean) => commit(current, rule.adjusted(current, { up, coarse }), false);
      switch (command) {
        case 'arrowRight':
          return step(!rtl, false);
        case 'arrowLeft':
          return step(rtl, false);
        case 'arrowUp':
          return step(true, false);
        case 'arrowDown':
          return step(false, false);
        case 'pageUp':
          return step(true, true);
        case 'pageDown':
          return step(false, true);
        case 'home':
          return commit(current, rule.min, false);
        case 'end':
          return commit(current, rule.max, false);
        case 'reset':
          return neutralValue === null ? [] : commit(current, neutralValue, true);
      }
    },
    resetActionName: (resetLabel) => (neutralValue !== null && resetLabel !== null && resetLabel !== undefined && resetLabel !== '' ? resetLabel : null),
  };
};

const KEY_COMMANDS: ReadonlyMap<string, MeeshyLabeledSliderCommand> = new Map<string, MeeshyLabeledSliderCommand>([
  ['ArrowLeft', 'arrowLeft'],
  ['ArrowRight', 'arrowRight'],
  ['ArrowUp', 'arrowUp'],
  ['ArrowDown', 'arrowDown'],
  ['PageUp', 'pageUp'],
  ['PageDown', 'pageDown'],
  ['Home', 'home'],
  ['End', 'end'],
  ['Delete', 'reset'],
]);

export const labeledSliderKeyCommand = (key: string): MeeshyLabeledSliderCommand | null => KEY_COMMANDS.get(key) ?? null;
