import { createRoot } from 'react-dom/client';

import { loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { VoiceInviteAnswer } from '@/lib/send/voice-consent-invite';

import { ConfirmDialog } from './confirm-dialog';

/**
 * LA QUESTION DU PREMIER VOCAL (#16352) — montée à la demande par l'envoi,
 * comme `askSaveAgain`. « Plus tard », Échap et le retour matériel rendent la
 * même réponse : `later`, et le vocal part.
 */
export async function askVoiceConsent(language: InterfaceLanguage): Promise<VoiceInviteAnswer> {
  await loadVoiceRightsCatalog(language);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise<VoiceInviteAnswer>((resolve) => {
    root.render(
      <ConfirmDialog
        name="voice-consent"
        title={translateVoiceRights(language, 'voiceRights.invite.title')}
        body={translateVoiceRights(language, 'voiceRights.invite.body')}
        cancelLabel={translateVoiceRights(language, 'voiceRights.invite.later')}
        confirmLabel={translateVoiceRights(language, 'voiceRights.invite.accept')}
        tone="default"
        onConfirm={() => resolve('grant')}
        onCancel={() => resolve('later')}
      />,
    );
  }).finally(() => {
    root.unmount();
    container.remove();
  });
}
