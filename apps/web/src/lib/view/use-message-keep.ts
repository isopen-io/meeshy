import { useCallback, useEffect, useMemo } from 'react';

import type { Message } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import { isMessagePiecesCatalogLoaded } from '@/lib/i18n-message-pieces-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { kernelOffer, type keepInKernel } from '@/lib/kernel/kernel-offer';

import { keepsWhole, keptSourceOf, type KeepThread } from './message-keep';

/** « Ajouter au Kernel » sur un message du fil (#26055) : le message entier dès que la passerelle sait le garder, sinon sa seule pièce. */
export type MessageKeep = {
  /** Ce que le menu en offre. */
  readonly offerOf: (message: Message) => { readonly canKeep: boolean; readonly keepsWhole: boolean };
  /** Garder le message entier ; `null` : ce message ne se garde pas ainsi. */
  readonly keepOf: (messageId: string) => (() => void) | null;
  /** Le geste du menu ; `false` : cette passerelle ne garde pas un message, reste sa pièce. */
  readonly keep: (messageId: string) => boolean;
};

export function useMessageKeep({ client, conversationId, scope, messageOf, failedOf, languagesOf, announce, open }: KeepThread & { readonly announce: (message: string) => void; readonly open: typeof keepInKernel }): MessageKeep {
  useEffect(() => void kernelOffer.prepare(), []);
  const keepOf = useCallback(
    (messageId: string): (() => void) | null => {
      const thread = { client, conversationId, scope, messageOf, failedOf, languagesOf };
      const message = messageOf(messageId);
      if (message === undefined || !isMessagePiecesCatalogLoaded(currentInterfaceLanguage()) || !kernelOffer.keepsLinks() || !keepsWhole(thread, messageId)) return null;
      return () => void open({ message: keptSourceOf(thread, message, Date.now()) }).catch(() => announce(translate(currentInterfaceLanguage(), 'media.viewer.offline')));
    },
    [client, conversationId, scope, messageOf, failedOf, languagesOf, announce, open],
  );
  const offerOf = useCallback((message: Message) => ({ canKeep: kernelOffer.isOffered() && !kernelOffer.keepsLinks(), keepsWhole: keepOf(message.id) !== null }), [keepOf]);
  const keep = useCallback(
    (messageId: string): boolean => {
      if (!kernelOffer.keepsLinks()) return false;
      keepOf(messageId)?.();
      return true;
    },
    [keepOf],
  );
  return useMemo(() => ({ offerOf, keepOf, keep }), [offerOf, keepOf, keep]);
}
