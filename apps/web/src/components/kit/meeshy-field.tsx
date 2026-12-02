import '@/styles/kit-field.css';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CompositionEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { impact, warning } from '@/lib/view/haptics';

import type { MeeshyGlassTone } from './meeshy-glass-recipe';
import { useMeeshyGlassHost } from './meeshy-glass-tone';
import {
  meeshyFieldCounterText,
  meeshyFieldInk,
  meeshyFieldLedger,
  meeshyFieldLimit,
  meeshyFieldOpacity,
  meeshyFieldRecipe,
  meeshyFieldShows,
  type MeeshyFieldCounterPlacement,
  type MeeshyFieldEdit,
  type MeeshyFieldInput,
  type MeeshyFieldLedger,
} from './meeshy-field-recipe';

export * from './meeshy-field-recipe';

export type MeeshyFieldGlyphName = 'search' | 'hashtag';
export type MeeshyFieldLeading = { readonly icon: MeeshyFieldGlyphName } | { readonly glyph: string };
export type MeeshyFieldHaptic = 'standard' | 'none';
export type MeeshyFieldControl = HTMLInputElement | HTMLTextAreaElement;

export type MeeshyFieldWords = {
  readonly clear: string;
  readonly busy: string;
  readonly limitReached: string;
  readonly spokenCount: (count: number, limit: number) => string;
};

export type MeeshyFieldProps = {
  readonly label: string;
  readonly text: string;
  readonly onChange: (value: string) => void;
  readonly words: MeeshyFieldWords;
  readonly input?: MeeshyFieldInput;
  readonly prompt?: string;
  readonly caption?: string;
  readonly leading?: MeeshyFieldLeading;
  readonly limit?: number;
  readonly counter?: MeeshyFieldCounterPlacement;
  readonly isBusy?: boolean;
  readonly autoFocus?: boolean;
  readonly tone?: MeeshyGlassTone;
  readonly haptic?: MeeshyFieldHaptic;
  readonly disabled?: boolean;
  readonly increasedContrast?: boolean;
  readonly locale?: string | undefined;
  readonly onSubmit?: (value: string) => void;
  readonly onCommit?: (value: string) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly onLimitReached?: () => void;
  readonly onStep?: (delta: 1 | -1) => void;
  readonly trailing?: ReactNode;
  readonly inputRef?: (node: MeeshyFieldControl | null) => void;
  readonly data?: Readonly<Record<string, string>>;
  readonly className?: string;
};

const GLYPH_PATHS: Readonly<Record<MeeshyFieldGlyphName, string>> = {
  search: 'M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11.2 11.2 14 14',
  hashtag: 'M6 2.5 4.6 13.5M11.4 2.5 10 13.5M2.8 6h10.6M2.6 10h10.6',
};

const NON_EMPTY = '•';

const LeadingMark = memo(function LeadingMark({ icon, glyph }: { readonly icon: MeeshyFieldGlyphName | undefined; readonly glyph: string | undefined }) {
  return (
    <span className="kit-field-lead" aria-hidden="true">
      {icon !== undefined ? (
        <svg className="kit-field-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d={GLYPH_PATHS[icon]} />
        </svg>
      ) : (
        <span className="kit-field-glyph">{glyph}</span>
      )}
    </span>
  );
});

const CaptionLine = memo(function CaptionLine({ id, caption }: { readonly id: string; readonly caption: string }) {
  return (
    <span id={id} className="kit-field-caption" aria-hidden="true" data-kit-caption>
      {caption}
    </span>
  );
});

type CounterFaceProps = {
  readonly count: number;
  readonly limit: number;
  readonly locale: string | undefined;
  readonly spoken: string;
  readonly shown: boolean;
  readonly id: string | undefined;
  readonly ink: string | undefined;
};

const STANDALONE_COUNTER = {
  '--kit-field-muted-opacity': meeshyFieldOpacity.muted,
  '--kit-field-fade': `${meeshyFieldOpacity.fadeMs}ms`,
} as CSSProperties;

