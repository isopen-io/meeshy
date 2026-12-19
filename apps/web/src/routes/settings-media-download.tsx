import { useId, type ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, RowIcon, SECTION_INK } from '@/components/grouped-section';
import { InfoNoted } from '@/components/info-hint';
import { translate } from '@/lib/i18n-catalog';
import { translateCircleNotify } from '@/lib/i18n-circle-notify-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { AUTO_DOWNLOAD_POLICIES, type AutoDownloadKind, type AutoDownloadPolicy } from '@/lib/media/auto-download-policy';
import { mediaDownloadStore, useMediaDownloadPreferences, type MediaDownloadStore } from '@/lib/media/media-download-preferences';
import { SettingsSwitch } from '@/routes/settings-switch';

export type GalleryToggle = { readonly checked: boolean; readonly disabled: boolean; readonly onToggle: (enabled: boolean) => void };

/**
 * **LE TÉLÉCHARGEMENT AUTOMATIQUE DES MÉDIAS** (#6333) — la rangée de
 * `MediaDownloadSettingsView` d'iOS, dans la section « Données » : une
 * politique par type (images, vidéos), tenue par l'appareil, entendue par le
 * fil sans recharger. Au-delà de ce qu'elle permet, la bulle DEMANDE ; sous
 * 100 Ko, le média part toujours seul — la légende le dit.
 */
const POLICY_KEY = {
  always: 'media.policy.always',
  wifiAndGoodCellular: 'media.policy.wifiAndGoodCellular',
  wifiOnly: 'media.policy.wifiOnly',
  never: 'media.policy.never',
} as const satisfies Readonly<Record<AutoDownloadPolicy, string>>;

const KINDS: readonly { readonly kind: AutoDownloadKind; readonly label: 'settings.media_download.images' | 'settings.media_download.videos'; readonly icon: ReactNode }[] = [
  { kind: 'image', label: 'settings.media_download.images', icon: <Glyph name="image" size={15} /> },
  { kind: 'video', label: 'settings.media_download.videos', icon: <GlyphSvg glyph={CALLS_GLYPHS.videoCamera} size={15} /> },
];

const isPolicy = (value: string): value is AutoDownloadPolicy => (AUTO_DOWNLOAD_POLICIES as readonly string[]).includes(value);

function GalleryRow({ language, gallery }: { readonly language: InterfaceLanguage; readonly gallery: GalleryToggle }) {
  const label = translate(language, 'settings.media.autosave.title');
  const noteId = useId();
  return (
    <div className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--color-success)">
        <Glyph name="image" size={15} />
      </RowIcon>
      <span className="min-w-0 flex-1">
        <InfoNoted
          note={{ label: translateCircleNotify(language, 'settings.media.autosave.question'), text: translateCircleNotify(language, 'settings.media.autosave.note'), glyph: SETTINGS_GLYPHS.info }}
          inline
          noteId={noteId}
        >
          <span className="block break-words text-body font-medium" style={{ color: SECTION_INK }}>
            {label}
          </span>
        </InfoNoted>
      </span>
      <SettingsSwitch name={label} checked={gallery.checked} disabled={gallery.disabled} describedBy={noteId} setting="saveMediaToGallery" onToggle={gallery.onToggle} />
    </div>
  );
}

export function MediaDownloadRows({
  language,
  store = mediaDownloadStore(),
  gallery = null,
}: {
  readonly language: InterfaceLanguage;
  readonly store?: MediaDownloadStore;
  readonly gallery?: GalleryToggle | null;
}) {
  const preferences = useMediaDownloadPreferences(store);
  const captionId = useId();
  return (
    <div data-settings-media-download className="grid">
      <div className="px-3.5 pt-2.5">
        <InfoNoted
          note={{
            label: translate(language, 'settings.media_download.question'),
            text: translate(language, 'settings.media_download.info'),
            glyph: SETTINGS_GLYPHS.info,
          }}
          noteId={captionId}
        >
          <span className="block text-body font-medium" style={{ color: SECTION_INK }}>
            {translate(language, 'settings.media_download')}
          </span>
        </InfoNoted>
      </div>
      {KINDS.map(({ kind, label, icon }) => (
        <label key={kind} className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 52 }}>
          <RowIcon tint="var(--ios-indigo-400)">{icon}</RowIcon>
          <span className="min-w-0 flex-1 text-body font-medium" style={{ color: SECTION_INK }}>
            {translate(language, label)}
          </span>
          <select
            data-media-download={kind}
            aria-describedby={captionId}
            value={preferences[kind]}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (isPolicy(next)) store.setPolicy(kind, next);
            }}
            className="shrink-0 rounded-chip bg-transparent px-2 text-body font-semibold focus-visible:outline-2"
            style={{ minHeight: 44, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
          >
            {AUTO_DOWNLOAD_POLICIES.map((policy) => (
              <option key={policy} value={policy}>
                {translate(language, POLICY_KEY[policy])}
              </option>
            ))}
          </select>
        </label>
      ))}
      {gallery === null ? null : <GalleryRow language={language} gallery={gallery} />}
    </div>
  );
}

/** Le volet des médias : sous l'en-tête « Médias », la carte ne redit pas son nom. */
export function MediaDownloadSection({ language, gallery = null }: { readonly language: InterfaceLanguage; readonly gallery?: GalleryToggle | null }) {
  return (
    <GroupedSection id="settings-media" untitled title={translate(language, 'settings.media')} icon={null}>
      <MediaDownloadRows language={language} gallery={gallery} />
    </GroupedSection>
  );
}
