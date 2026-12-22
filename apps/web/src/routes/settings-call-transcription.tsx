import { useId, useState } from 'react';

import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { RowIcon, SECTION_BRAND_INK } from '@/components/grouped-section';
import { transcriptionConsentScope } from '@/lib/calls/call-transcription-consent-scope';
import { retainedTranscriptionConsent, withdrawTranscriptionConsent, type WithdrawableConsentStorage } from '@/lib/calls/call-transcription-permission';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { safeLocalStorage } from '@/lib/storage';
import { IconOf, RowText } from '@/routes/settings-row-parts';
import { impact } from '@/lib/view/haptics';

/**
 * **RETIRER L'ACCORD DE TRANSCRIRE MA VOIX** (#25709, D-270) — dans Confidentialité › Appels, avec « Masquer mon
 * adresse IP » : iOS retire cette permission dans les Réglages du système, le web n'a pas cet équivalent, c'est à
 * Meeshy de l'offrir. La rangée n'existe QUE si un accord est retenu sur cet appareil pour ce compte : sans accord, il
 * n'y a rien à retirer, donc rien à montrer. Un fait local, aucune route ; la clé se lit par le module de l'accord.
 */
export function CallTranscriptionConsentRow({ language }: { readonly language: InterfaceLanguage }) {
  const [storage] = useState<WithdrawableConsentStorage>(() => safeLocalStorage());
  const scope = transcriptionConsentScope();
  const [retained, setRetained] = useState<boolean>(() => retainedTranscriptionConsent({ storage, scope }));
  const noteId = useId();
  if (!retained) return null;
  const label = translate(language, 'settings.privacy.transcription_consent');
  const withdraw = translate(language, 'settings.privacy.transcription_consent.withdraw');
  return (
    <div data-call-transcription-consent className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--color-ios-brand)">
        <IconOf icon={{ set: 'socle', name: 'phone' }} size={15} />
      </RowIcon>
      <RowText
        label={label}
        note={{ label: translate(language, 'settings.privacy.transcription_consent.question'), text: translate(language, 'settings.privacy.transcription_consent.info'), glyph: SETTINGS_GLYPHS.info }}
        noteId={noteId}
      />
      <button
        type="button"
        data-call-transcription-withdraw
        aria-label={`${withdraw} — ${label}`}
        aria-describedby={noteId}
        className="shrink-0 text-body font-medium active:opacity-60"
        style={{ minHeight: 44, minWidth: 44, color: SECTION_BRAND_INK }}
        onClick={() => {
          impact('light');
          withdrawTranscriptionConsent({ storage, scope });
          setRetained(false);
        }}
      >
        {withdraw}
      </button>
    </div>
  );
}
