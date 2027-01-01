import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent, type PointerEvent } from 'react';

import '@/styles/kernel.css';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { PasswordInput } from '@/components/password-input';
import { PIN_LENGTH } from '@/lib/kernel/kernel-code-rules';
import type { KernelCodeKind } from '@/lib/kernel/kernel-wire';
import { impact, warning } from '@/lib/view/haptics';
import { modalLayersOpen } from '@/lib/view/modal-layers';
import { ActionButton } from '@/routes/link-page-parts';

import { CARD, FOCUS, INK, INK_2, TextButton, useKernelText } from './kernel-parts';
import { useForgetWhenHidden } from './use-forget-when-hidden';

/** Le dernier point se remplit sous les yeux avant que le code parte. */
const LAST_DOT_MS = 80;
/** Le temps de garder « Effacer » enfoncé pour tout effacer. */
const HOLD_TO_CLEAR_MS = 500;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'delete'] as const;

export type CodeEntryProps = {
  readonly kind: KernelCodeKind;
  readonly busy?: boolean;
  /** L'heure de réessayer n'est pas venue : aucun code ne part, et la raison se lit au-dessus. */
  readonly closed?: boolean;
  /** Change à chaque refus : la saisie se vide et les points le montrent. */
  readonly refusals?: number;
  readonly minimum?: number;
  readonly label: string;
  readonly describedBy?: string;
  readonly submitLabel?: string;
  readonly onSubmit: (code: string) => void;
};

/** Un code ne part jamais d'un pavé quitté : le battement s'annule au démontage et quand l'onglet se masque. */
function useBeat(onSubmit: (code: string) => void, clear: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ onSubmit, clear });
  latest.current = { onSubmit, clear };
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const cancel = (): void => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
    const hidden = (): void => {
      if (document.visibilityState !== 'hidden') return;
      cancel();
      setHeld(false);
      latest.current.clear();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  const send = (code: string): void => {
    setHeld(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHeld(false);
      latest.current.clear();
      latest.current.onSubmit(code);
    }, LAST_DOT_MS);
  };
  return { held, send };
}

/** Une frappe n'est un essai de code que sur le pavé, ou quand rien n'a le focus et qu'aucune couche ne couvre l'écran. */
const isTypedOn = (pad: HTMLElement | null, target: EventTarget | null): boolean =>
  (target instanceof Node && pad?.contains(target) === true) || (target === document.body && !modalLayersOpen());

