import { GroupedSection, RowIcon, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import type { AppPreferences, DndDay, PreferencesPatch } from '@/lib/api/app-preferences';
import { translateCircleNotify } from '@/lib/i18n-circle-notify-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { IconOf, RowText, SECTION_ICON } from '@/routes/settings-row-parts';
import { SettingsSwitch } from '@/routes/settings-switch';

/**
 * **« NE PAS DÉRANGER », COMME SUR iOS** (#6722) — un réglage du COMPTE, que la passerelle applique aux pushes de tous
 * les téléphones : posé sur l'un, il se lit et se coupe ici. Chaque geste joint le décalage horaire de ce navigateur,
 * sans quoi « 22 h » se jugerait en UTC (`isWithinDnd`, `packages/shared/utils/notification-dnd.ts`). Aucun jour
 * choisi veut dire tous les jours, et un jour choisi est celui où la nuit COMMENCE.
 */
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const satisfies readonly DndDay[];

/** Un lundi quelconque : les noms des jours viennent d'`Intl`, dans la langue de l'interface. */
const MONDAY = Date.UTC(2024, 0, 1);
const dayName = (language: InterfaceLanguage, index: number, weekday: 'short' | 'long'): string =>
  new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' }).format(MONDAY + index * 86_400_000);

const TIME = /^\d{2}:\d{2}$/;

const toggledDay = (days: readonly DndDay[], day: DndDay): DndDay[] => DAYS.filter((one) => (one === day ? !days.includes(day) : days.includes(one)));

function TimeRow({ label, value, disabled, field, onChange }: { readonly label: string; readonly value: string; readonly disabled: boolean; readonly field: string; readonly onChange: (time: string) => void }) {
  return (
    <label className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <span className="min-w-0 flex-1 text-body font-medium" style={{ color: SECTION_INK }}>
        {label}
      </span>
      <input
        type="time"
        data-dnd-time={field}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const time = event.currentTarget.value;
          if (TIME.test(time)) onChange(time);
        }}
        className="rounded-chip bg-transparent px-2 text-body tabular-nums focus-visible:outline-2"
        style={{ minHeight: 44, color: SECTION_INK, outlineColor: 'var(--color-ios-brand)' }}
      />
    </label>
  );
}

export function DoNotDisturbSection({
  language,
  preferences,
  disabled,
  onEdit,
  utcOffsetMinutes = () => -new Date().getTimezoneOffset(),
}: {
  readonly language: InterfaceLanguage;
  readonly preferences: AppPreferences;
  readonly disabled: boolean;
  readonly onEdit: (patch: PreferencesPatch) => void;
  readonly utcOffsetMinutes?: () => number;
}) {
  const { dndEnabled, dndStartTime, dndEndTime, dndDays } = preferences;
  if (dndEnabled === undefined || dndStartTime === undefined || dndEndTime === undefined || dndDays === undefined) return null;
  const text = (key: Parameters<typeof translateCircleNotify>[1]) => translateCircleNotify(language, key);
  const edit = (patch: PreferencesPatch) => onEdit({ ...patch, dndUtcOffsetMinutes: utcOffsetMinutes() });
  return (
    <GroupedSection id="settings-notifications-dnd" title={text('settings.notif.dnd').toLocaleUpperCase(language)} icon={SECTION_ICON({ set: 'ecran', name: 'moon' })}>
      <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon tint="var(--ios-indigo-400)">
          <IconOf icon={{ set: 'ecran', name: 'moon' }} size={15} />
        </RowIcon>
        <RowText label={text('settings.notif.dnd')} />
        <SettingsSwitch name={text('settings.notif.dnd')} checked={dndEnabled} disabled={disabled} setting="dndEnabled" onToggle={(value) => edit({ dndEnabled: value })} />
      </div>
      {dndEnabled ? (
        <>
          <TimeRow field="start" label={text('settings.notif.dnd.start')} value={dndStartTime} disabled={disabled} onChange={(time) => edit({ dndStartTime: time })} />
          <TimeRow field="end" label={text('settings.notif.dnd.end')} value={dndEndTime} disabled={disabled} onChange={(time) => edit({ dndEndTime: time })} />
          <div role="group" aria-label={text('settings.notif.dnd.days')} className="flex flex-col gap-2 px-3.5 py-2.5">
            <span className="text-caption" style={{ color: SECTION_INK_2 }}>
              {dndDays.length === 0 ? text('settings.notif.dnd.every_day') : text('settings.notif.dnd.days')}
            </span>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((day, index) => {
                const chosen = dndDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    data-dnd-day={day}
                    aria-pressed={chosen}
                    aria-label={dayName(language, index, 'long')}
                    disabled={disabled}
                    onClick={() => {
                      impact('light');
                      edit({ dndDays: toggledDay(dndDays, day) });
                    }}
                    className="btn-press grid place-items-center rounded-chip px-2 text-caption font-semibold focus-visible:outline-2"
                    style={{
                      minHeight: 44,
                      minWidth: 44,
                      color: chosen ? 'var(--color-on-brand)' : SECTION_INK,
                      background: chosen ? 'var(--color-ios-brand)' : 'transparent',
                      outlineColor: 'var(--color-ios-brand)',
                    }}
                  >
                    {dayName(language, index, 'short')}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      ) : null}
    </GroupedSection>
  );
}
