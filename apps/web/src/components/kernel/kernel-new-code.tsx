import { useId, useState, type FormEvent } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { PasswordInput } from '@/components/password-input';
import type { KernelKey } from '@/lib/i18n-kernel';
import { codeChecklist, codePasses, codeRejection, codeStrength, PIN_LENGTH, type KernelCodeRule } from '@/lib/kernel/kernel-code-rules';
import type { KernelCodeKind } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { CARD, INK, INK_2, useKernelText } from './kernel-parts';
import { CodeEntry } from './kernel-code-entry';
import { useForgetWhenHidden } from './use-forget-when-hidden';

const RULES: Readonly<Record<KernelCodeRule, KernelKey>> = {
  length: 'kernel.setup.rule.length',
  mix: 'kernel.setup.rule.mix',
  sequence: 'kernel.setup.rule.sequence',
  personal: 'kernel.setup.rule.personal',
};
const STRENGTHS: readonly KernelKey[] = ['kernel.setup.strength.weak', 'kernel.setup.strength.weak', 'kernel.setup.strength.fair', 'kernel.setup.strength.good', 'kernel.setup.strength.great'];

type NewCodeProps = { readonly kind: KernelCodeKind; readonly names: readonly string[]; readonly initial?: string; readonly submitLabel: string; readonly onSubmit: (code: string) => void };

function Strength({ level }: { readonly level: number }) {
  const text = useKernelText();
  const name = text.say(STRENGTHS[level] ?? 'kernel.setup.strength.weak');
  return (
    <div className="flex items-center gap-3 text-caption" style={INK_2}>
      <span>{text.say('kernel.setup.strength')}</span>
      <span role="meter" aria-label={text.say('kernel.setup.strength')} aria-valuemin={0} aria-valuemax={4} aria-valuenow={level} aria-valuetext={name} className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: step <= level ? 'var(--color-ios-brand)' : 'color-mix(in srgb, var(--color-ios-ink-3) 40%, transparent)' }} />
        ))}
      </span>
      <span style={INK}>{level === 0 ? '' : name}</span>
    </div>
  );
}

function DigitsCode({ names, submitLabel, onSubmit }: NewCodeProps) {
  const text = useKernelText();
  const alertId = useId();
  const [refused, setRefused] = useState<{ readonly count: number; readonly key: KernelKey | null }>({ count: 0, key: null });
  const submit = (code: string): void => {
    if (codePasses(code, 'digits', names)) return onSubmit(code);
    const rejection = codeRejection(code);
    const key: KernelKey = rejection === 'date' ? 'kernel.code.date' : rejection === 'repeated' ? 'kernel.code.repeated' : 'kernel.code.sequence';
    setRefused(({ count }) => ({ count: count + 1, key }));
  };
  return (
    <>
      <p id={alertId} role="alert" className="min-h-6 text-center text-body" style={{ color: 'var(--color-error)' }}>
        {refused.key === null ? '' : text.say(refused.key)}
      </p>
      <CodeEntry kind="digits" minimum={PIN_LENGTH} refusals={refused.count} label={text.say('kernel.setup.code.title')} describedBy={alertId} submitLabel={submitLabel} onSubmit={submit} />
    </>
  );
}

function AlphanumericCode({ names, initial = '', submitLabel, onSubmit }: NewCodeProps) {
  const text = useKernelText();
  const id = useId();
  const rulesId = useId();
  const [code, setCode] = useState(initial);
  useForgetWhenHidden(() => setCode(''));
  const passes = codePasses(code, 'alphanumeric', names);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!passes) return;
    setCode('');
    onSubmit(code);
  };
  return (
    <form onSubmit={submit} autoComplete="off" className="grid gap-4" data-kernel-code-form>
      <label htmlFor={id} className="sr-only">
        {text.say('kernel.setup.code.title')}
      </label>
      <PasswordInput id={id} autoComplete="one-time-code" value={code} onValue={setCode} placeholder={text.say('kernel.setup.code.placeholder')} describedBy={rulesId} className="w-full rounded-field px-4 text-body focus-visible:outline-2" style={{ minHeight: 52, ...INK, ...CARD, border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)', outlineColor: 'var(--color-ios-brand)' }} />
      <Strength level={codeStrength(code, 'alphanumeric', names)} />
      <ul id={rulesId} className="grid gap-2">
        {codeChecklist(code, 'alphanumeric', names).map(({ rule, met }) => (
          <li key={rule} data-kernel-rule={rule} data-met={met} className="flex items-center gap-2 text-caption" style={met ? INK : INK_2}>
            <span aria-hidden="true" style={met ? { color: 'var(--color-ios-brand)' } : undefined}>
              <GlyphSvg glyph={met ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={18} />
            </span>
            {text.say(RULES[rule])}
            <span className="sr-only">{text.say(met ? 'kernel.setup.rule.met' : 'kernel.setup.rule.unmet')}</span>
          </li>
        ))}
      </ul>
      <ActionButton type="submit" disabled={!passes}>
        {submitLabel}
      </ActionButton>
    </form>
  );
}

/** Choisir un code : les règles se cochent pendant la frappe, et un code qui se devine ne passe pas. */
export const NewCodeField = (props: NewCodeProps) => (props.kind === 'digits' ? <DigitsCode {...props} /> : <AlphanumericCode {...props} />);
