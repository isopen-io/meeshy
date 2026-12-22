import { useId, useState } from 'react';

import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { RowIcon, SECTION_BRAND_INK } from '@/components/grouped-section';
import { transcriptionConsentScope, transcriptionConsentStorage } from '@/lib/calls/call-transcription-consent-scope';
import { retainedTranscriptionConsent, withdrawTranscriptionConsent } from '@/lib/calls/call-transcription-permission';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { IconOf, RowText } from '@/routes/settings-row-parts';

/**
 * **RETIRER L'ACCORD DE TRANSCRIRE MA VOIX** (#25709, D-270) — dans Confidentialité › Appels, avec « Masquer mon
 * adresse IP » : iOS retire cette permission dans les Réglages du système, le web n'a pas cet équivalent, c'est à
 * Meeshy de l'offrir. La rangée n'existe QUE si un accord est retenu sur cet appareil pour ce compte : sans accord, il
 * n'y a rien à retirer, donc rien à montrer. Retiré, elle sort en fondu comme la rangée du push de l'appareil. Un fait
 * local, aucune route ; le stockage et la clé se lisent par les modules de l'accord, ceux que lisent les appels.
 */
export function CallTranscriptionConsentRow({ language }: { readonly language: InterfaceLanguage }) {
  const [binding] = useState(() => ({ storage: transcriptionConsentStorage(), scope: transcriptionConsentScope() }));
  const [retained, setRetained] = useState<boolean>(() => retainedTranscriptionConsent(binding));
  const presence = useLayerPresence(retained ? binding : null);
  const noteId = useId();
  if (presence.value === null) return null;
  const label = translate(language, 'settings.privacy.transcription_consent');
  const withdraw = translate(language, 'settings.privacy.transcription_consent.withdraw');
  return (
    <div data-call-transcription-consent className="flex items-center gap-3 px-3.5 py-2.5" {...layerMotion(presence.leaving, { minHeight: 52 })}>
      <RowIcon tint="var(--color-ios-brand)">
        <IconOf icon={{ set: 'socle', name: 'microphone' }} size={15} />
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
        className={`btn-press grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
        style={{ minHeight: 44, minWidth: 44, outlineColor: 'var(--color-ios-brand)' }}
        onClick={() => {
          impact('light');
          withdrawTranscriptionConsent(binding);
          setRetained(false);
        }}
      >
        {withdraw}
      </button>
    </div>
  );
}
