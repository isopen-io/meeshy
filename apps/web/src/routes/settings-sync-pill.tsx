import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, SECTION_INK } from '@/components/grouped-section';
import { translateCircleNotify, type CircleNotifyCatalogKey } from '@/lib/i18n-circle-notify-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { SyncPillPreferences } from '@/lib/view/sync-pill-filter';
import { syncPillPreferences, useSyncPillPreferences, type SyncPillPreferencesStore } from '@/lib/view/sync-pill-preferences';
import { SettingsSwitch } from '@/routes/settings-switch';

/**
 * **LA PASTILLE DE SYNCHRONISATION, FAMILLE PAR FAMILLE** (#25339) — miroir de `SyncPillSettingsSection` iOS (#25336),
 * dans le volet Notifications : la frappe par destination (l'Inbox par défaut, les groupes et les communautés sur
 * option), puis la connexion, les envois, les proches et le Jeu. Un réglage LOCAL à l'appareil : il ne touche que
 * l'affichage. Les envois échoués et les alertes ne se règlent pas — le (i) du titre le dit, plutôt qu'une ligne de
 * plus sous les bascules. Ses libellés vivent dans le catalogue des volets (`i18n-circle-notify-catalog.ts`), que le
 * volet charge avec lui : le catalogue d'interface est à son plafond.
 */
const ROWS: readonly { readonly field: keyof SyncPillPreferences; readonly label: CircleNotifyCatalogKey }[] = [
  { field: 'typingInDirect', label: 'settings.sync_pill.typing_direct' },
  { field: 'typingInGroups', label: 'settings.sync_pill.typing_groups' },
  { field: 'typingInCommunities', label: 'settings.sync_pill.typing_communities' },
  { field: 'showsConnection', label: 'settings.sync_pill.connection' },
  { field: 'showsOutbox', label: 'settings.sync_pill.outbox' },
  { field: 'showsCloseOnes', label: 'settings.sync_pill.close_ones' },
  { field: 'showsGame', label: 'settings.sync_pill.game' },
];

export function SyncPillSection({ language, store = syncPillPreferences }: { readonly language: InterfaceLanguage; readonly store?: SyncPillPreferencesStore }) {
  const preferences = useSyncPillPreferences(store);
  return (
    <GroupedSection
      id="settings-sync-pill"
      title={translateCircleNotify(language, 'settings.sync_pill.title')}
      icon={null}
      note={{ label: translateCircleNotify(language, 'settings.sync_pill.question'), text: translateCircleNotify(language, 'settings.sync_pill.footer'), glyph: SETTINGS_GLYPHS.info }}
    >
      <div data-settings-sync-pill className="grid">
        {ROWS.map(({ field, label }) => {
          const name = translateCircleNotify(language, label);
          return (
            <div key={field} className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 52 }}>
              <span className="min-w-0 flex-1 break-words text-body font-medium" style={{ color: SECTION_INK }}>
                {name}
              </span>
              <SettingsSwitch name={name} checked={preferences[field]} setting={`syncPill-${field}`} onToggle={(checked) => store.set({ [field]: checked })} />
            </div>
          );
        })}
      </div>
    </GroupedSection>
  );
}