const CounterFace = memo(function CounterFace(props: CounterFaceProps) {
  const isNear = meeshyFieldLimit.isNear({ count: props.count, limit: props.limit });
  return (
    <span
      className="kit-field-counter"
      style={props.ink === undefined ? undefined : STANDALONE_COUNTER}
      data-kit-counter
      data-kit-ink={props.ink}
      data-shown={props.shown ? 'true' : 'false'}
      data-near={isNear ? 'true' : undefined}
      aria-hidden={props.shown ? undefined : 'true'}
    >
      <span aria-hidden="true">{meeshyFieldCounterText({ count: props.count, limit: props.limit, locale: props.locale })}</span>
      <span id={props.id} className="kit-field-sr" data-kit-counter-spoken>
        {props.spoken}
      </span>
    </span>
  );
});

export function MeeshyFieldCounter(props: {
  readonly count: number;
  readonly limit: number;
  readonly words: Pick<MeeshyFieldWords, 'spokenCount'>;
  readonly locale?: string | undefined;
  readonly tone?: MeeshyGlassTone;
  readonly id?: string | undefined;
}) {
  const host = useMeeshyGlassHost();
  return (
    <CounterFace
      count={props.count}
      limit={props.limit}
      locale={props.locale}
      spoken={props.words.spokenCount(props.count, props.limit)}
      shown
      id={props.id}
      ink={meeshyFieldInk(props.tone ?? host.tone)}
    />
  );
}

