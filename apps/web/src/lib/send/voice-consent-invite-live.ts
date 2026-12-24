import { askVoiceConsent } from '@/components/voice-consent-invite';
import { CONSENTS_QUERY_KEY, consentsQueryOptions, type GrantedConsents } from '@/lib/api/consents';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { missingVoiceRight, performVoiceRightEdit } from '@/lib/api/voice-rights';
import { isVoiceRightsCatalogLoaded, loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { LiveVoiceInvite } from '@/lib/view/use-voice-consent-send';

import { createVoiceConsentInvite, type VoiceConsentInviteDeps } from './voice-consent-invite';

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
  /* Les mots de la question comptent aussi : sans eux, elle attendrait le réseau devant un envoi retenu. */
  knownMissing: () =>
    isVoiceRightsCatalogLoaded(currentInterfaceLanguage()) &&
    missingVoiceRight(appQueryClient.getQueryData<GrantedConsents>(CONSENTS_QUERY_KEY)) !== null,
  ask: (accept) => askVoiceConsent(currentInterfaceLanguage(), accept),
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

export const liveVoiceInvite: LiveVoiceInvite = {
  ...createVoiceConsentInvite(deps),
  warm: () => {
    if (consentingAccount() === null) return;
    void loadVoiceRightsCatalog(currentInterfaceLanguage()).catch(() => undefined);
    void appQueryClient.prefetchQuery(consentsQueryOptions(apiDeps));
  },
  announceWith: (announce) => {
    said.announce = announce;
  },
};
