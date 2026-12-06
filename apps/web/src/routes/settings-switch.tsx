import { IosSwitch } from '@/components/ios-switch';
import { impact } from '@/lib/view/haptics';

/**
 * **LA BASCULE D'UNE RANGÉE DES RÉGLAGES** (#21807) — une seule, pour la
 * confidentialité, les notifications, la traduction sur l'appareil, la voix et
 * la page éditeur : un bouton `role="switch"` de 56 × 44 qui porte `IosSwitch`,
 * enfonce au toucher (`btn-press`) et confirme d'une haptique légère, comme le
 * `Toggle` d'iOS. Le (i) d'une rangée reste HORS du bouton.
 */
export function SettingsSwitch({
  name,
  checked,
  disabled = false,
  describedBy,
  setting,
  tint,
  onToggle,
}: {
  readonly name: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly describedBy?: string;
  readonly setting: string;
  readonly tint?: string;
  readonly onToggle: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={name}
      {...(describedBy === undefined || describedBy === '' ? {} : { 'aria-describedby': describedBy })}
      data-setting={setting}
      disabled={disabled}
      onClick={() => {
        impact('light');
        onToggle(!checked);
      }}
      className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2"
      style={{ minWidth: 56, minHeight: 44, outlineColor: 'var(--color-ios-brand)', opacity: disabled ? 0.5 : 1 }}
    >
      <IosSwitch checked={checked} {...(tint === undefined ? {} : { tint })} />
    </button>
  );
}