function PinPad({ busy = false, closed = false, refusals = 0, label, describedBy, onSubmit }: CodeEntryProps) {
  const text = useKernelText();
  const [code, setCode] = useState('');
  // Deux frappes tiennent dans une même image : la saisie se lit ici, l'état ne fait que la montrer.
  const typed = useRef('');
  const show = (next: string): void => {
    typed.current = next;
    setCode(next);
  };
  const { held, send } = useBeat(onSubmit, () => show(''));
  const waiting = busy || held;
  const sending = useRef(waiting);
  sending.current = waiting;
  const filled = waiting ? PIN_LENGTH : code.length;

  const tap = (key: string): void => {
    if (waiting || closed || typed.current.length >= PIN_LENGTH) return;
    impact('light');
    if (key === 'delete') return show(typed.current.slice(0, -1));
    show(`${typed.current}${key}`);
    if (typed.current.length === PIN_LENGTH) send(typed.current);
  };
  /** Un chiffre compte dès que le doigt se pose ; le clic qui suit se tait. Un lecteur d'écran ou le clavier n'envoie que le clic. */
  const pressed = useRef(new Set<string>());
  /** Garder « Effacer » enfoncé efface tout (#26950). */
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = (): void => {
    if (hold.current !== null) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(() => release, []);
  const press = (key: string, event: PointerEvent): void => {
    if (event.button !== 0) return;
    pressed.current.add(key);
    tap(key);
    release();
    if (key !== 'delete') return;
    hold.current = setTimeout(() => {
      if (sending.current || typed.current === '') return;
      impact('light');
      show('');
    }, HOLD_TO_CLEAR_MS);
  };
  const click = (key: string, event: MouseEvent): void => {
    const counted = pressed.current.delete(key) && event.detail !== 0;
    if (!counted) tap(key);
  };
  const latest = useRef(tap);
  latest.current = tap;
  const pad = useRef<HTMLDivElement>(null);
  useEffect(() => {
    pad.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !isTypedOn(pad.current, event.target)) return;
      if (/^\d$/.test(event.key)) latest.current(event.key);
      else if (event.key === 'Backspace') latest.current('delete');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div ref={pad} tabIndex={-1} role="group" aria-label={label} aria-describedby={describedBy} className="kernel-pad outline-none focus-visible:shadow-none grid justify-items-center gap-6">
      <div key={refusals} className={`kernel-dots flex h-6 items-center ${refusals > 0 ? 'kernel-refused' : ''} ${waiting ? 'kernel-wave' : ''}`} data-kernel-dots={filled} aria-hidden="true">
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <span key={index} className="kernel-dot" style={{ '--dot': index } as CSSProperties} data-filled={index < filled ? '' : undefined} />
        ))}
      </div>
      <p role="status" className="sr-only">
        {waiting ? text.say('kernel.pin.working') : text.count('kernel.pin.count', code.length)}
      </p>
      <div dir="ltr" className="kernel-keys">
        {KEYS.map((key) =>
          key === '' ? (
            <span key="blank" />
          ) : (
            <button key={key} type="button" data-kernel-key={key} aria-disabled={waiting || closed} aria-label={key === 'delete' ? text.say('kernel.pin.delete') : `${text.say('kernel.pin.digit')} ${key}`} onPointerDown={(event) => press(key, event)} onPointerUp={release} onPointerLeave={release} onPointerCancel={release} onClick={(event) => click(key, event)} className={`kernel-key btn-press grid place-items-center rounded-full font-medium tabular-nums ${FOCUS}`} style={key === 'delete' ? INK : { ...CARD, ...INK }}>
              {key === 'delete' ? <GlyphSvg glyph={KERNEL_GLYPHS.backspace} size={26} /> : key}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

const FIELD = { minHeight: 52, ...INK, ...CARD, border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)', outlineColor: 'var(--color-ios-brand)' } as const;

function CodeField({ busy = false, closed = false, refusals = 0, minimum = PIN_LENGTH, label, describedBy, submitLabel, onSubmit }: CodeEntryProps) {
  const text = useKernelText();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [code, setCode] = useState('');
  useEffect(() => form.current?.querySelector('input')?.focus({ preventScroll: true }), []);
  useEffect(() => setCode(''), [refusals]);
  useForgetWhenHidden(() => setCode(''));
  const tooShort = [...code].length < minimum;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || closed || tooShort) return;
    setCode('');
    impact('light');
    onSubmit(code);
  };
  return (
    <form ref={form} onSubmit={submit} autoComplete="off" className="grid w-full gap-4" data-kernel-code-form>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <PasswordInput id={id} autoComplete="one-time-code" value={code} onValue={setCode} placeholder={text.say('kernel.pin.placeholder')} describedBy={describedBy} className="w-full rounded-field px-4 text-body focus-visible:outline-2" style={FIELD} />
      <ActionButton type="submit" busy={busy} disabled={busy || closed || tooShort}>
        {submitLabel ?? text.say('kernel.pin.submit')}
      </ActionButton>
    </form>
  );
}

/** Un refus se sent là où le navigateur sait vibrer. */
export function CodeEntry(props: CodeEntryProps) {
  const { refusals = 0 } = props;
  const felt = useRef(refusals);
  useEffect(() => {
    if (refusals > felt.current) warning();
    felt.current = refusals;
  }, [refusals]);
  return props.kind === 'digits' ? <PinPad {...props} /> : <CodeField {...props} />;
}

/** Un code dont on ne connaît pas la forme (dossier, coffre ancien) garde sa bascule. */
export function SwitchableCodeEntry({ initial, canSwitch = true, onSubmit, ...entry }: Omit<CodeEntryProps, 'kind' | 'onSubmit'> & { readonly initial: KernelCodeKind; readonly canSwitch?: boolean; readonly onSubmit: (code: string, kind: KernelCodeKind) => void }) {
  const text = useKernelText();
  const [kind, setKind] = useState(initial);
  return (
    <div className="grid w-full justify-items-center gap-3">
      <CodeEntry key={kind} kind={kind} {...entry} onSubmit={(code) => onSubmit(code, kind)} />
      {canSwitch ? (
        <TextButton data="code-kind" disabled={entry.busy === true} onClick={() => setKind(kind === 'digits' ? 'alphanumeric' : 'digits')}>
          {text.say(kind === 'digits' ? 'kernel.pin.useAlphanumeric' : 'kernel.pin.useDigits')}
        </TextButton>
      ) : null}
    </div>
  );
}

export function CodeTitle({ title, detail, alert, alertId }: { readonly title: string; readonly detail?: string | undefined; readonly alert?: string | null | undefined; readonly alertId?: string }) {
  return (
    <div className="grid justify-items-center gap-2 text-center">
      <h2 className="text-thread font-semibold" style={INK}>
        {title}
      </h2>
      {detail === undefined ? null : (
        <p className="text-body" style={INK_2}>
          {detail}
        </p>
      )}
      <p id={alertId} role="alert" className="min-h-6 text-body" style={{ color: 'var(--color-error)' }}>
        {alert ?? ''}
      </p>
    </div>
  );
}
