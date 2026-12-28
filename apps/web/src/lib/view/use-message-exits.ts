import { useCallback } from 'react';

import type { Message } from '@/lib/api/types';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { openSendSheet } from '@/lib/send/send-sheet-store';

import { forwardRequestOf } from './forward';
import type { KeepThread } from './message-keep';
import { soleSaveablePieceOf } from './message-piece';
import { keepInSheet } from './use-piece-menu';

type Gesture = (() => void) | null;

/**
 * CE QUI SORT D'UN MESSAGE ENTIER (#25205) — le garder dans son Kernel (#26055), enregistrer sa pièce unique (#10599),
 * l'envoyer. La feuille « Envoyer » reçoit la même offre et le même geste que le menu (#26192), et le texte que la
 * bulle affiche (#25346) ; une sélection de plusieurs messages n'a rien de cela. `null` : le geste n'existe pas.
 */
export function useMessageExits({ announce, onPieceAction, textOf, sourceEncrypted, ...params }: KeepThread & {
  readonly announce: (message: string) => void;
  readonly onPieceAction: (messageId: string, pieceId: string, id: 'pieceSave' | 'pieceKeep') => void;
  /** Le texte que la bulle affiche. */
  readonly textOf: (messageId: string) => string | undefined;
  readonly sourceEncrypted: () => boolean;
}) {
  const { client, transport, conversationId, scope, messageOf, failedOf, readerLanguages } = params;
  const keepOf = useCallback(
    (messageId: string): Gesture =>
      kernelOffer.messages()?.messageKeepOf({ client, transport, conversationId, scope, messageOf, failedOf, readerLanguages }, announce, messageId) ?? null,
    [client, transport, conversationId, scope, messageOf, failedOf, readerLanguages, announce],
  );
  const onSolePiece = useCallback(
    (messageId: string, id: 'pieceSave' | 'pieceKeep'): Gesture => {
      const message = messageOf(messageId);
      const sole = message === undefined ? null : soleSaveablePieceOf(message, Date.now());
      return sole === null ? null : () => onPieceAction(messageId, sole.id, id);
    },
    [messageOf, onPieceAction],
  );
  /** « Ajouter au Kernel » : le message entier, ou sa pièce quand la passerelle ne garde qu'un média. */
  const keepGestureOf = useCallback(
    (messageId: string): Gesture => (kernelOffer.keepsPieceOnly() ? onSolePiece(messageId, 'pieceKeep') : keepOf(messageId)),
    [onSolePiece, keepOf],
  );
  const send = useCallback(
    (messages: readonly Message[], now: number): void => {
      const [first] = messages;
      const sole = messages.length === 1 ? first : undefined;
      openSendSheet({
        ...forwardRequestOf({ conversationId, messages, now, sourceEncrypted: sourceEncrypted() }),
        ...(sole === undefined ? {} : { source: { message: sole, text: textOf(sole.id) }, keep: keepInSheet(keepGestureOf(sole.id)) }),
      });
    },
    [conversationId, sourceEncrypted, textOf, keepGestureOf],
  );
  return { keepOf, keepGestureOf, onSolePiece, send };
}
