import { useCallback } from 'react';

import type { ThreadComposeSendInput } from './use-thread-compose';

type BeforeSend = (input: {
  readonly attachments: ThreadComposeSendInput['attachments'];
  readonly endToEnd: boolean;
  readonly announce: (text: string) => void;
}) => Promise<void> | null;

/** L'invite et son dialogue ne se chargent qu'au premier vocal envoyé. */
const loadBeforeSend = (): Promise<BeforeSend> => import('@/lib/send/voice-consent-invite-live').then((m) => m.voiceConsentBeforeSend);

/**
 * L'ENVOI DU FIL, PRÉCÉDÉ DE L'INVITE AU PREMIER VOCAL (#16352) — un message
 * sans vocal, ou une conversation fermée au clair (`isSealed`, lue au moment
 * de l'envoi), part aussitôt et sans rien charger. Sinon l'invite se règle
 * d'abord ; elle ne retient jamais le vocal, son propre échec compris.
 */
export function useVoiceConsentSend(params: {
  readonly send: (input: ThreadComposeSendInput) => void;
  readonly isSealed: () => boolean;
  readonly announce: (text: string) => void;
  /** INJECTABLE pour les témoins. */
  readonly load?: () => Promise<BeforeSend>;
}): (input: ThreadComposeSendInput) => void {
  const { send, isSealed, announce, load = loadBeforeSend } = params;
  return useCallback(
    (input: ThreadComposeSendInput) => {
      const { attachments } = input;
      if (!attachments.some(({ file }) => file.type.startsWith('audio/')) || isSealed()) return send(input);
      const go = () => send(input);
      void load()
        .then((before) => before({ attachments, endToEnd: isSealed(), announce }))
        .then(go, go);
    },
    [send, isSealed, announce, load],
  );
}
