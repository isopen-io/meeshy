import { useState } from 'react';

import { Field } from './field';

/** LE CODE À SIX CHIFFRES REÇU PAR SMS (#6326, #6650) — chiffres seuls, proposé par le téléphone, refus sous le champ. */
export function SmsCodeField({
  id,
  label,
  value,
  onValue,
  error,
  disabled = false,
  marker,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onValue: (digits: string) => void;
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly marker?: Readonly<Record<`data-${string}`, string>> | undefined;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Field id={id} label={label} tint="var(--color-ios-brand)" focused={focused} error={error}>
      {({ id: inputId, describedBy }) => (
        <input
          id={inputId}
          {...marker}
          aria-describedby={describedBy}
          aria-invalid={error !== undefined}
          dir="ltr"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint="done"
          autoFocus
          disabled={disabled}
          value={value}
          onInput={(event) => onValue(event.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="000000"
          className="w-full bg-transparent py-3 text-center text-input font-semibold tracking-wide outline-none"
          style={{ color: 'var(--color-ios-ink)' }}
        />
      )}
    </Field>
  );
}
