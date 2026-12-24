import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import { loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { ConfirmDialog } from './confirm-dialog';

function VoiceConsentQuestion({ language, accept, onClosed }: { readonly language: InterfaceLanguage; readonly accept: () => Promise<void>; readonly onClosed: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      name="voice-consent"
      title={translateVoiceRights(language, 'voiceRights.invite.title')}
      body={translateVoiceRights(language, 'voiceRights.invite.body')}
      cancelLabel={translateVoiceRights(language, 'voiceRights.invite.later')}
      confirmLabel={translateVoiceRights(language, 'voiceRights.invite.accept')}
      tone="default"
      busy={busy}
      onConfirm={() => {
        setBusy(true);
        void accept().then(onClosed, onClosed);
      }}
      onCancel={onClosed}
    />
  );
}

/**
 * LA QUESTION DU PREMIER VOCAL (#16352) — montée à la demande par l'envoi,
 * comme `askSaveAgain`, et modale jusqu'à ce que l'accord soit enregistré : on
 * ne quitte ni ne modifie le composeur pendant que son vocal attend. « Plus
 * tard », Échap et le retour matériel la referment sans rien accorder, et le
 * vocal part.
 */
export async function askVoiceConsent(language: InterfaceLanguage, accept: () => Promise<void>): Promise<void> {
  await loadVoiceRightsCatalog(language);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise<void>((resolve) => {
    root.render(<VoiceConsentQuestion language={language} accept={accept} onClosed={resolve} />);
  }).finally(() => {
    root.unmount();
    container.remove();
  });
}
