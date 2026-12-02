import '@/styles/kit-field.css';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CompositionEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { impact } from '@/lib/view/haptics';

import type { MeeshyGlassTone } from './meeshy-glass-tone';
import {
  meeshyFieldCounterText,
  meeshyFieldLedger,
  meeshyFieldLimit,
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

export type MeeshyFieldWords = {
  readonly clear: string;
  readonly busy: string;
  readonly limitReached: string;
  readonly spokenCount: (count: number, limit: number) => string;
};

const DEFAULT_WORDS: MeeshyFieldWords = {
  clear: 'Effacer',
  busy: 'En cours',
  limitReached: 'Limite de caractères atteinte',
  spokenCount: (count, limit) => `${count} caractères sur ${limit}`,
};

export type MeeshyFieldProps = {
  readonly label: string;
  readonly text: string;
  readonly onChange: (value: string) => void;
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
  readonly words?: Partial<MeeshyFieldWords> | undefined;
  readonly onSubmit?: (value: string) => void;
  readonly onCommit?: (value: string) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly onLimitReached?: () => void;
  readonly onStep?: (delta: 1 | -1) => void;
  readonly trailing?: ReactNode;
  readonly className?: string;
};

const GLYPH_PATHS: Readonly<Record<MeeshyFieldGlyphName, string>> = {
  search: 'M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11.2 11.2 14 14',
  hashtag: 'M6 2.5 4.6 13.5M11.4 2.5 10 13.5M2.8 6h10.6M2.6 10h10.6',
};

const Glyph = ({ name }: { readonly name: MeeshyFieldGlyphName }) => (
  <svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={GLYPH_PATHS[name]} />
  </svg>
);

const ClearGlyph = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

const leadingNode = (leading: MeeshyFieldLeading | undefined): ReactNode => {
  if (leading === undefined) return null;
  if ('icon' in leading) return <Glyph name={leading.icon} />;
  return <span className="kit-field-glyph">{leading.glyph}</span>;
};

export function MeeshyFieldCounter(props: {
  readonly count: number;
  readonly limit: number;
  readonly locale?: string | undefined;
  readonly words?: Partial<MeeshyFieldWords> | undefined;
  readonly id?: string | undefined;
}) {
  const words = { ...DEFAULT_WORDS, ...props.words };
  const isNear = meeshyFieldLimit.isNear({ count: props.count, limit: props.limit });
  return (
    <span className="kit-field-counter" data-kit-counter data-near={isNear ? 'true' : undefined}>
      <span aria-hidden="true">{meeshyFieldCounterText({ count: props.count, limit: props.limit, locale: props.locale })}</span>
      <span id={props.id} className="kit-field-sr" data-kit-counter-spoken>
        {words.spokenCount(props.count, props.limit)}
      </span>
    </span>
  );
}

const isParagraph = (input: MeeshyFieldInput): boolean => input === 'paragraph';

export function MeeshyField(props: MeeshyFieldProps) {
  const input = props.input ?? 'sentence';
  const words = { ...DEFAULT_WORDS, ...props.words };
  const haptic = props.haptic ?? 'standard';
  const counterPlacement = props.counter ?? 'inline';
  const recipe = meeshyFieldRecipe({
    input,
    hasCaption: props.caption !== undefined,
    tone: props.tone,
    isEnabled: props.disabled !== true,
    increasedContrast: props.increasedContrast === true,
  });
  const id = useId();
  const captionId = `${id}-caption`;
  const counterId = `${id}-counter`;

  const controlRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const ledgerRef = useRef<MeeshyFieldLedger>(meeshyFieldLedger.create(props.text));
  const callbacksRef = useRef(props);
  callbacksRef.current = props;
  const composingRef = useRef(false);

  const [draft, setDraft] = useState(props.text);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const control = controlRef.current;
    if (control === null) return;
    const { ledger, changed } = meeshyFieldLedger.resync(ledgerRef.current, props.text);
    if (!changed || composingRef.current) return;
    ledgerRef.current = ledger;
    control.value = props.text;
    setDraft(props.text);
  }, [props.text]);

  useEffect(() => {
    if (props.autoFocus !== true) return undefined;
    const timer = setTimeout(() => controlRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [props.autoFocus]);

  const commit = (): void => {
    const { ledger, value } = meeshyFieldLedger.commit(ledgerRef.current, ledgerRef.current.emitted);
    ledgerRef.current = ledger;
    if (value !== null) callbacksRef.current.onCommit?.(value);
  };

  useEffect(() => () => commit(), []);

  const apply = (next: string): void => {
    const current = props.limit ?? null;
    const { ledger, edit } = meeshyFieldLedger.receive(ledgerRef.current, next, current);
    ledgerRef.current = ledger;
    if (edit === null) return;
    if (controlRef.current !== null && controlRef.current.value !== edit.value) controlRef.current.value = edit.value;
    setDraft(edit.value);
    if (edit.emits) callbacksRef.current.onChange(edit.value);
    announceCrossing(edit);
  };

  const announceCrossing = (edit: MeeshyFieldEdit): void => {
    if (edit.crossing === null || props.limit === undefined) return;
    const count = meeshyFieldLimit.count(ledgerRef.current.emitted);
    setAnnouncement(edit.crossing === 'reached' ? words.limitReached : words.spokenCount(count, props.limit));
    if (edit.crossing === 'reached') callbacksRef.current.onLimitReached?.();
    if (edit.crossing === 'reached' && haptic === 'standard') impact('medium');
  };

  const clear = (): void => {
    if (haptic === 'standard') impact('light');
    apply('');
    controlRef.current?.focus();
  };

  const showPrompt = meeshyFieldShows.prompt({ text: draft, caption: props.caption });
  const showClear = meeshyFieldShows.clear({ input, text: draft, isBusy: props.isBusy === true, isEnabled: props.disabled !== true });
  const showCounter = props.limit !== undefined && counterPlacement === 'inline' && meeshyFieldShows.inlineCounter({ limit: props.limit, text: draft, placement: counterPlacement });
  const describedBy = [props.caption !== undefined ? captionId : null, showCounter ? counterId : null].filter((part): part is string => part !== null).join(' ');
  const controlProps = {
    'aria-label': props.label,
    'aria-describedby': describedBy === '' ? undefined : describedBy,
    'data-kit-field-input': '',
    className: 'kit-field-control',
    defaultValue: props.text,
    disabled: props.disabled === true,
    placeholder: showPrompt ? props.prompt : undefined,
    autoCapitalize: recipe.autoCapitalize,
    autoCorrect: recipe.autocorrect ? 'on' : 'off',
    spellCheck: recipe.autocorrect,
    enterKeyHint: recipe.enterKeyHint,
    inputMode: recipe.inputMode,
    dir: 'auto',
    onInput: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => apply(event.currentTarget.value),
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      composingRef.current = false;
      apply(event.currentTarget.value);
    },
    onFocus: () => callbacksRef.current.onFocusChange?.(true),
    onBlur: () => {
      commit();
      callbacksRef.current.onFocusChange?.(false);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !isParagraph(input)) {
        callbacksRef.current.onSubmit?.(ledgerRef.current.emitted);
        commit();
        return;
      }
      if (event.key === 'Escape' && showClear) {
        event.preventDefault();
        clear();
        return;
      }
      if (input === 'numeric' && props.onStep !== undefined && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        callbacksRef.current.onStep?.(event.key === 'ArrowUp' ? 1 : -1);
      }
    },
  };

  const style: CSSProperties = {
    '--kit-field-radius': recipe.radius,
    '--kit-field-fill-opacity': recipe.fillOpacity,
    '--kit-field-muted-opacity': recipe.mutedOpacity,
    '--kit-field-content-opacity': recipe.contentOpacity,
    '--kit-field-hairline-opacity': recipe.hairlineOpacity ?? 0,
    '--kit-field-ink': recipe.inkTokens.text,
    '--kit-field-alert': recipe.inkTokens.alert,
    '--kit-field-min-block': `${recipe.minBlockSize}px`,
    '--kit-field-padding-block': `${recipe.paddingBlock}px`,
    '--kit-field-padding-inline': `${recipe.paddingInline}px`,
    '--kit-field-caption-gap': `${recipe.captionGap}px`,
    '--kit-field-value-weight': recipe.valueWeight,
  } as CSSProperties;

  return (
    <div
      className={['kit-field', props.className].filter((part) => part !== undefined).join(' ')}
      data-kit-field
      data-kit-input={input}
      data-kit-ink={recipe.ink}
      data-kit-value-role={recipe.valueRole}
      data-disabled={props.disabled === true ? 'true' : undefined}
      style={style}
      onMouseDown={(event) => {
        if (event.target instanceof HTMLElement && event.target.closest('button') !== null) return;
        if (event.target === controlRef.current) return;
        event.preventDefault();
        controlRef.current?.focus();
      }}
    >
      <div className="kit-field-box" data-kit-box data-kit-input={input}>
        {props.leading !== undefined ? <span className="kit-field-lead" aria-hidden="true">{leadingNode(props.leading)}</span> : null}
        <span className="kit-field-body">
          {props.caption !== undefined ? (
            <span id={captionId} className="kit-field-caption" data-kit-caption>
              {props.caption}
            </span>
          ) : null}
          {isParagraph(input) ? (
            <textarea ref={(node) => { controlRef.current = node; }} rows={recipe.lines[0]} {...controlProps} />
          ) : (
            <input ref={(node) => { controlRef.current = node; }} type="text" role={input === 'search' ? 'searchbox' : undefined} {...controlProps} />
          )}
        </span>
        {showCounter && props.limit !== undefined ? (
          <MeeshyFieldCounter count={meeshyFieldLimit.count(draft)} limit={props.limit} locale={props.locale} words={props.words} id={counterId} />
        ) : null}
        {props.isBusy === true ? (
          <span className="kit-field-busy" role="status" aria-label={words.busy} data-kit-busy>
            <span className="kit-field-spinner" aria-hidden="true" />
          </span>
        ) : null}
        {showClear ? (
          <button type="button" className="kit-field-clear" aria-label={words.clear} data-kit-clear onClick={clear}>
            <ClearGlyph />
          </button>
        ) : null}
        {props.trailing !== undefined ? <span className="kit-field-trailing">{props.trailing}</span> : null}
      </div>
      <span className="kit-field-sr" aria-live="polite" data-kit-announce>
        {announcement}
      </span>
    </div>
  );
}
