import { useCallback } from 'react';

import { noteConversationEngaged } from '@/lib/api/peek-engagement';
import { canSendPlaintext } from '@/lib/end-to-end-regime-ledger';

import type { ThreadComposeSendInput } from './use-thread-compose';
import type { BeforeSend } from './use-held-send';
import { useVoiceConsentBeforeSend } from './use-voice-consent-send';

/**
 * L'ENVOI DEPUIS LE FIL — il revient au présent, où le message paraît (#7420),
 * vaut un premier acte dans la conversation, puis rejoue la flamme (`onSent`).
 * Un vocal passe d'abord par l'invite d'accord (`beforeSend`, #16352), sauf
 * dans une conversation fermée au clair.
 */
export function useThreadSend(params: {
  readonly composeSend: (input: ThreadComposeSendInput) => void;
  readonly returnToPresent: () => void;
  readonly conversationId: string;
  readonly servedMode: Parameters<typeof canSendPlaintext>[0]['servedMode'];
  readonly announce: (text: string) => void;
  readonly onSent: () => void;
}): { readonly send: (input: ThreadComposeSendInput) => void; readonly beforeSend: BeforeSend } {
  const { composeSend, returnToPresent, conversationId, servedMode, announce, onSent } = params;
  const send = useCallback(
    (input: ThreadComposeSendInput) => {
      returnToPresent();
      composeSend(input);
      noteConversationEngaged(conversationId);
      onSent();
    },
    [composeSend, returnToPresent, conversationId, onSent],
  );
  const isSealed = useCallback(() => !canSendPlaintext({ conversationId, servedMode }), [conversationId, servedMode]);
  return { send, beforeSend: useVoiceConsentBeforeSend({ isSealed, announce }) };
}
