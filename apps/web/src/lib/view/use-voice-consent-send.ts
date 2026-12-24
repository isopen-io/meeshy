import { useMemo, useRef } from 'react';

import type { VoiceConsentInvite } from '@/lib/send/voice-consent-invite';

import type { BeforeSend } from './use-held-send';

export type LiveVoiceInvite = VoiceConsentInvite & {
  readonly warm: () => void;
  readonly announceWith: (announce: (text: string) => void) => void;
};

/** L'invite et son dialogue ne se chargent que lorsqu'un vocal se prépare. */
const loadInvite = (): Promise<LiveVoiceInvite> => import('@/lib/send/voice-consent-invite-live').then((m) => m.liveVoiceInvite);

/**
 * L'INVITE AU PREMIER VOCAL, AVANT L'ENVOI (#16352) — tout se lit pendant
 * qu'on enregistre (`warm`) ; à l'envoi, la décision est IMMÉDIATE. Ce qui n'a
 * pas eu le temps d'arriver n'est pas attendu : le vocal part, et le suivant
 * proposera l'invite. Une conversation fermée au clair (`isSealed`, relue à
 * chaque fois) ne charge ni ne demande rien.
 */
export function useVoiceConsentBeforeSend(params: {
  readonly isSealed: () => boolean;
  readonly announce: (text: string) => void;
  /** INJECTABLE pour les témoins. */
  readonly load?: () => Promise<LiveVoiceInvite>;
}): BeforeSend {
  const { isSealed, announce, load = loadInvite } = params;
  const loaded = useRef<LiveVoiceInvite | null>(null);
  return useMemo(
    () => ({
      warm: () => {
        if (isSealed()) return;
        if (loaded.current !== null) return loaded.current.warm();
        void load().then(
          (invite) => {
            loaded.current = invite;
            if (!isSealed()) invite.warm();
          },
          () => undefined,
        );
      },
      settle: (attachments) => {
        if (loaded.current === null || isSealed()) return null;
        loaded.current.announceWith(announce);
        return loaded.current.before({ attachments, endToEnd: isSealed });
      },
    }),
    [isSealed, announce, load],
  );
}