const EndCell = memo(function EndCell(props: {
  readonly offersClear: boolean;
  readonly showsClear: boolean;
  readonly isBusy: boolean;
  readonly clearLabel: string;
  readonly busyLabel: string;
  readonly onClear: () => void;
}) {
  return (
    <span className="kit-field-cell" data-kit-cell>
      {props.isBusy ? (
        <span className="kit-field-busy" role="status" aria-label={props.busyLabel} data-kit-busy>
          <span className="kit-field-spinner" aria-hidden="true" />
        </span>
      ) : null}
      {props.offersClear ? (
        <button
          type="button"
          className="kit-field-clear"
          aria-label={props.clearLabel}
          aria-hidden={props.showsClear ? undefined : 'true'}
          tabIndex={props.showsClear ? 0 : -1}
          disabled={!props.showsClear}
          data-kit-clear
          data-shown={props.showsClear ? 'true' : 'false'}
          onClick={props.onClear}
        >
          <svg className="kit-field-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      ) : null}
    </span>
  );
});

const isParagraph = (input: MeeshyFieldInput): boolean => input === 'paragraph';

const dataAttributes = (data: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(data ?? {}).map(([key, value]) => [`data-${key}`, value]));

export function MeeshyField(props: MeeshyFieldProps) {
  const host = useMeeshyGlassHost();
  const input = props.input ?? 'sentence';
  const counterPlacement = props.counter ?? 'inline';
  const isEnabled = props.disabled !== true;
  const isBusy = props.isBusy === true;
  const recipe = meeshyFieldRecipe({
    input,
    hasCaption: props.caption !== undefined,
    tone: props.tone ?? host.tone,
    isEnabled,
    increasedContrast: props.increasedContrast === true,
  });
  const id = useId();
  const captionId = `${id}-caption`;
  const counterId = `${id}-counter`;

  const controlRef = useRef<MeeshyFieldControl | null>(null);
  const ledgerRef = useRef<MeeshyFieldLedger>(meeshyFieldLedger.create(props.text));
  const latest = useRef(props);
  latest.current = props;
  const composingRef = useRef(false);

  const [hasText, setHasText] = useState(props.text !== '');
  const [count, setCount] = useState(meeshyFieldLimit.count(props.text));
  const [announcement, setAnnouncement] = useState('');

  const show = useCallback((value: string): void => {
    setHasText(value !== '');
    if (latest.current.limit !== undefined) setCount(meeshyFieldLimit.count(value));
  }, []);

  const attach = useCallback((node: MeeshyFieldControl | null): void => {
    controlRef.current = node;
    latest.current.inputRef?.(node);
  }, []);

  useEffect(() => {
    const control = controlRef.current;
    if (control === null) return;
    const { ledger, changed } = meeshyFieldLedger.resync(ledgerRef.current, props.text);
    if (!changed || composingRef.current) return;
    ledgerRef.current = ledger;
    control.value = props.text;
    show(props.text);
  }, [props.text, show]);

  useEffect(() => {
    if (props.autoFocus !== true) return undefined;
    const timer = setTimeout(() => controlRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [props.autoFocus]);

  const commit = useCallback((): void => {
    const { ledger, value } = meeshyFieldLedger.commit(ledgerRef.current, ledgerRef.current.emitted);
    ledgerRef.current = ledger;
    if (value !== null) latest.current.onCommit?.(value);
  }, []);

  useEffect(() => () => commit(), [commit]);

  const announceCrossing = useCallback((edit: MeeshyFieldEdit): void => {
    const current = latest.current;
    if (edit.crossing === null || current.limit === undefined) return;
    setAnnouncement(
      edit.crossing === 'reached' ? current.words.limitReached : current.words.spokenCount(meeshyFieldLimit.count(edit.value), current.limit),
    );
    if (edit.crossing !== 'reached') return;
    current.onLimitReached?.();
    if (current.haptic !== 'none' && current.disabled !== true) warning();
  }, []);

  const apply = useCallback(
    (next: string): void => {
      const current = latest.current;
      const { ledger, edit } = meeshyFieldLedger.receive(ledgerRef.current, next, current.limit ?? null);
      ledgerRef.current = ledger;
      if (edit === null) return;
      const control = controlRef.current;
      if (control !== null && control.value !== edit.value) control.value = edit.value;
      if (control !== null && control.getAttribute('role') === 'spinbutton') control.setAttribute('aria-valuetext', edit.value);
      show(edit.value);
      if (!edit.emits) return;
      current.onChange(edit.value);
      announceCrossing(edit);
    },
    [announceCrossing, show],
  );

  const clear = useCallback((): void => {
    if (latest.current.haptic !== 'none') impact('light');
    apply('');
    controlRef.current?.focus();
  }, [apply]);

  const textShape = hasText ? NON_EMPTY : '';
  const showsClear = meeshyFieldShows.clear({ input, text: textShape, isBusy, isEnabled });
  const hasInlineCounter = props.limit !== undefined && counterPlacement === 'inline';
  const showsCounter = meeshyFieldShows.inlineCounter({ limit: props.limit, text: textShape, placement: counterPlacement });
  const describedBy = [props.caption !== undefined ? captionId : null, showsCounter ? counterId : null]
    .filter((part): part is string => part !== null)
    .join(' ');
  const isStepper = input === 'numeric' && props.onStep !== undefined;

  const controlProps = {
    'aria-label': props.label,
    'aria-describedby': describedBy === '' ? undefined : describedBy,
    'data-kit-field-input': '',
    className: 'kit-field-control',
    defaultValue: props.text,
    disabled: !isEnabled,
    placeholder: meeshyFieldShows.prompt({ text: textShape, caption: props.caption }) ? props.prompt : undefined,
    autoCapitalize: recipe.autoCapitalize,
    autoCorrect: recipe.autocorrect ? 'on' : 'off',
    spellCheck: recipe.autocorrect,
    enterKeyHint: recipe.enterKeyHint,
    inputMode: recipe.inputMode,
    dir: input === 'numeric' ? 'ltr' : 'auto',
    onInput: (event: FormEvent<MeeshyFieldControl>) => apply(event.currentTarget.value),
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: (event: CompositionEvent<MeeshyFieldControl>) => {
      composingRef.current = false;
      apply(event.currentTarget.value);
    },
    onFocus: () => latest.current.onFocusChange?.(true),
    onBlur: () => {
      commit();
      latest.current.onFocusChange?.(false);
    },
    onKeyDown: (event: KeyboardEvent<MeeshyFieldControl>) => {
      if (composingRef.current || event.nativeEvent.isComposing) return;
      if (event.key === 'Enter' && !isParagraph(input)) {
        latest.current.onSubmit?.(ledgerRef.current.emitted);
        commit();
        return;
      }
      if (event.key === 'Escape' && showsClear) {
        event.preventDefault();
        event.stopPropagation();
        clear();
        return;
      }
      if (isStepper && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        latest.current.onStep?.(event.key === 'ArrowUp' ? 1 : -1);
      }
    },
  };

  const style = {
    '--kit-field-radius': recipe.radius,
    '--kit-field-fill-opacity': recipe.fillOpacity,
    '--kit-field-muted-opacity': recipe.mutedOpacity,
    '--kit-field-content-opacity': recipe.contentOpacity,
    '--kit-field-hairline-emphasis': meeshyFieldOpacity.hairlineEmphasis,
    ...(recipe.hairlineOpacity === null ? {} : { '--kit-field-hairline-opacity': recipe.hairlineOpacity }),
    '--kit-field-min-block': `${recipe.minBlockSize}px`,
    '--kit-field-padding-block': `${recipe.paddingBlock}px`,
    '--kit-field-padding-inline': `${recipe.paddingInline}px`,
    '--kit-field-caption-gap': `${recipe.captionGap}px`,
    '--kit-field-gap': `${recipe.gap}px`,
    '--kit-field-fade': `${recipe.fadeMs}ms`,
    '--kit-field-min-lines': recipe.lines[0],
    '--kit-field-max-lines': recipe.lines[1],
    '--kit-field-value-weight': recipe.valueWeight,
  } as CSSProperties;

  const onBoxMouseDown = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (!(target instanceof Element) || target === controlRef.current) return;
    if (target.closest('.kit-field-trailing') !== null) return;
    event.preventDefault();
    controlRef.current?.focus();
  };

  return (
    <div
      {...dataAttributes(props.data)}
      className={props.className === undefined ? 'kit-field' : `kit-field ${props.className}`}
      data-kit-field
      data-kit-input={input}
      data-kit-ink={recipe.ink}
      data-kit-value-role={recipe.valueRole}
      data-contrast={props.increasedContrast === true ? 'more' : undefined}
      data-disabled={isEnabled ? undefined : 'true'}
      style={style}
      onMouseDown={onBoxMouseDown}
    >
      <div className="kit-field-box" data-kit-box data-kit-input={input}>
        {props.leading !== undefined ? (
          <LeadingMark icon={'icon' in props.leading ? props.leading.icon : undefined} glyph={'glyph' in props.leading ? props.leading.glyph : undefined} />
        ) : null}
        <span className="kit-field-body">
          {props.caption !== undefined ? <CaptionLine id={captionId} caption={props.caption} /> : null}
          {isParagraph(input) ? (
            <textarea ref={attach} rows={recipe.lines[0]} {...controlProps} />
          ) : (
            <input
              ref={attach}
              type="text"
              role={input === 'search' ? 'searchbox' : isStepper ? 'spinbutton' : undefined}
              aria-valuetext={isStepper ? props.text : undefined}
              {...controlProps}
            />
          )}
        </span>
        {hasInlineCounter && props.limit !== undefined ? (
          <CounterFace
            count={count}
            limit={props.limit}
            locale={props.locale}
            spoken={props.words.spokenCount(count, props.limit)}
            shown={showsCounter}
            id={showsCounter ? counterId : undefined}
            ink={undefined}
          />
        ) : null}
        {meeshyFieldShows.cell({ input, isBusy }) ? (
          <EndCell
            offersClear={recipe.offersClear}
            showsClear={showsClear}
            isBusy={isBusy}
            clearLabel={props.words.clear}
            busyLabel={props.words.busy}
            onClear={clear}
          />
        ) : null}
        {props.trailing !== undefined ? <span className="kit-field-trailing">{props.trailing}</span> : null}
      </div>
      <span className="kit-field-sr" aria-live="polite" data-kit-announce>
        {announcement}
      </span>
    </div>
  );
}
