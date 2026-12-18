import { useId, useState } from 'react';

import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { RowIcon } from '@/components/grouped-section';
import { readHideIpAddress, writeHideIpAddress } from '@/lib/calls/call-address-privacy';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { IconOf, RowText } from '@/routes/settings-row-parts';
import { SettingsSwitch } from '@/routes/settings-switch';

/**
 * **« MASQUER MON ADRESSE IP DANS LES APPELS »** (#11507) — la rangée de
 * Confidentialité › Appels d'iOS. Un réglage de l'APPAREIL (aucun champ de compte,
 * aucune route) : il se lit au chargement et vaut dès l'appel suivant.
 */
export function CallAddressRow({ language }: { readonly language: InterfaceLanguage }) {
  const [hidden, setHidden] = useState<boolean>(() => readHideIpAddress());
  const captionId = useId();
  const noteId = useId();
  const label = translate(language, 'settings.privacy.hide_ip');
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--color-success)">
        <IconOf icon={{ set: 'ecran', name: 'shieldCheck' }} size={15} />
      </RowIcon>
      <RowText
        label={label}
        caption={translate(language, 'settings.privacy.hide_ip.info')}
        captionId={captionId}
        note={{ label: translate(language, 'settings.privacy.hide_ip.question'), text: translate(language, 'settings.privacy.hide_ip.more'), glyph: SETTINGS_GLYPHS.info }}
        noteId={noteId}
      />
      <SettingsSwitch
        name={label}
        checked={hidden}
        describedBy={`${captionId} ${noteId}`}
        setting="hideIPAddress"
        onToggle={(next) => {
          writeHideIpAddress(next);
          setHidden(next);
        }}
      />
    </div>
  );
}
