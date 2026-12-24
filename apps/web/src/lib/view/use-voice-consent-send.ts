import { useCallback, useRef } from 'react';

import type { BeforeSend } from './use-held-send';

type VoiceInvite = (input: {
  readonly attachments: Parameters<BeforeSend>[0];
  readonly endToEnd: boolean;
  readonly announce: (text: string) => void;
}) => Promise<void> | null;

/** L'invite et son dialogue ne se chargent qu'au premier vocal envoyé. */
const loadInvite = (): Promise<VoiceInvite> => import('@/lib/send/voice-consent-invite-live').then((m) => m.voiceConsentBeforeSend);

/**
 * L'INVITE AU PREMIER VOCAL, AVANT L'ENVOI (#16352) — un message sans vocal,
 * ou une conversation fermée au clair (`isSealed`, lue au moment de l'envoi),
 * n'attend rien et ne charge rien. Une fois l'invite chargée, un accord déjà
 * connu n'attend rien non plus. C'est `useHeldSend` qui garantit que le vocal
 * part dans tous les cas.
 */
export function useVoiceConsentBeforeSend(params: {
  readonly isSealed: () => boolean;
  readonly announce: (text: string) => void;
  /** INJECTABLE pour les témoins. */
  readonly load?: () => Promise<VoiceInvite>;
}): BeforeSend {
  const { isSealed, announce, load = loadInvite } = params;
  const loaded = useRef<VoiceInvite | null>(null);
  return useCallback(
    (attachments) => {
      if (!attachments.some(({ file }) => file.type.startsWith('audio/')) || isSealed()) return null;
      const ask = (invite: VoiceInvite) => invite({ attachments, endToEnd: isSealed(), announce });
      if (loaded.current !== null) return ask(loaded.current);
      return load().then((invite) => {
        loaded.current = invite;
        return ask(invite) ?? undefined;
      });
    },
    [isSealed, announce, load],
  );
}
