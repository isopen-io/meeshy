import type { MeeshyGlassTone } from './meeshy-glass-tone';

export type MeeshyFieldInput = 'search' | 'token' | 'sentence' | 'paragraph' | 'numeric';
export type MeeshyFieldInk = 'onMedia' | 'onLight' | 'theme';
export type MeeshyFieldCounterPlacement = 'inline' | 'hosted';
export type MeeshyFieldCrossing = 'near' | 'reached';
export type MeeshyFieldCapitalization = 'none' | 'sentences';
export type MeeshyFieldLines = readonly [number, number];

export type MeeshyFieldRow = {
  readonly enterKeyHint: 'search' | 'done' | 'enter';
  readonly inputMode: 'search' | 'text' | 'decimal';
  readonly autocorrect: boolean;
  readonly autoCapitalize: MeeshyFieldCapitalization;
  readonly lines: MeeshyFieldLines;
};

export const meeshyFieldTable: Readonly<Record<MeeshyFieldInput, MeeshyFieldRow>> = {
  search: { enterKeyHint: 'search', inputMode: 'search', autocorrect: false, autoCapitalize: 'none', lines: [1, 1] },
  token: { enterKeyHint: 'done', inputMode: 'text', autocorrect: false, autoCapitalize: 'none', lines: [1, 1] },
  sentence: { enterKeyHint: 'done', inputMode: 'text', autocorrect: true, autoCapitalize: 'sentences', lines: [1, 1] },
  paragraph: { enterKeyHint: 'enter', inputMode: 'text', autocorrect: true, autoCapitalize: 'sentences', lines: [3, 6] },
  numeric: { enterKeyHint: 'done', inputMode: 'decimal', autocorrect: false, autoCapitalize: 'none', lines: [1, 1] },
};

const FILL_OPACITY = 0.08;
const MUTED_OPACITY = 0.7;
const HAIRLINE_OPACITY = 0.6;
const DISABLED_OPACITY = 0.4;
const NEAR_LIMIT_RATIO = 0.8;
const LINE_HEIGHT = 45;
const PARAGRAPH_MIN_HEIGHT = 110;
const TAP_TARGET = 44;

export const meeshyFieldInk = (tone: MeeshyGlassTone | undefined): MeeshyFieldInk => {
  if (tone === 'onLight') return 'onLight';
  if (tone === 'theme') return 'theme';
  return 'onMedia';
};

const INK_TOKENS: Readonly<Record<MeeshyFieldInk, { readonly text: string; readonly alert: string }>> = {
  onMedia: { text: 'var(--ios-on-media)', alert: 'var(--ios-error)' },
  onLight: { text: 'var(--ios-ink)', alert: 'var(--ios-error-strong)' },
  theme: { text: 'var(--ios-ink)', alert: 'var(--ios-error-strong)' },
};

export const meeshyFieldRecipe = (input: {
  readonly input: MeeshyFieldInput;
  readonly hasCaption: boolean;
  readonly tone: MeeshyGlassTone | undefined;
  readonly isEnabled: boolean;
  readonly increasedContrast: boolean;
}) => {
  const row = meeshyFieldTable[input.input];
  const ink = meeshyFieldInk(input.tone);
  const isNumeric = input.input === 'numeric';
  const isParagraph = input.input === 'paragraph';
  return {
    ...row,
    radius: 'var(--radius-field)',
    fillOpacity: FILL_OPACITY,
    mutedOpacity: MUTED_OPACITY,
    contentOpacity: input.isEnabled ? 1 : DISABLED_OPACITY,
    hairlineOpacity: input.increasedContrast ? HAIRLINE_OPACITY : null,
    ink,
    inkTokens: INK_TOKENS[ink],
    minBlockSize: isParagraph ? PARAGRAPH_MIN_HEIGHT : Math.max(LINE_HEIGHT, TAP_TARGET),
    paddingBlock: isNumeric ? 10 : 12,
    paddingInline: 14,
    captionGap: input.hasCaption ? (isNumeric ? 2 : 4) : 0,
    valueRole: isNumeric ? 'numeric' : 'body',
    valueWeight: isNumeric ? 700 : 400,
    hasCaption: input.hasCaption,
  } as const;
};

