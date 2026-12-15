import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * « RESTER CONNECTÉ » (#24012, D-253) — UNE ligne, la même à chaque porte
 * d'entrée : une case native, son libellé court, 44 px de cible. Aucune phrase
 * d'explication : le détail est dans les conditions d'utilisation.
 */
export function KeepSignedIn({
  language,
  checked,
  onChange,
}: {
  readonly language: InterfaceLanguage;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label
      data-keep-signed-in
      className="-my-2 flex cursor-pointer items-center gap-3 justify-self-start text-caption"
      style={{ minHeight: 44, color: 'var(--color-ios-ink-2)' }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="size-5 shrink-0"
        style={{ accentColor: 'var(--color-ios-brand)' }}
      />
      {translate(language, 'accounts.keep_signed_in')}
    </label>
  );
}
