import { useEffect, useId, useState } from 'react';

import { Glyph } from '@/components/glyph';
import { RowIcon } from '@/components/grouped-section';
import type { PreferencesPatch } from '@/lib/api/app-preferences';
import { isDeviceTranslationCatalogLoaded, loadDeviceTranslationCatalog, translateDeviceTranslation } from '@/lib/i18n-device-translation-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spokenLanguageName } from '@/lib/view/language-name';
import { RowText } from '@/routes/settings-row-parts';
import { SettingsSwitch } from '@/routes/settings-switch';

/** Les phrases de la traduction sont-elles là ? Demandées au montage, jamais au démarrage. */
export function useDeviceTranslationCatalog(language: InterfaceLanguage): boolean {
  const [, setLoadedLanguage] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (isDeviceTranslationCatalogLoaded(language)) return undefined;
    let live = true;
    loadDeviceTranslationCatalog(language).then(
      () => {
        if (live) setLoadedLanguage(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return isDeviceTranslationCatalogLoaded(language);
}

/** Le choix part avec la langue vers laquelle traduire : le serveur s'en sert pour ce qu'il écrit lui-même. */
export const autoTranslationPatch = (enabled: boolean, language: InterfaceLanguage): PreferencesPatch => ({
  translationDisplay: enabled ? 'translated' : 'original',
  translationLanguage: language,
});

/**
 * « TRADUIRE AUTOMATIQUEMENT EN FRANÇAIS » (#26314) — un choix volontaire,
 * désactivé tant que la personne ne l'a pas fait, et gardé par son compte. Tant
 * que les réglages du compte ne sont pas lus, la rangée ne paraît pas : une
 * bascule éteinte par défaut de lecture mentirait.
 */
export function AutoTranslationRow({
  language,
  display,
  disabled,
  onEdit,
}: {
  readonly language: InterfaceLanguage;
  readonly display: string | undefined;
  readonly disabled: boolean;
  readonly onEdit: (patch: PreferencesPatch) => void;
}) {
  const captionId = useId();
  if (!useDeviceTranslationCatalog(language)) return null;
  const name = translateDeviceTranslation(language, 'settings.auto_translation').replace('{language}', () => spokenLanguageName(language));
  return (
    <div data-settings-auto-translation className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--color-ios-brand)">
        <Glyph name="translate" size={15} />
      </RowIcon>
      <RowText label={name} caption={translateDeviceTranslation(language, 'settings.auto_translation.info')} captionId={captionId} />
      <SettingsSwitch
        name={name}
        checked={display === 'translated'}
        disabled={disabled}
        describedBy={captionId}
        setting="translationDisplay"
        onToggle={(enabled) => onEdit(autoTranslationPatch(enabled, language))}
      />
    </div>
  );
}