export const meeshyFieldLimit = {
  count: (text: string): number => text.length,
  isNear: (input: { readonly count: number; readonly limit: number }): boolean => input.count >= input.limit * NEAR_LIMIT_RATIO,
  truncate: (text: string, limit: number): string => {
    if (text.length <= limit) return text;
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const kept = [...segmenter.segment(text)].reduce<{ readonly value: string; readonly used: number; readonly stopped: boolean }>(
      (state, { segment }) => {
        if (state.stopped) return state;
        const used = state.used + segment.length;
        return used <= limit ? { value: state.value + segment, used, stopped: false } : { ...state, stopped: true };
      },
      { value: '', used: 0, stopped: false },
    );
    return kept.value;
  },
};

export const meeshyFieldCrossing = (input: {
  readonly from: number;
  readonly to: number;
  readonly limit: number;
}): MeeshyFieldCrossing | null => {
  if (input.from < input.limit && input.to >= input.limit) return 'reached';
  const wasNear = meeshyFieldLimit.isNear({ count: input.from, limit: input.limit });
  const isNow = meeshyFieldLimit.isNear({ count: input.to, limit: input.limit });
  return !wasNear && isNow ? 'near' : null;
};

export const meeshyFieldShows = {
  prompt: (input: { readonly text: string; readonly caption: string | undefined }): boolean =>
    input.text === '' && input.caption === undefined,
  clear: (input: { readonly input: MeeshyFieldInput; readonly text: string; readonly isBusy: boolean; readonly isEnabled: boolean }): boolean =>
    input.input === 'search' && input.text !== '' && !input.isBusy && input.isEnabled,
  inlineCounter: (input: { readonly limit: number | undefined; readonly text: string; readonly placement: MeeshyFieldCounterPlacement }): boolean =>
    input.limit !== undefined && input.text !== '' && input.placement === 'inline',
};

export const meeshyFieldCounterText = (input: { readonly count: number; readonly limit: number; readonly locale?: string | undefined }): string => {
  const format = new Intl.NumberFormat(input.locale, { useGrouping: false });
  return `${format.format(input.count)} / ${format.format(input.limit)}`;
};

export type MeeshyFieldLedger = {
  readonly emitted: string;
  readonly committed: string;
};

export type MeeshyFieldEdit = {
  readonly value: string;
  readonly wasTruncated: boolean;
  readonly emits: boolean;
  readonly crossing: MeeshyFieldCrossing | null;
};

export const meeshyFieldLedger = {
  create: (text: string): MeeshyFieldLedger => ({ emitted: text, committed: text }),
  receive: (
    ledger: MeeshyFieldLedger,
    next: string,
    limit: number | null,
  ): { readonly ledger: MeeshyFieldLedger; readonly edit: MeeshyFieldEdit | null } => {
    if (next === ledger.emitted) return { ledger, edit: null };
    const bounded = limit === null ? next : meeshyFieldLimit.truncate(next, limit);
    const wasTruncated = bounded !== next;
    if (bounded === ledger.emitted) {
      return { ledger, edit: { value: bounded, wasTruncated, emits: false, crossing: null } };
    }
    const crossing = limit === null
      ? null
      : meeshyFieldCrossing({ from: meeshyFieldLimit.count(ledger.emitted), to: meeshyFieldLimit.count(bounded), limit });
    return {
      ledger: { ...ledger, emitted: bounded },
      edit: { value: bounded, wasTruncated, emits: true, crossing },
    };
  },
  resync: (ledger: MeeshyFieldLedger, external: string): { readonly ledger: MeeshyFieldLedger; readonly changed: boolean } =>
    external === ledger.emitted
      ? { ledger, changed: false }
      : { ledger: { emitted: external, committed: external }, changed: true },
  commit: (ledger: MeeshyFieldLedger, draft: string): { readonly ledger: MeeshyFieldLedger; readonly value: string | null } =>
    draft === ledger.committed
      ? { ledger, value: null }
      : { ledger: { ...ledger, committed: draft }, value: draft },
};
