import type { HTMLAttributes } from 'react';

import { SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { InfoHintButton, InfoHintText, useInfoHint, type InfoHint } from '@/components/info-hint';
import { BRAND_BUTTON_STYLE, LinksGlyph } from '@/routes/links-parts';
import { PendingLabel } from '@/routes/link-page-parts';

/**
 * **LES CHAMPS DES CRÉATIONS DE LIENS** (#6408, #6409) — un champ libellé, qui
 * dit son aide et son refus SOUS lui (`aria-describedby`, `aria-invalid`), et
 * le bouton d'envoi. Les sections et bascules viennent de `share-link-form.tsx`,
 * pour que les trois créations aient la même grammaire.
 */

const BRAND = 'var(--color-ios-brand)';

export function Field({
  id,
  label,
  placeholder,
  value,
  onChange,
  help,
  error,
  type = 'text',
  inputMode,
  dir,
  maxLength,
  min,
  required = false,
  note,
  autoComplete = 'off',
}: {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly help?: string;
  readonly error?: string | null;
  readonly type?: 'text' | 'url' | 'date' | 'email';
  readonly autoComplete?: 'off' | 'email';
  readonly inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'];
  readonly dir?: 'ltr';
  readonly maxLength?: number;
  readonly min?: string;
  readonly required?: boolean;
  /** Ce que le libellé ne dit pas, derrière un (i) à côté de lui. */
  readonly note?: InfoHint;
}) {
  const info = useInfoHint();
  const invalid = error !== undefined && error !== null;
  const described = [help === undefined ? null : `${id}-help`, note === undefined ? null : info.id, invalid ? `${id}-error` : null].filter((part): part is string => part !== null).join(' ');
  return (
    <div data-field={id} className="grid gap-0.5 px-3.5 py-2 focus-within:outline-2 focus-within:-outline-offset-2" style={{ outlineColor: BRAND }}>
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="text-chip font-medium" style={{ color: invalid ? 'var(--color-error)' : SECTION_INK_2 }}>
          {label}
        </label>
        {note === undefined ? null : <InfoHintButton hint={note} state={info} />}
      </div>
      {note === undefined ? null : <InfoHintText hint={note} state={info} />}
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize="off"
        spellCheck={false}
        required={required}
        aria-invalid={invalid}
        {...(described === '' ? {} : { 'aria-describedby': described })}
        {...(inputMode === undefined ? {} : { inputMode })}
        {...(dir === undefined ? {} : { dir })}
        {...(maxLength === undefined ? {} : { maxLength })}
        {...(min === undefined ? {} : { min })}
        onInput={(event) => onChange(event.currentTarget.value)}
        className="min-w-0 bg-transparent text-body outline-none"
        style={{ minHeight: 44, color: SECTION_INK }}
      />
      {help === undefined ? null : (
        <p id={`${id}-help`} className="break-all text-chip" style={{ color: SECTION_INK_2 }}>
          {help}
        </p>
      )}
      {invalid ? (
        <p id={`${id}-error`} data-field-error className="text-chip font-medium" style={{ color: 'var(--color-error)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function SubmitButton({ label, disabled, submitting = false }: { readonly label: string; readonly disabled: boolean; readonly submitting?: boolean }) {
  return (
    <button
      type="submit"
      data-link-submit
      disabled={disabled}
      aria-disabled={disabled}
      aria-busy={submitting}
      className="btn-press flex w-full items-center justify-center gap-2 rounded-card text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ ...BRAND_BUTTON_STYLE, minHeight: 50, opacity: disabled && !submitting ? 0.55 : 1 }}
    >
      {submitting ? null : <LinksGlyph name="link" size={18} />}
      <PendingLabel pending={submitting}>{label}</PendingLabel>
    </button>
  );
}

export function FormError({ text }: { readonly text: string | null }) {
  return text === null ? null : (
    <p role="alert" data-link-create-error className="text-center text-caption font-medium" style={{ color: 'var(--color-error)' }}>
      {text}
    </p>
  );
}
