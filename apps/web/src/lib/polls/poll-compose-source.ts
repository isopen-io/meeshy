import { useEffect } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import { canSendPlaintext, endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';

/**
 * OÙ UN SONDAGE PEUT PARTIR (#12639) — même motif que la source des mentions
 * (`lib/view/mention-source.ts`) : le composeur ne connaît pas la conversation,
 * le fil la PUBLIE ici (`useThreadCompose`) et le composeur s'y abonne
 * (`composer-poll.tsx`). Jamais en bout en bout : la passerelle refuse
 * (`POLL_E2EE_UNSUPPORTED`, #12638) et la question y partirait en clair — le
 * régime servi ET ce que ce navigateur a vu (#12949) en décident. Retirée au
 * démontage du fil, seulement si c'est encore la sienne.
 */
export type PollComposeSourceState = { readonly conversationId: string | null };

export const pollComposeSourceStore = createStore<PollComposeSourceState>(() => ({ conversationId: null }));

export function usePublishPollComposeSource(input: { readonly conversationId: string | undefined; readonly encryptionMode: string | null | undefined }): void {
  const { conversationId } = input;
  const servedEndToEnd = input.encryptionMode?.toLowerCase() === 'e2ee';
  const plaintext = useStore(endToEndRegimeLedger, (state) => conversationId !== undefined && canSendPlaintext({ conversationId }, state));
  const offered = conversationId !== undefined && plaintext && !servedEndToEnd;

  useEffect(() => {
    if (!offered || conversationId === undefined) return undefined;
    pollComposeSourceStore.setState({ conversationId });
    return () => {
      if (pollComposeSourceStore.getState().conversationId === conversationId) pollComposeSourceStore.setState({ conversationId: null });
    };
  }, [offered, conversationId]);
}
