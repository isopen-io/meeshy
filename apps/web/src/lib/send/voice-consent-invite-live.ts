import { askVoiceConsent } from '@/components/voice-consent-invite';
import { CONSENTS_QUERY_KEY, consentsQueryOptions, type GrantedConsents } from '@/lib/api/consents';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { missingVoiceRight, performVoiceRightEdit } from '@/lib/api/voice-rights';
import { loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { createVoiceConsentInvite, type VoiceConsentInvite, type VoiceConsentInviteDeps } from './voice-consent-invite';

/** Le compte connecté contre la vraie passerelle ; visiteur ou démonstration : `null`, comme la note sous un vocal. */
function consentingAccount(): string | null {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' && apiDeps.source !== 'fixtures' ? session.user.id : null;
}

type Announce = (text: string) => void;

/** Où dire un accord non enregistré : l'annonce du dernier fil qui envoie. */
const said: { announce: Announce } = { announce: () => undefined };

const deps: VoiceConsentInviteDeps = {
  account: consentingAccount,
  missing: async () => missingVoiceRight(await appQueryClient.ensureQueryData(consentsQueryOptions(apiDeps))) !== null,
  knownGranted: () => {
    const granted = appQueryClient.getQueryData<GrantedConsents>(CONSENTS_QUERY_KEY);
    return granted !== undefined && missingVoiceRight(granted) === null;
  },
  ask: () => askVoiceConsent(currentInterfaceLanguage()),
  grant: () =>
    performVoiceRightEdit({
      right: 'voice-transcription',
      granted: true,
      deps: { transport: apiDeps.transport, queryClient: appQueryClient, isOnline: () => navigator.onLine },
    }),
  onNotSaved: () => {
    const language = currentInterfaceLanguage();
    void loadVoiceRightsCatalog(language).then(
      () => said.announce(translateVoiceRights(language, 'voiceRights.invite.failed')),
      () => undefined,
    );
  },
};

const invite = createVoiceConsentInvite(deps);

export function voiceConsentBeforeSend(input: Parameters<VoiceConsentInvite['before']>[0] & { readonly announce: Announce }): Promise<void> | null {
  said.announce = input.announce;
  return invite.before(input);
}
